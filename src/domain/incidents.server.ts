import type {Bindings} from './control.server.ts'
import type {NotificationEvent} from './notification-content.ts'

// Two things end an incident: passing checks (a `recovery` event), or a pause of its monitor, which says nothing about the target and
// never counts as a recovery. A pause is kept on the incident's own timeline, as the `pause_applied` entry whose id starts `closed:`,
// so releases before this one read the same stores and archives; where both are there, the pause came first. These are SQL over the
// incident's opening `outbox` row, named by the caller.
export const pausedIncident=(id:string)=>`EXISTS(SELECT 1 FROM incident_timeline p WHERE p.incident_id=${id} AND p.kind='pause_applied' AND p.id GLOB 'closed:*')`
export const closedByPause=(opened:string)=>pausedIncident(`${opened}.id`)
const recoveryOf=(opened:string,select:string)=>`SELECT ${select} FROM outbox r WHERE r.monitor_id=${opened}.monitor_id AND r.kind='recovery' AND json_extract(r.event,'$.incidentKey')=json_extract(${opened}.event,'$.incidentKey')`
export const incidentOpen=(opened:string)=>`(${opened}.status<>'imported-inactive' AND NOT EXISTS(${recoveryOf(opened,'1')}) AND NOT ${closedByPause(opened)})`
// Restore keeps the original monitor beside the paused revision. Only its saved
// scheduled evaluation of this very incident can extend the trigger. The pause
// time bounds that evidence, but neither restore nor export is an observation.
// A sparse original can establish just a point, including after another move.
const historyOf=(o:string)=>`CASE WHEN ${o}.status='imported-inactive' THEN
 json_object('kind','history','observedAt',COALESCE((
  SELECT MAX(json_extract(original.state,'$.evaluatedAt'))
  FROM (SELECT json_extract(record,'$.id') AS id,json_extract(record,'$.revision') AS revision,
    json_extract(record,'$.state') AS state FROM archive_history WHERE table_name='monitors') original
  JOIN revisions pause ON pause.monitor_id=original.id AND pause.revision=original.revision+1
  WHERE original.id=${o}.monitor_id AND json_type(original.state,'$.notificationOpen')='true'
    AND json_extract(original.state,'$.incidentKey')=json_extract(${o}.event,'$.incidentKey')
    AND json_type(original.state,'$.evaluatedAt')='integer' AND json_extract(pause.definition,'$.enabled')=0
    AND json_extract(original.state,'$.evaluatedAt') BETWEEN json_extract(${o}.event,'$.observedAt') AND pause.created_at
 ),json_extract(${o}.event,'$.observedAt'))) END`
/** The interval boundary, as JSON. Only a live incident has no boundary. */
export const endingOf=(opened:string)=>`COALESCE((SELECT json_object('kind','closed','observedAt',MIN(p.occurred_at)) FROM incident_timeline p
  WHERE p.incident_id=${opened}.id AND p.kind='pause_applied' AND p.id GLOB 'closed:*' HAVING COUNT(*)>0),(${recoveryOf(opened,'r.event')} ORDER BY r.rowid LIMIT 1),${historyOf(opened)})`

// The caller has selected triggers before "to". A point belongs only to
// the window containing the confirmation. Bind "from" twice, before paging.
export const overlapsFrom=(ending:string,startedAt:string)=>`(${ending} IS NULL OR json_extract(${ending},'$.observedAt')>?
 OR (json_extract(${ending},'$.kind')='history' AND ${startedAt}>=?))`
const PAUSED='The monitor was paused while the incident was open. No passing check confirmed a recovery.'
/** Reads the answer of `endingOf`. */
export function incidentEnd(ending:string|null){
 const boundary=ending?JSON.parse(ending) as NotificationEvent|{kind:'closed';observedAt:number}|{kind:'history';observedAt:number}:null
 const end=boundary?.kind==='history'?null:boundary
 return {end,historyThrough:boundary?.kind==='history'?boundary.observedAt:undefined,
  recovery:end?.kind==='recovery'?end:null,
  closure:end?.kind==='closed'?{reason:'monitor_paused' as const,at:end.observedAt,explanation:PAUSED}:null}
}
/** The incidents a pause closed whose contacts have not heard that checks pass again, oldest first. */
export async function recoveriesOwed(db:D1Database,monitorId:string){
 return (await db.prepare(`SELECT json_extract(o.event,'$.incidentKey') AS key FROM outbox o WHERE o.monitor_id=? AND o.kind='trigger' AND o.status<>'imported-inactive'
  AND ${closedByPause('o')} AND NOT EXISTS(${recoveryOf('o','1')}) ORDER BY o.rowid`).bind(monitorId).all<{key:string}>()).results.map(row=>row.key)
}

// A response can be resolved while the monitor is still failing.
type Boundary=Pick<ReturnType<typeof incidentEnd>,'end'|'historyThrough'>
export function incidentSpan(trigger:NotificationEvent,{end,historyThrough}:Boundary,now:number){
 const startedAt=trigger.observedAt,endedAt=end?.observedAt??null
 return {startedAt,endedAt,...(historyThrough===undefined?{}:{historyThrough}),
  durationMs:Math.max(0,(endedAt??historyThrough??now)-startedAt)}
}
export function incidentTiming(trigger:NotificationEvent,boundary:Boundary,now:number){
 const {durationMs,...span}=incidentSpan(trigger,boundary,now)
 return {...span,durationSeconds:durationMs/1000}
}

// Incident transitions are committed with their scheduled evidence, even when no
// destination exists. Read that durable record rather than inferring incidents
// from today's state or the bounded recent-check list.
export async function incidents(env:Bindings,id:string,now=Date.now()){
 const rows=await env.DB.prepare(`SELECT opened.event AS started,opened.status,
  ${endingOf('opened')} AS ended
  FROM outbox opened WHERE opened.monitor_id=? AND opened.kind='trigger'
  ORDER BY opened.rowid DESC LIMIT 100`).bind(id).all<{started:string;ended:string|null;status:string}>()
 return rows.results.map(row=>{
  const trigger=JSON.parse(row.started) as NotificationEvent,boundary=incidentEnd(row.ended),{recovery,closure}=boundary
  return {id:trigger.id,key:trigger.incidentKey,...incidentSpan(trigger,boundary,now),
   imported:row.status==='imported-inactive',trigger,recovery,...(closure?{closure}:{})}
 })
}
