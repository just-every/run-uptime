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
  ...(paused?endFollowUp(env.DB,now,column=>`${column}=?1`,monitorId):[])]
}
// A closed incident gets no more repeat reminders, also under an earlier release. The alert of the outage itself still arrives:
// what is on its way is sent, and a fallback contact is still tried while nobody has accepted it. `of` is SQL choosing the
// monitors by the column it is given, and `values` are its parameters.
function endFollowUp(db:D1Database,now:number,of:(column:string)=>string,...values:string[]){
 const closed=`SELECT json_extract(o.event,'$.incidentKey') FROM outbox o WHERE ${of('o.monitor_id')} AND o.kind='trigger' AND ${closedByPause('o')}`
 const reminder=`${of("json_extract(event,'$.monitorId')")} AND json_extract(event,'$.kind')='reminder' AND json_extract(event,'$.incidentKey') IN(${closed})`
 const unsent="NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=notification_jobs.id AND d.state<>'queued')"
 return [
  `UPDATE alert_contact_schedules SET next_at=NULL WHERE ${of('monitor_id')} AND next_at IS NOT NULL AND +incident_key IN(${closed})`,
  `UPDATE integration_deliveries SET state='rejected',next_at=${now} WHERE namespace='uptime-notifications' AND state='queued'
   AND id IN(SELECT id FROM notification_jobs WHERE state='queued' AND ${reminder})`,
  `UPDATE notification_jobs SET state='rejected',code='contact_schedule_stopped',finished_at=${now} WHERE state='queued' AND ${reminder} AND ${unsent}`,
 ].map(sql=>db.prepare(sql).bind(...values))
}

// Releases before 0.5.95 left the incident of a paused monitor open for good. The scheduled run of each full hour looks for
// those: a look reads every monitor, and every run would be too often for the database's daily reads.
/** Closes the incidents that a pause left open, as a pause does now, dated when it was made. Nobody is told. */
export function closeLeftOpen(db:D1Database,scheduledAt:number,now:number){
 if(new Date(scheduledAt).getUTCMinutes())return []
 const paused=(column:string)=>`${column} IN(SELECT id FROM monitors WHERE json_extract(definition,'$.enabled')=0)`
 const left=(select:string)=>`SELECT ${select} FROM monitors m JOIN outbox o ON o.monitor_id=m.id AND o.kind='trigger'
  WHERE json_extract(m.definition,'$.enabled')=0 AND o.status<>'imported-inactive'
   AND NOT EXISTS(SELECT 1 FROM uptime_monitor_drills d WHERE d.monitor_id=m.id) AND ${incidentOpen('o')}`
 return [
  // The earlier release noted the pause in the incident's history: that entry now closes it. Without one, the entry is added.
  db.prepare(`UPDATE incident_timeline SET id='closed:'||id WHERE id IN(${left("(SELECT id FROM incident_timeline WHERE incident_id=o.id AND kind='pause_applied' ORDER BY occurred_at DESC LIMIT 1)")})`),
  db.prepare(`INSERT INTO incident_timeline(id,incident_id,monitor_id,occurred_at,actor_id,kind,data)
   ${left(`'closed:swept:'||o.id,o.id,o.monitor_id,${now},NULL,'pause_applied',json_object('revision',m.revision,'outcome','applied','feature',NULL)`)}`),
  ...endFollowUp(db,now,paused),
 ]
}
