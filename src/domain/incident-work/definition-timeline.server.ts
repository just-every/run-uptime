import type {Bindings} from '../control.server.ts'
import type {AuditActor} from '../audit.server.ts'
import {closedByPause,incidentOpen} from '../incidents.server.ts'
// Stored in the same revision transaction, never reconstructed from today's
// definition. Corrections and later applications append distinct entries.
export function definitionTimeline(env:Bindings,monitorId:string,old:any,definition:any,revision:number,now:number,actor:AuditActor){
 if(!old)return []
 // The maintenance entry is written first: it is for incidents still open, and the pause entry ends them.
 const kinds:string[]=[]
 if((definition.maintenanceUntil>now&&definition.maintenanceUntil!==old.maintenanceUntil)||(definition.maintenanceWindows??[]).some((window:any)=>! (old.maintenanceWindows??[]).some((prior:any)=>JSON.stringify(prior)===JSON.stringify(window))))kinds.push('maintenance_applied')
 const paused=old.enabled&&definition.enabled===false
 if(paused)kinds.push('pause_applied')
 // A paused monitor has no check left that could end its incident, so the pause ends it, with that reason (incidents.server.ts).
 // An isolated drill keeps its own open: only its recovery proves the drill and lets its agent remove it.
 return [...kinds.map(kind=>env.DB.prepare(`INSERT INTO incident_timeline(id,incident_id,monitor_id,occurred_at,actor_id,kind,data)
  SELECT CASE WHEN ? AND o.status<>'imported-inactive' AND NOT EXISTS(SELECT 1 FROM uptime_monitor_drills d WHERE d.monitor_id=o.monitor_id)
   THEN 'closed:' ELSE '' END||?||o.id,o.id,o.monitor_id,?,?,?,? FROM outbox o WHERE o.monitor_id=? AND o.kind='trigger' AND ${incidentOpen('o')}`)
  .bind(Number(kind==='pause_applied'),crypto.randomUUID()+':',now,actor.kind==='operator'?actor.ref:null,kind,JSON.stringify({revision,outcome:'applied',feature:actor.kind==='feature'?actor.ref:null}),monitorId)),
  ...(paused?endFollowUp(env,monitorId,now):[])]
}
// A closed incident is followed up no further: no reminder and no escalation, also under an earlier release. The first alert of
// the outage, already on its way, still arrives.
function endFollowUp(env:Bindings,monitorId:string,now:number){
 const closed=`SELECT json_extract(o.event,'$.incidentKey') FROM outbox o WHERE o.monitor_id=?1 AND o.kind='trigger' AND ${closedByPause('o')}`
 const reminder=`json_extract(event,'$.monitorId')=?1 AND json_extract(event,'$.kind')='reminder' AND json_extract(event,'$.incidentKey') IN(${closed})`
 const unsent="NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=notification_jobs.id AND d.state<>'queued')"
 return [
  env.DB.prepare(`UPDATE alert_contact_schedules SET next_at=NULL WHERE monitor_id=?1 AND next_at IS NOT NULL AND +incident_key IN(${closed})`).bind(monitorId),
  env.DB.prepare(`UPDATE alert_fallback_chains SET ended_at=?2,end_reason='closed' WHERE monitor_id=?1 AND ended_at IS NULL AND +incident_key IN(${closed})`).bind(monitorId,now),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=?2 WHERE namespace='uptime-notifications' AND state='queued'
   AND id IN(SELECT id FROM notification_jobs WHERE state='queued' AND ${reminder})`).bind(monitorId,now),
  env.DB.prepare(`UPDATE notification_jobs SET state='rejected',code='contact_schedule_stopped',finished_at=?2 WHERE state='queued' AND ${reminder} AND ${unsent}`).bind(monitorId,now),
 ]
}
