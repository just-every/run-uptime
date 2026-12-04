import type {D1Sql} from '../../../base/modules/import-kit/src/d1/types.ts'
import type {TargetRow} from '../../../base/modules/import-kit/src/types.ts'
import {canonicalJson} from '../../../base/modules/import-kit/src/provenance/identity.ts'
import {dependencyTargets,MONITOR_LIMIT} from '../../control.server.ts'
// @ts-ignore Edition flow vocabulary is JavaScript shared with the runner.
import {FLOW_LIMITS} from '../../flow.mjs'
// @ts-ignore Shared catalog recognition.
import {followedMappingOf} from '../../service-catalog/match.mjs'
import {markerTable,markerPredicate,nativePredicate,sql,together,type Snapshot} from './snapshots.ts'

const assert=(predicate:D1Sql)=>sql(`SELECT CASE WHEN (${predicate.sql}) THEN 1 ELSE json('BUSINESS_IMPORT_NATIVE_CONFLICT') END`,...predicate.params??[])
function audit(ownerId:string,id:string,action:string,now:number):D1Sql{
 return sql(`INSERT INTO uptime_audit(id,actor_kind,actor_ref,occurred_at,action,subject_kind,subject_ref)
  VALUES(?,'operator',?,?,?,?,?)`,crypto.randomUUID(),ownerId,now,action,'monitor',id)
}
/** Pure SQL equivalent of revisionStatements: the async scheduled-start lookup
 * has already happened in read(). The kit executes these statements together
 * with its own current-authority, provenance and exact native guards, and has
 * already matched the target's revision to the one the reviewed plan expected.
 * An import creates paused monitors and never changes whether one runs. Undo
 * restores a monitor's pre-import native state (a `native:` revision) exactly,
 * which returns it to Uptime alone. */
