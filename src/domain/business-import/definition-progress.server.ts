import type {ImportPlan,JobState,TargetEffect} from '../../base/modules/import-kit/src/types.ts'
import type {Bindings} from '../control.server.ts'
import {HELD_BY_IMPORT,importMarkers} from '../definitions/plan.server.ts'
import {reviewedSettings} from '../definitions/apply.server.ts'

type Job={state:JobState;checkpoint:number;total:number}
type Row={row:number;name:string;group?:string;reason?:string}
type Pending=Row&{action:'create'|'change';proposed:ReturnType<typeof reviewedSettings>}
type Current={id:string;name:string;revision:number;kit_revision:string|null;native_revision:number|null;retired:number|null;heldBy:string|null}

// This is advice for a reopened review. The original apply still checks every
// effect inside its own transaction, including changes after this read.
async function pendingConflicts(env:Bindings,pending:Map<TargetEffect,Pending>){
 if(!pending.size)return
 const ids=JSON.stringify([...pending.keys()].map(e=>e.targetId)),names=JSON.stringify([...pending.values()].map(e=>e.name))
 const current=(await env.DB.prepare(`SELECT m.id,json_extract(m.definition,'$.name') name,m.revision,t.kit_revision,t.native_revision,t.retired,t.heldBy
  FROM monitors m LEFT JOIN (${importMarkers}) t ON t.monitor_id=m.id
  WHERE m.id IN (SELECT value FROM json_each(?)) OR json_extract(m.definition,'$.name') IN (SELECT value FROM json_each(?))`).bind(ids,names).all<Current>()).results
 const byId=new Map(current.map(m=>[m.id,m])),byName=new Map<string,string[]>()
 for(const m of current)byName.set(m.name,[...(byName.get(m.name)??[]),m.id])
 for(const [effect,row] of pending){
  const monitor=byId.get(effect.targetId)
  if(byName.get(row.name)?.some(id=>id!==effect.targetId))row.reason='Another monitor now has this name.'
  else if(!effect.expectedRevision){
   if(monitor)row.reason='This monitor already exists.'
  }else if(!monitor)row.reason='This monitor is no longer present.'
  else{
   const revision=monitor.native_revision===monitor.revision?monitor.kit_revision:`native:${monitor.revision}`
   if(monitor.retired||revision!==effect.expectedRevision)row.reason='Edited since review. Keep the later edit and preview the correction again.'
   else if(monitor.heldBy&&monitor.heldBy!=='completed')row.reason=HELD_BY_IMPORT
  }
 }
}

/** The saved plan is the review, even after one of its writes makes a new
 * preview say "unchanged". A checkpoint counts input rows, including rows
 * without a write. Only the job's own applied effects count as saved monitors. */
export async function definitionProgress(env:Bindings,job:Job,plan:ImportPlan,applied:readonly {row:number}[],failed=false){
 const saved=new Set(applied.map(e=>e.row)),pending=new Map<TargetEffect,Pending>()
 const skipped:(Row&{action:'unchanged'|'refused'})[]=[],reviewed={create:0,change:0,unchanged:0,refused:0,withdrawn:0}
 for(const [index,entry] of plan.entries.entries()){
  if(entry.erased){reviewed.withdrawn++;continue}
  const effect=entry.effects[0],value=effect?.value??entry.source.payload
  const fields=value&&typeof value==='object'&&!Array.isArray(value)?value:{}
  const row:Row={row:index+1,name:typeof fields.name==='string'?fields.name:`Entry ${index+1}`}
  if(typeof fields.group==='string'&&fields.group)row.group=fields.group
  if(!effect){
   const action=entry.rejection?'refused':'unchanged'
   reviewed[action]++
   skipped.push({...row,action,...(entry.rejection?{reason:entry.rejection}:{})})
   continue
  }
  const action=effect.expectedRevision===undefined?'create':'change'
  reviewed[action]++
  if(!saved.has(index+1))pending.set(effect,{...row,action,proposed:reviewedSettings(fields)})
 }
 const applying=job.state==='queued'||job.state==='applying'
 // A stopped job is never resumable, but its current conflicts can still
 // identify the affected rows for a smaller replacement review.
 if(applying||job.state==='failed')await pendingConflicts(env,pending)
 const remaining=[...pending.values()]
 // A read can straddle two transactions. Do not offer to resume a review
 // whose checkpoint and writes disagree until the operator refreshes it.
 const consistent=plan.entries.length===job.total&&applied.every(e=>e.row<=job.checkpoint)&&remaining.every(e=>e.row>job.checkpoint)
 const canResume=applying&&!failed&&!reviewed.withdrawn&&consistent&&!remaining.some(row=>row.reason)
 return {state:job.state,checkpoint:job.checkpoint,total:job.total,reviewed,remaining,skipped,canResume}
}
