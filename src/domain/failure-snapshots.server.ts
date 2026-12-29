import {settingsQuery,settingsOf,snapshotSettings} from './snapshot-policy.server.ts'
import {observationsAt} from './check-evidence-query.ts'
import {withDiagnosticPeers} from './network-diagnostic-peers.server.ts'
import {discardFlowArtifacts} from './flow-artifacts.mjs'
import {storeSnapshot,openSnapshot} from './failure-page-custody.server.ts'
import {createPortability} from '@runeditrun/rer/modules/portability'
import {TABLES} from './archive-schema.ts'
import {installationLocalTables} from './archive-inventory.ts'
import {findIncident} from './incident-work/common.server.ts'
import type {Bindings} from './control.server.ts'
import {AccessError} from './access.server.ts'
import {get} from './monitor-row.server.ts'
import {auditStatement,mutationGuard,type AuditActor} from './audit.server.ts'
import {normalizeFailureSnapshot,captureFailureSnapshot,normalizeSafeValues} from './failure-snapshot.mjs'
import {snapshotMembers,snapshotCount,rewriteSnapshots,packSnapshots} from './failure-snapshot-sets.ts'
function scrubSnapshot(value:any,masks:string[],safeValues?:any,policyVersion?:number,screenshotEnabled=true){
 const snapshot=normalizeFailureSnapshot(value);if('unavailable' in snapshot)return snapshot
 if(!screenshotEnabled||policyVersion!==undefined&&snapshot.policyVersion!==policyVersion){
  const unavailable=screenshotEnabled?'policy_changed':'policy_disabled'
  if(snapshot.screenshot)snapshot.screenshot={unavailable}
  if(snapshot.artifacts)snapshot.artifacts=discardFlowArtifacts(snapshot.artifacts,unavailable)
 }
 const scrubbed=captureFailureSnapshot({...snapshot,masks,safeValues});return {...scrubbed,bodyTruncated:snapshot.bodyTruncated||scrubbed.bodyTruncated}
}
function snapshotRow(row:any,snapshot:any){const {evidence,...metadata}=row;const observation=JSON.parse(evidence);return {...metadata,...(observation.flow?{flow:observation.flow}:{}),snapshot}}

const day=86400000
const missing=()=>Object.assign(Error('Monitor not found'),{status:404})
// Select matching evidence by slot and observation key before unpacking it.
const snapshotEvidence=`SELECT f.*,s.revision,o.value AS evidence,
 json_extract(o.value,'$.probe') AS probe,json_extract(o.value,'$.attempt') AS attempt
 FROM failure_snapshots f JOIN slots s ON s.id=f.slot_id CROSS JOIN json_each((
  SELECT json_group_array(json(evidence)) FROM (${observationsAt('f.slot_id','f.observation_id')})
 )) o`;
