import type {Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
// @ts-ignore Shared flow vocabulary.
import {FLOW_LIMITS} from './flow.mjs'

export const activeFlowLimit=FLOW_LIMITS.maxActiveFlowsPerInstallation
export const activeFlow=(definition:any)=>definition?.type==='flow'&&definition.enabled===true
export const activatesFlow=(next:any,previous?:any)=>activeFlow(next)&&!activeFlow(previous)
export const capacityMessage=`Active flow limit reached. At most ${activeFlowLimit} flows can be enabled. Pause another flow or save this one paused.`
export class FlowCapacityError extends Error {
 constructor(){super(capacityMessage)}
}

const activeCount="SELECT COUNT(*) AS active FROM monitors WHERE json_extract(definition,'$.type')='flow' AND json_extract(definition,'$.enabled')=1"
export const withinActiveLimit=`(${activeCount})<=?`

// A runner may have been revoked between assignment and apply (including undo).
export function flowRunnerCheck(definition:any):[string,unknown[]]{
 return [`NOT EXISTS(SELECT 1 FROM json_each(?) a LEFT JOIN runners r ON r.runner_id=json_extract(a.value,'$.runnerId')
  WHERE r.runner_id IS NULL OR r.revoked_at IS NOT NULL
   OR (json_extract(a.value,'$.region') IS NULL AND r.network_label IS NOT json_extract(a.value,'$.networkLabel'))
   OR (? AND json_extract(r.capabilities,'$.privateNetwork') IS NOT 1)
   OR (? AND json_extract(a.value,'$.canaryUrl') IS NOT (SELECT url FROM external_check WHERE id=1)))`,
  [JSON.stringify(definition.assignments),Number(definition.network==='private'),Number(definition.externalCheck==='settings')]]
}

// The final count belongs in the same transaction as the revisions, audit and
// delegation. A preview cannot reserve room against another writer.
export async function commitRevisions(env:Bindings,statements:D1PreparedStatement[],activations:number){
 if(activations)statements.push(mutationGuard(env,withinActiveLimit,[activeFlowLimit]))
 try{await env.DB.batch(statements)}catch(error){
  if(activations&&classifyStorage(error)?.class==='guard_conflict'){
   const active=await env.DB.prepare(activeCount).first<number>('active')
   if(active!==null&&active+activations>activeFlowLimit)throw new FlowCapacityError()
  }
  throw error
 }
}

// Count this operational revision through any name changes. A queued slot, an assignment and an
// unavailable browser supply no flow trace. Each reported retry counts separately.
export async function flowUsage(env:Bindings,id:string,revision:number,definition:any,now:number){
 if(definition.type!=='flow')return {}
 const observed=await env.DB.prepare(`SELECT COUNT(*) AS recordedAttempts,COALESCE(SUM(json_extract(o.evidence,'$.durationMs')),0) AS recordedDurationMs
  FROM slots s CROSS JOIN observations o ON o.slot_id=s.id
  WHERE s.monitor_id=? AND s.revision=? AND s.due_at BETWEEN ? AND ? AND json_type(o.evidence,'$.flow')='object'`)
  .bind(id,revision,now-86400000,now).first<{recordedAttempts:number;recordedDurationMs:number}>()
 return {flowUsage:{active:activeFlow(definition),activeLimit:activeFlowLimit,...observed}}
}
