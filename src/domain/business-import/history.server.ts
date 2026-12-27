import type {Bindings} from '../control.server.ts'
import {listBatches,undoBatch} from '../definitions/index.server.ts'
import {batchSettings,batchChanges} from '../definitions/apply.server.ts'
import type {AuditActor} from '../audit.server.ts'
import {readImportDoorHistory} from '../../base/modules/import-kit/src/door/index.ts'
import {undoD1Import,rollbackD1Import} from '../../base/modules/import-kit/src/d1/reverse.ts'
import {loadPlans} from '../../base/modules/import-kit/src/d1/plans.ts'
import {businessOwnerAuthority,ownerImportContext,DOOR_KEY} from './context.server.ts'
import {recordUndo} from './custody.server.ts'
import type {D1Sql} from '../../base/modules/import-kit/src/d1/types.ts'
import type {ImportPlan,JobState} from '../../base/modules/import-kit/src/types.ts'
import {canonicalJson,sha256} from '../../base/modules/import-kit/src/provenance/identity.ts'
import {definitionProgress} from './definition-progress.server.ts'

type Applied={ordinal:number;effect_ordinal:number;superseded:number}
type Job={id:string;plan_json:string}
type StoredJob=Job&{state:JobState;checkpoint:number;total:number}
type Monitor={id:string;revision:number|null;name:string|null;enabled:number|null;written:number|null;kit_revision:string|null;native_revision:number|null;before_settings:string|null;after_settings:string|null}
/** Each effect a door job applied, from that job's own plan, whatever a later import of the same source did since, with
 * the kit's applied revision for it. Undo outcomes come from the job's reversal report: a monitor reversed is paused
 * (created) or restored (changed); one kept was edited or enabled since, or is gone. */