// Snapshot text and the literal masks are private evidence: without the monitor's evidence grant the
// management view carries neither (retention, screenshot and safe-value settings stay visible).
export async function readSnapshots(env:Bindings,id:string,before?:string,evidence=true){
 if(!evidence){
  const [monitor,settings]=await env.DB.batch<any>([env.DB.prepare('SELECT id FROM monitors WHERE id=?').bind(id),env.DB.prepare(settingsQuery).bind(id)]);
  if(!monitor.results.length)throw missing();
  const {masks:_masks,...visible}=settingsOf(settings.results[0]);
  return {settings:{...visible,masks:null},items:[],next:null,evidence:false};
 }
 const [monitor,rows,settings]=await env.DB.batch<any>([
 env.DB.prepare('SELECT id FROM monitors WHERE id=?').bind(id),
 env.DB.prepare(`${snapshotEvidence}
 WHERE f.monitor_id=? AND f.expires_at>? ${before?'AND f.rowid < (SELECT rowid FROM failure_snapshots WHERE observation_id=? AND monitor_id=?)':''} ORDER BY f.rowid DESC LIMIT 21`).bind(id,Date.now(),...(before?[before,id]:[])),env.DB.prepare(settingsQuery).bind(id)]);
 if(!monitor.results.length)throw missing();
 // A page ends on a whole stored row: twenty snapshots, or a few more when the last check kept several attempts.
 const page:any[]=[];let taken=0;
 for(const row of rows.results){if(page.length>=20)break;page.push(...snapshotMembers(row).reverse());taken++}
 return {settings:settingsOf(settings.results[0]),items:await withDiagnosticPeers(env,await Promise.all(page.map(async row=>snapshotRow(row,await openSnapshot(env,row))))),next:rows.results.length>taken?rows.results[taken-1].observation_id:null}
}
export async function saveSnapshotSettings(env:Bindings,id:string,input:any,actor:AuditActor,evidence=true){
 if(!evidence)throw new AccessError(403,'Changing snapshot redaction needs evidence access to this monitor')
 const monitor=await get(env,id);if(!monitor)throw missing()
 if(!input||Object.keys(input).some(k=>!['masks','retentionDays','version','safeValues','screenshot'].includes(k))||input.screenshot!==undefined&&typeof input.screenshot!=='boolean'||!Number.isSafeInteger(input.version)||input.version<0||!Number.isInteger(input.retentionDays)||input.retentionDays<1||input.retentionDays>365||!Array.isArray(input.masks)||input.masks.length>20||input.masks.some((m:any)=>typeof m!=='string'||!m.length||m.length>128||/[\x00-\x1f\x7f]/.test(m)))throw Error('Choose 1–365 retention days and up to 20 literal masks of 1–128 characters')
 const settings=await snapshotSettings(env,id);if(settings.version!==input.version)throw Object.assign(Error('Snapshot settings changed; reload before saving'),{status:409})
 const version=settings.version+1,safeValues=normalizeSafeValues(input.safeValues??settings.safeValues),screenshot=input.screenshot??settings.screenshot
 const statements=[mutationGuard(env,'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?) AND COALESCE((SELECT version FROM failure_snapshot_settings WHERE monitor_id=?),0)=?',[id,monitor.revision,id,input.version]),
 env.DB.prepare('INSERT INTO failure_snapshot_settings(monitor_id,version,retention_days,masks,safe_values,screenshot) VALUES(?,?,?,?,?,?) ON CONFLICT(monitor_id) DO UPDATE SET version=excluded.version,retention_days=excluded.retention_days,masks=excluded.masks,safe_values=excluded.safe_values,screenshot=excluded.screenshot').bind(id,version,input.retentionDays,JSON.stringify(input.masks),JSON.stringify(safeValues),Number(screenshot)),
 env.DB.prepare('UPDATE failure_snapshots SET expires_at=MIN(expires_at,captured_at+?) WHERE monitor_id=?').bind(input.retentionDays*day,id),auditStatement(env,actor,'snapshot_settings_change','monitor')]
 statements.push(mutationGuard(env,'(SELECT COUNT(*) FROM failure_snapshots WHERE monitor_id=?)=?',[id,(await env.DB.prepare('SELECT COUNT(*) n FROM failure_snapshots WHERE monitor_id=?').bind(id).first<{n:number}>())?.n??0]));
 // Newly added masks also scrub retained snapshots in the same guarded transaction.
 const rows=await env.DB.prepare('SELECT * FROM failure_snapshots WHERE monitor_id=?').bind(id).all<any>()
 const rescrub=async(row:any)=>{const snapshot=await openSnapshot(env,row,true);if(!('unavailable' in snapshot)&&(JSON.stringify(input.masks)!==JSON.stringify(settings.masks)||JSON.stringify(safeValues)!==JSON.stringify(settings.safeValues)||!screenshot)){if(snapshot.screenshot)snapshot.screenshot={unavailable:'policy_changed'};if(snapshot.artifacts)snapshot.artifacts=discardFlowArtifacts(snapshot.artifacts)};return storeSnapshot(env,row,scrubSnapshot(snapshot,input.masks,safeValues,undefined,screenshot))}
 for(const row of rows.results){statements.push(mutationGuard(env,'EXISTS(SELECT 1 FROM failure_snapshots WHERE monitor_id=? AND observation_id=?)',[id,row.observation_id]));statements.push(env.DB.prepare('UPDATE failure_snapshots SET snapshot=? WHERE observation_id=? AND monitor_id=?').bind(await rewriteSnapshots(row,rescrub),row.observation_id,id))}
 await env.DB.batch(statements)
 return snapshotSettings(env,id)
}
export async function eraseSnapshots(env:Bindings,id:string,actor:AuditActor){
 const monitor=await get(env,id);if(!monitor)throw missing()
 const rows=(await env.DB.prepare(`SELECT observation_id,${snapshotCount('f')} AS held FROM failure_snapshots f WHERE monitor_id=?`).bind(id).all<{observation_id:string;held:number}>()).results
 const service=await createPortability({db:env.DB,policy:{product:'just-every/uptime-monitor',excludeTables:[...TABLES,...Object.keys(installationLocalTables)]}})
 const fences=(await Promise.all(rows.map(row=>service.erasureStatements('failure_snapshots',{observation_id:row.observation_id})))).flat()
 // The receipt counts snapshots: a stored row can hold one for each attempt of a check.
 const receipt={id:crypto.randomUUID(),entityKind:'failure_snapshots',counts:{failure_snapshots:rows.reduce((sum,row)=>sum+row.held,0)},completedAt:Date.now()}
 await env.DB.batch([mutationGuard(env,'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?) AND (SELECT COUNT(*) FROM failure_snapshots WHERE monitor_id=?)=?',[id,monitor.revision,id,rows.length]),...rows.map(row=>mutationGuard(env,'EXISTS(SELECT 1 FROM failure_snapshots WHERE monitor_id=? AND observation_id=?)',[id,row.observation_id])),...fences,env.DB.prepare('DELETE FROM failure_snapshots WHERE monitor_id=?').bind(id),...await service.invalidateTransfersStatements(),auditStatement(env,actor,'snapshot_erase','monitor',receipt.id)])
 return {erased:true,receipt}
}
export async function snapshotStatements(env:Bindings,id:string,slotId:string,fresh:any[],guard:string,values:any[]){
 if(!fresh.some(o=>o.failureSnapshot))return [];
 const settings=await snapshotSettings(env,id),statements:D1PreparedStatement[]=[]
 statements.push(mutationGuard(env,'COALESCE((SELECT version FROM failure_snapshot_settings WHERE monitor_id=?),0)=?',[id,settings.version]))
 // Each snapshot is sealed under its own attempt's identity; the check's snapshots then share as few rows as fit.
 const stored=await Promise.all(fresh.filter(o=>o.failureSnapshot).map(async observation=>{
  const snapshot=scrubSnapshot(observation.failureSnapshot,settings.masks,settings.safeValues,settings.version,settings.screenshot)
  return {observationId:observation.id,probe:observation.probe,attempt:observation.attempt,capturedAt:observation.completedAt,
   alone:Boolean(observation.flow||'screenshot' in snapshot||'artifacts' in snapshot),stored:await storeSnapshot(env,{observation_id:observation.id,monitor_id:id,captured_at:observation.completedAt},snapshot)}
 }))
 for(const {first,snapshot} of packSnapshots(stored))
  statements.push(env.DB.prepare(`INSERT INTO failure_snapshots(observation_id,monitor_id,slot_id,captured_at,expires_at,snapshot) SELECT ?,?,?,?,?,? WHERE ${guard}`).bind(first.observationId,id,slotId,first.capturedAt,first.capturedAt+settings.retentionDays*day,snapshot,...values))
 return statements
}

export async function incidentSnapshots(env:Bindings,id:string,all=false){
 const incident=await findIncident(env,id),end=incident.end?.observedAt??incident.historyThrough??Date.now();
 const rows=await env.DB.prepare(`${snapshotEvidence} WHERE f.monitor_id=? AND f.expires_at>? AND (f.slot_id=? OR f.captured_at BETWEEN ? AND ?) ORDER BY f.captured_at,f.observation_id LIMIT ?`).bind(incident.monitor_id,Date.now(),incident.trigger.slotId,incident.trigger.observedAt,end,all?10001:21).all<any>();
 const found=rows.results.flatMap(snapshotMembers).filter(row=>row.slot_id===incident.trigger.slotId||row.captured_at>=incident.trigger.observedAt&&row.captured_at<=end);
 if(all&&(rows.results.length>10000||found.length>10000))throw Error('Incident report exceeds 10,000 snapshots; export a bounded selection');
 return {items:await withDiagnosticPeers(env,await Promise.all((all?found:found.slice(0,20)).map(async row=>snapshotRow(row,await openSnapshot(env,row))))),more:!all&&(rows.results.length>20||found.length>20)};
}