export function revisionWrites(row:TargetRow,snapshot:Snapshot,ownerId:string):D1Sql[]{
 const definition=row.value as any,old=snapshot.native,marker=snapshot.marker,restore=row.revision.startsWith('native:')
 if(marker?.retired)throw Error('BUSINESS_IMPORT_RETIRED_ID_USE_NEW_TARGET')
 if(restore&&(!old||!marker))throw Error('BUSINESS_IMPORT_NATIVE_EDIT_CONFLICT')
 if(!restore&&definition?.enabled!==(old?JSON.parse(old.definition).enabled:false))throw Error('BUSINESS_IMPORT_REQUIRES_PAUSED_MONITOR')
 if(old&&snapshot.started===undefined)throw Error('BUSINESS_IMPORT_NATIVE_READ_REQUIRED')
 const now=Date.now(),revision=(old?.revision??0)+1,data=canonicalJson(definition)
 const previous=old?JSON.parse(old.definition):null,previousState=old?JSON.parse(old.state):{}
 const started=snapshot.started??null,nextDue=Math.max(now,started===null?now:started+Math.min(definition.intervalMs,previous.intervalMs))
 const state=JSON.stringify({state:'Unknown',confirmedFailure:previousState.confirmedFailure??false,
  notificationOpen:previousState.notificationOpen??false,incidentKey:previousState.incidentKey??null,incidentRevision:previousState.incidentRevision??null})
 const immutable=sql('INSERT INTO revisions(monitor_id,revision,definition,created_at) VALUES(?,?,?,?)',row.targetId,revision,data,now)
 // Apply and preserving undo both publish through this adapter. Check the
 // completed batch so a sibling target may be written in either order.
 if(definition.dependencies?.length){
  const [predicate,params]=dependencyTargets(definition.dependencies,row.targetId)
  immutable.finalChecks=[sql(predicate,...params)]
 }
 const statements:D1Sql[]=[assert(together(nativePredicate(old,row.targetId),markerPredicate(marker,row.targetId)))]
 if(!old)statements.push(assert(sql('(SELECT COUNT(*) FROM monitors)<?',MONITOR_LIMIT)))
 // The reviewed plan matched each entry to one monitor by name; a monitor given that name since refuses the apply.
 if(!restore)statements.push(assert(sql("NOT EXISTS(SELECT 1 FROM monitors WHERE id<>? AND json_extract(definition,'$.name')=?)",row.targetId,String(definition.name))))
 if(definition.type==='flow'&&previous?.type!=='flow')statements.push(assert(sql("(SELECT COUNT(*) FROM monitors WHERE json_extract(definition,'$.type')='flow')<?",FLOW_LIMITS.maxFlowsPerInstallation)))
 statements.push(old?
  sql('UPDATE monitors SET revision=?,definition=?,next_due=?,state=? WHERE id=? AND revision=?',revision,data,nextDue,state,row.targetId,old.revision):
  sql('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)',row.targetId,revision,data,nextDue,state),
  immutable,
  sql('INSERT OR IGNORE INTO evidence_generation(monitor_id) VALUES(?)',row.targetId))
 if(previous?.type==='heartbeat'&&definition.type==='heartbeat'){
  statements.push(sql('UPDATE heartbeat_authority SET revision=? WHERE monitor_id=? AND revision=?',revision,row.targetId,old!.revision))
 }else if(previous?.type==='heartbeat'||definition.type==='heartbeat'){
  statements.push(sql(`INSERT INTO uptime_audit(id,actor_kind,actor_ref,occurred_at,action,subject_kind,subject_ref)
   SELECT ?,'feature',?,?,'credential_retire','credential',? WHERE EXISTS(SELECT 1 FROM heartbeat_authority WHERE monitor_id=?)`,
   crypto.randomUUID(),'business-import',now,crypto.randomUUID(),row.targetId),sql('DELETE FROM heartbeat_authority WHERE monitor_id=?',row.targetId))
 }
 // DEPENDENCY-002: a new monitor that is exactly what following a catalog entry saves is that followed service (paused, like every
 // import, and not yet checked live). The plan refused a part already followed; the unique part index refuses a race.
 const followed=!old&&!restore?followedMappingOf(definition):null
 if(followed)statements.push(sql('INSERT INTO followed_services(monitor_id,entry_id,catalog_version,scope,component_key,followed_at,checked_at) VALUES(?,?,?,?,?,?,NULL)',row.targetId,followed.entry_id,followed.catalog_version,followed.scope,followed.component_key,now))
 statements.push(restore?sql(`DELETE FROM ${markerTable} WHERE monitor_id=?`,row.targetId):sql(`INSERT INTO ${markerTable}(monitor_id,kit_revision,native_revision,retired) VALUES(?,?,?,0)
  ON CONFLICT(monitor_id) DO UPDATE SET kit_revision=excluded.kit_revision,native_revision=excluded.native_revision,retired=0`,row.targetId,row.revision,revision),
  audit(ownerId,row.targetId,restore?'business_import_undo':old?'business_import_revision':'business_import_create',now))
 // The revision this apply wrote, for the import history and the archive. Undoing a catch-up writes the monitor back under the
 // earlier import's kit revision, which keeps the row that import recorded: a restore adds a revision but no apply of an import.
 if(!restore)statements.push(sql('INSERT OR IGNORE INTO uptime_business_import_writes(kit_revision,monitor_id,native_revision) VALUES(?,?,?)',row.revision,row.targetId,revision))
 return statements
}
/** Undo of a create releases import ownership, while the paused native monitor,
 * immutable revisions and any later evidence remain permanently intact. */
export function retirementWrites(id:string,snapshot:Snapshot,ownerId:string):D1Sql[]{
 if(!snapshot.native||!snapshot.marker||snapshot.marker.retired||snapshot.marker.native_revision!==snapshot.native.revision||JSON.parse(snapshot.native.definition).enabled!==false)throw Error('BUSINESS_IMPORT_NATIVE_EDIT_CONFLICT')
 return [assert(together(nativePredicate(snapshot.native,id),markerPredicate(snapshot.marker,id))),
  sql(`UPDATE ${markerTable} SET retired=1 WHERE monitor_id=? AND retired=0`,id),audit(ownerId,id,'business_import_undo',Date.now())]
}
