import type {Bindings} from './control.server.ts'
import type {NotificationEvent} from './notification-content.ts'

// Two things end an incident: passing checks (a `recovery` event), or a pause of its monitor, which says nothing about the target and
// never counts as a recovery. A pause is kept on the incident's own timeline, as the `pause_applied` entry whose id starts `closed:`,
// so releases before this one read the same stores and archives; where both are there, the pause came first. These are SQL over the
// incident's opening `outbox` row, named by the caller.
export const pausedIncident=(id:string)=>`EXISTS(SELECT 1 FROM incident_timeline p WHERE p.incident_id=${id} AND p.kind='pause_applied' AND p.id GLOB 'closed:*')`
export const closedByPause=(opened:string)=>pausedIncident(`${opened}.id`)
const recoveryOf=(opened:string,select:string)=>`SELECT ${select} FROM outbox r WHERE r.monitor_id=${opened}.monitor_id AND r.kind='recovery' AND json_extract(r.event,'$.incidentKey')=json_extract(${opened}.event,'$.incidentKey')`
export const incidentOpen=(opened:string)=>`(NOT EXISTS(${recoveryOf(opened,'1')}) AND NOT ${closedByPause(opened)})`
/** What ended the incident, as JSON, or NULL while it is open. */
export const endingOf=(opened:string)=>`COALESCE((SELECT json_object('kind','closed','observedAt',MIN(p.occurred_at)) FROM incident_timeline p
  WHERE p.incident_id=${opened}.id AND p.kind='pause_applied' AND p.id GLOB 'closed:*' HAVING COUNT(*)>0),(${recoveryOf(opened,'r.event')} ORDER BY r.rowid LIMIT 1))`
const PAUSED='The monitor was paused while the incident was open. No passing check confirmed a recovery.'
/** Reads the answer of `endingOf`. */
export function incidentEnd(ending:string|null){
 const end=ending?JSON.parse(ending) as NotificationEvent|{kind:'closed';observedAt:number}:null
 return {end,recovery:end&&end.kind!=='closed'?end as NotificationEvent:null,
  closure:end?.kind==='closed'?{reason:'monitor_paused' as const,at:end.observedAt,explanation:PAUSED}:null}
}
/** The incidents a pause closed whose contacts have not heard that checks pass again, oldest first. */
export async function recoveriesOwed(db:D1Database,monitorId:string){
 return (await db.prepare(`SELECT json_extract(o.event,'$.incidentKey') AS key FROM outbox o WHERE o.monitor_id=? AND o.kind='trigger' AND o.status<>'imported-inactive'
  AND ${closedByPause('o')} AND NOT EXISTS(${recoveryOf('o','1')}) ORDER BY o.rowid`).bind(monitorId).all<{key:string}>()).results.map(row=>row.key)
}

// A response can be resolved while the monitor is still failing.
export function incidentTiming(trigger:NotificationEvent,end:{observedAt:number}|null,now:number){
 const startedAt=trigger.observedAt,endedAt=end?.observedAt??null
 return {startedAt,endedAt,durationSeconds:Math.max(0,(endedAt??now)-startedAt)/1000}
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
  const trigger=JSON.parse(row.started) as NotificationEvent,{end,recovery,closure}=incidentEnd(row.ended)
  return {id:trigger.id,key:trigger.incidentKey,startedAt:trigger.observedAt,endedAt:end?.observedAt??null,
   durationMs:Math.max(0,(end?.observedAt??now)-trigger.observedAt),imported:row.status==='imported-inactive',trigger,recovery,...(closure?{closure}:{})}
 })
}