export async function appliedEntries(env:Bindings,job:Job,plan:ImportPlan,undone:boolean,reversing=false){
 // A catch-up moves an earlier import's provenance into its history; both still name this job's effects.
 const applied=(await env.DB.prepare(`SELECT ordinal,effect_ordinal,0 AS superseded FROM ik_provenance WHERE job_id=? UNION ALL SELECT ordinal,effect_ordinal,1 FROM ik_d1_history WHERE job_id=?
  ORDER BY ordinal,effect_ordinal`).bind(job.id,job.id).all<Applied>()).results
 const effects=applied.flatMap(row=>{
  const entry=plan.entries[row.ordinal],effect=entry?.effects[row.effect_ordinal]
  return effect?[{row:row.ordinal+1,effect,superseded:Boolean(row.superseded),appliedRevision:sha256(canonicalJson([job.id,entry.identity,row.effect_ordinal,'applied']))}]:[]
 })
 // The revision this batch wrote never advances when a later edit (or a
 // later undo) creates a revision. An old missing write number stays unknown.
 const ids=JSON.stringify(effects.map(({effect,appliedRevision})=>[effect.targetId,appliedRevision]))
 const monitors=new Map((await env.DB.prepare(`SELECT json_extract(e.value,'$[0]') id,m.revision,json_extract(m.definition,'$.name') name,json_extract(m.definition,'$.enabled') enabled,
   w.native_revision written,t.kit_revision,t.native_revision,${batchSettings('prior')} before_settings,${batchSettings('r')} after_settings
   FROM json_each(?) e
   LEFT JOIN monitors m ON m.id=json_extract(e.value,'$[0]')
   LEFT JOIN uptime_business_import_writes w ON w.kit_revision=json_extract(e.value,'$[1]') AND w.monitor_id=json_extract(e.value,'$[0]')
   LEFT JOIN revisions r ON r.monitor_id=w.monitor_id AND r.revision=w.native_revision
   LEFT JOIN revisions prior ON prior.monitor_id=w.monitor_id AND prior.revision=w.native_revision-1
   LEFT JOIN uptime_business_import_targets t ON t.monitor_id=m.id`).bind(ids).all<Monitor>()).results.map(row=>[row.id,row]))
 const reports=undone||reversing?new Map((await env.DB.prepare('SELECT record_json FROM ik_d1_reversal_reports WHERE job_id=? ORDER BY position').bind(job.id).all<{record_json:string}>()).results
  .map(row=>JSON.parse(row.record_json)).filter(report=>typeof report.targetId==='string').map(report=>[report.targetId,report])):new Map()
 return effects.map(({row,effect,superseded,appliedRevision})=>{
  const current=monitors.get(effect.targetId),definition=effect.value as any,action:'create'|'change'=effect.expectedRevision===undefined?'create':'change'
  const report=reports.get(effect.targetId)
  // Read the observation at undo time, not today's enabled flag. Older strict
  // jobs have no per-row report until the entire reversal has finished.
  const undoOutcome=!report&&!undone?null:report?.disposition==='retained'?
   (report.reason==='edited'&&report.observed?.revision===null?'missing':action==='create'&&report.observed?.ownedValue?.value?.enabled?'enabled-since':'edited-since'):
   action==='create'?'paused':'restored'
  // Restoring a predecessor can write a new native revision under its original
  // kit revision. Once restored, that monitor is still eligible for undo.
  const held=current?.kit_revision===appliedRevision
  const editedSince=!superseded&&!undoOutcome&&current?.revision!=null&&
   (held?current.native_revision!==current.revision:current.written!=null&&current.revision!==current.written)
  return {row,monitorId:effect.targetId,name:definition?.name??current?.name??null,group:definition?.group,action,
   currentName:current?.name!==definition?.name?current?.name:undefined,
   currentEnabled:current?.enabled==null?null:Boolean(current.enabled),
   changes:current&&action==='change'&&plan.namespace.startsWith('uptime.monitors:')?batchChanges(current.before_settings,current.after_settings):undefined,
   revision:current?.written??null,currentRevision:current?.revision??null,undoOutcome,editedSince,superseded,appliedRevision,expectedRevision:effect.expectedRevision}
 })
}
/** One door batch as it was applied, as the history lists it. */
async function batchDetails(env:Bindings,jobId:string,native:boolean,failed:boolean){
 const job=await env.DB.prepare('SELECT id,plan_json,state,checkpoint,total FROM ik_jobs WHERE id=?').bind(jobId).first<StoredJob>()
 if(!job)return {entries:[]}
 const plan=(await loadPlans([job],env.DB)).get(job.id)!
 const applied=await appliedEntries(env,job,plan,['undone','rolled_back'].includes(job.state),['undoing','rolling_back'].includes(job.state))
 const entries=applied.map(({appliedRevision,expectedRevision,...entry})=>entry)
 const progress=native?await definitionProgress(env,job,plan,applied,failed):undefined
 return {entries,progress,state:job.state}
}
export async function definitionImportHistory(env:Bindings,request:Request){return importHistory(env,await businessOwnerAuthority(env,request))}
/** Uptime's own definition batches and every import-door job, owner's and Business's, newest first. */
export async function importHistory(env:Bindings,authority:D1Sql){
 const native=await listBatches(env),installation=DOOR_KEY
 const history=await readImportDoorHistory(env.DB,installation,authority) as Array<Record<string,any>>
 // Retired jobs have no source/target content left to read. Their approved
 // fingerprints and lineage remain inspectable as anonymous history only.
 const withdrawn=(await env.DB.prepare(`SELECT p.id AS planId,p.namespace,p.fingerprint,a.owner,a.approved_at AS approvedAt,a.approval_id AS approvalRecordId,a.reviewer
  FROM ik_door_plans p JOIN ik_door_approvals a ON a.plan_id=p.id JOIN ik_d1_retirements r ON r.id=p.job_id AND r.kind='job'
  WHERE p.installation_id=? AND NOT EXISTS(SELECT 1 FROM ik_jobs j WHERE j.id=p.job_id)`).bind(installation).all<Record<string,any>>()).results
 const undos=new Map((await env.DB.prepare('SELECT plan_id,undone_at FROM uptime_business_import_undos').all<{plan_id:string;undone_at:number}>()).results.map(row=>[row.plan_id,row.undone_at]))
 const business=await Promise.all(history.map(async item=>{
  const failed=item.failureCode??(item.state==='failed'?item.error??'import_door_apply_failed':null)
  const {entries,progress,state}=await batchDetails(env,item.jobId,String(item.namespace).startsWith('uptime.monitors:'),Boolean(failed))
  const undone=['undone','rolled_back'].includes(state??String(item.state))
  // A reviewed definition file has its own namespace per preview; it reads as its source.
  return {id:'business:'+item.planId,createdAt:Date.parse(String(item.approvedAt)),source:String(item.namespace).split(':')[0],namespace:item.namespace,
   failed,
   counts:{create:entries.filter(e=>e.action==='create').length,change:entries.filter(e=>e.action==='change').length},undoneAt:undone?undos.get(item.planId)??null:null,undone,restoredAt:null,
   businessApproval:{owner:item.owner,approvedAt:item.approvedAt,fingerprint:item.fingerprint,approvalId:item.approvalRecordId,via:item.reviewer==='operator'?'owner':'business'},
   entries,progress,state}
 }))
 const retired=withdrawn.map(item=>({id:'business:'+item.planId,createdAt:Date.parse(String(item.approvedAt)),source:String(item.namespace).split(':')[0],namespace:item.namespace,
  counts:{create:0,change:0},entries:[],withdrawn:true,undone:false,undoneAt:null,restoredAt:null,
  businessApproval:{owner:item.owner,approvedAt:item.approvedAt,fingerprint:item.fingerprint,approvalId:item.approvalRecordId,via:item.reviewer==='operator'?'owner':'business'}}))
 return [...native,...business,...retired].sort((a,b)=>b.createdAt-a.createdAt)
}
export async function undoDefinitionImport(env:Bindings,request:Request,id:string,actor:AuditActor){
 if(!id.startsWith('business:'))return undoBatch(env,id,actor)
 const planId=id.slice('business:'.length),installation=DOOR_KEY
 if(await env.DB.prepare("SELECT 1 FROM ik_door_plans p JOIN ik_d1_retirements r ON r.id=p.job_id AND r.kind='job' WHERE p.id=? AND p.installation_id=?").bind(planId,installation).first())throw Object.assign(Error('Import custody was erased; nothing remains to undo.'),{status:410})
 const row=await env.DB.prepare(`SELECT p.id,p.job_id,j.namespace,j.mapping_version,j.state FROM ik_door_plans p JOIN ik_jobs j ON j.id=p.job_id
  WHERE p.id=? AND p.installation_id=?`).bind(planId,installation).first<any>()
 if(!row)throw Object.assign(Error('Import not found'),{status:404})
 const newer=await env.DB.prepare(`SELECT 1 FROM ik_door_plans p JOIN ik_jobs j ON j.id=p.job_id
  WHERE p.previous_id=? AND j.state NOT IN ('undone','rolled_back')`).bind(planId).first()
 if(newer)throw Object.assign(Error('Undo the newest Business snapshot first.'),{status:409})
 const context=await ownerImportContext(env,request,row.namespace,row.mapping_version)
 const job=await (['completed','undoing','undone'].includes(row.state)?undoD1Import:rollbackD1Import)(row.job_id,context)
 if(!['undone','rolled_back'].includes(job.state))throw Object.assign(Error('Undo is in progress. Choose Undo this batch again to continue.'),{status:409})
 await recordUndo(env,planId)
 return {batchId:id,job}
}
