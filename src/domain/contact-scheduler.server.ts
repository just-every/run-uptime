import {incidentProof,incidentReady,sqlNow as databaseNow} from './incident-admission.server.ts'
import {effectiveState,withdrawn} from './incident-contacts.server.ts'
import {reportDeliveryReady} from './reports/recurring.server.ts'
import {teamDeliveryReady} from './alert-team-policy.ts'
import {offeredAgain,OUTAGE_OVER} from './alert-route-delivery.server.ts'
import {mayHaveArrived} from './mail-offers.ts'
import {contactQuietUntil,type ContactQuietHours} from './contact-quiet.ts'
import type {Bindings} from './control.server.ts'
import {auditStatement,automated} from './audit.server.ts'
import type {NotificationEvent} from './notification-content.ts'
// The unary plus drops the column's text affinity so the outbox expression index serves the lookup.
// Every caller uses fixed module-owned SQL aliases. Check at claim AND at the
// transport boundary so a recovered incident cannot send a previously polled delay.
const closed=`EXISTS(SELECT 1 FROM outbox r WHERE r.monitor_id=s.monitor_id AND r.kind=CASE WHEN json_extract(t.event,'$.kind')='slow' THEN 'slow_recovery' WHEN json_extract(t.event,'$.kind')='dependency' THEN 'dependency_recovery' ELSE 'recovery' END AND json_extract(r.event,'$.incidentKey')=+s.incident_key)`;
const active=`NOT (${closed})
 AND NOT EXISTS(SELECT 1 FROM slow_acknowledgements a WHERE a.opening_event_id=t.event_id AND s.stop_on_ack=1)
 AND NOT EXISTS(SELECT 1 FROM incident_work w WHERE w.incident_id=t.event_id AND (w.stop_reason IS NOT NULL OR w.status='resolved' OR (s.stop_on_ack=1 AND w.status='acknowledged')))`;
const dependencyPrimaryAccepted=(job:string)=>`(json_extract(${job}.event,'$.kind')='dependency' AND json_extract(${job}.event,'$.fallbackContext') IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM json_each(json_extract(${job}.event,'$.fallbackContext.previous')) p
  LEFT JOIN notification_jobs prior ON prior.id=json_extract(p.value,'$.deliveryId')
  LEFT JOIN integration_deliveries delivery ON delivery.namespace='uptime-notifications' AND delivery.id=prior.id
  WHERE COALESCE(CASE WHEN prior.state='queued' THEN delivery.state ELSE prior.state END,'queued')<>'accepted'))`;
const contactMatch=(job:string)=>`t.destination_id=${job}.destination_id AND s.monitor_id=json_extract(${job}.event,'$.monitorId') AND s.incident_key=json_extract(${job}.event,'$.incidentKey')`;
export function contactQuietReady(job='j',now=databaseNow){
 return `NOT EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id
  WHERE ${contactMatch(job)} AND (s.quiet_rules IS NOT NULL OR s.route_quiet_rules IS NOT NULL)
  AND (s.quiet_checked_until IS NULL OR s.quiet_checked_until<=${now} OR s.quiet_until>${now}))`;
}
export function contactReady(job='j',now=databaseNow){
 return `(${reportDeliveryReady(job)} AND NOT EXISTS(SELECT 1 FROM scheduled_reports report WHERE report.delivery_id=${job}.id AND report.due_at>${now}) AND ${teamDeliveryReady(job)} AND NOT ${dependencyPrimaryAccepted(job)} AND ${contactQuietReady(job,now)} AND NOT EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id
  WHERE ${contactMatch(job)}
  AND json_extract(${job}.event,'$.kind') IN ('trigger','reminder','slow','slow_reminder','dependency') AND (s.due_at>${now} OR ${closed} OR (json_extract(${job}.event,'$.kind') IN ('reminder','slow_reminder') AND NOT (${active})))))`;
}
// Schedules with a repeat still armed or a queued/sending delivery for their incident. Finished
// incidents keep their rows as history, so every Cron read starts from this bounded set.
const liveSchedules=(id?:string)=>`${id===undefined?'SELECT trigger_job_id FROM alert_contact_schedules WHERE next_at IS NOT NULL UNION ALL ':''}SELECT s2.trigger_job_id FROM notification_jobs j JOIN alert_contact_schedules s2 ON s2.monitor_id=json_extract(j.event,'$.monitorId') AND s2.incident_key=json_extract(j.event,'$.incidentKey') WHERE j.state IN ('queued','sending')${id===undefined?'':' AND j.id=?'}`;
/** Refresh only live dispatch authority. Persist a hold's exact end, reuse it
 * across restarts, and make each evaluation expire at the next real minute so
 * claims cannot reuse an earlier poll on the other side of a quiet boundary. */
export async function refreshContactQuiet(env:Bindings,id?:string){
 const now=Date.now();
 const rows=(await env.DB.prepare(`SELECT s.trigger_job_id,s.quiet_rules,s.route_quiet_rules,s.quiet_until FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id
  WHERE s.trigger_job_id IN(${liveSchedules(id)}) AND (s.quiet_rules IS NOT NULL OR s.route_quiet_rules IS NOT NULL) AND (s.quiet_checked_until IS NULL OR s.quiet_checked_until<=?)
  AND (EXISTS(SELECT 1 FROM notification_jobs j WHERE ${contactMatch('j')} AND j.state IN ('queued','sending')
   ${id===undefined?'':'AND j.id=?'} AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=j.id AND d.state NOT IN ('queued','sending'))) ${id===undefined?`OR (s.next_at IS NOT NULL AND ${active})`:''})`)
  .bind(...(id===undefined?[]:[id]),now,...(id===undefined?[]:[id])).all<{trigger_job_id:string;quiet_rules:string|null;route_quiet_rules:string|null;quiet_until:number|null}>()).results;
 if(!rows.length)return;
 const checkedUntil=Math.floor(now/60000)*60000+60000,ends=new Map<string,number|null>();
 await env.DB.batch(rows.map(row=>{
  const key=JSON.stringify([row.quiet_rules,row.route_quiet_rules]);
  if(!ends.has(key)){const holds=[row.quiet_rules,row.route_quiet_rules].filter((v):v is string=>v!==null).map(v=>contactQuietUntil(JSON.parse(v) as ContactQuietHours,now)).filter((v):v is number=>v!==null);ends.set(key,holds.length?Math.max(...holds):null)}
  const until=ends.get(key)!;
  return env.DB.prepare(`UPDATE alert_contact_schedules SET quiet_until=?,quiet_checked_until=? WHERE trigger_job_id=? AND quiet_rules IS ? AND route_quiet_rules IS ? AND (quiet_checked_until IS NULL OR quiet_checked_until<=?)`)
   .bind(until,checkedUntil,row.trigger_job_id,row.quiet_rules,row.route_quiet_rules,now);
 }));
}
// While a first notice waits for its next try, no reminder is made beside it. After one that is not sent again, failed or
// uncertain, the reminders chosen for this contact still come: each is a new message, and this contact is the one that has
// not heard of the outage. A fallback contact that steps in does not change that: it may not take its notice either.
// At most one queued reminder per original contact. A send which missed
// several slots covers them up to its own start, including a delayed initial.
// One that came late also covers the slot that follows in less than half the
// interval, so that nobody hears the same twice within minutes. Reminders set
// less than ten minutes apart are meant to come that close, but not within a
// minute of a first mail that came late.
const COVERS_NEXT=10*60000,LATE_COVERS=60000
const sameContact=`${contactMatch('r')} AND json_extract(r.event,'$.kind')='reminder'`
const repeatReady=`${active} AND ${incidentReady('t')}
 AND s.next_at<=${databaseNow} AND s.repeat_ms>0 AND t.state<>'imported-inactive'
 AND ((s.quiet_rules IS NULL AND s.route_quiet_rules IS NULL) OR (s.quiet_checked_until>${databaseNow} AND (s.quiet_until IS NULL OR s.quiet_until<=${databaseNow})))
 AND EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=t.destination_id AND d.credential_id=t.credential_id AND d.enabled=1 AND d.deleted_at IS NULL)
 AND (json_extract(t.event,'$.kind')='slow' OR (
  NOT ${withdrawn('t')} AND EXISTS(SELECT 1 FROM notification_jobs initial
   LEFT JOIN integration_deliveries di ON di.namespace='uptime-notifications' AND di.id=initial.id
   WHERE initial.id=t.id AND (${effectiveState('initial','di')}='accepted' OR (${effectiveState('initial','di')} IN ('rejected','uncertain')
    AND EXISTS(SELECT 1 FROM notification_delivery_attempts tried WHERE tried.delivery_id=initial.id))))
  AND NOT EXISTS(SELECT 1 FROM notification_jobs r LEFT JOIN integration_deliveries dr ON dr.namespace='uptime-notifications' AND dr.id=r.id
   WHERE ${sameContact} AND ${effectiveState('r','dr')} IN ('queued','sending'))))`
export async function advanceContactSchedules(env:Bindings){
 await refreshContactQuiet(env);
 const now=Date.now(),proof=await incidentProof(env);
 // Settle only queued work. Started/uncertain transports keep their own outcome.
 await env.DB.batch([
  env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='team_recipient_ineligible',finished_at=? WHERE state='queued' AND NOT ${teamDeliveryReady()} AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=j.id AND d.state<>'queued')`).bind(now),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=? WHERE namespace='uptime-notifications' AND state='queued' AND id IN(SELECT id FROM notification_jobs WHERE code='team_recipient_ineligible')`).bind(now),
  // The outage ended before this mail got through: the contact gets one that says from when to when it was (alert-route-delivery).
  env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='${OUTAGE_OVER}',claim_until=NULL,finished_at=? WHERE state='queued' AND json_extract(j.event,'$.kind')='trigger' AND ${offeredAgain('j')} AND NOT ${withdrawn()}
   AND EXISTS(SELECT 1 FROM outbox r WHERE r.monitor_id=json_extract(j.event,'$.monitorId') AND r.kind='recovery' AND json_extract(r.event,'$.incidentKey')=json_extract(j.event,'$.incidentKey'))`).bind(now),
  env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='contact_schedule_stopped',finished_at=? WHERE state='queued' AND json_extract(j.event,'$.kind') IN ('trigger','reminder','slow','slow_reminder','dependency') AND (${withdrawn()} OR (NOT ${contactReady('j',String(now))}
   AND EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id WHERE t.destination_id=j.destination_id AND s.monitor_id=json_extract(j.event,'$.monitorId') AND s.incident_key=json_extract(j.event,'$.incidentKey') AND (${closed} OR ${dependencyPrimaryAccepted('j')} OR (json_extract(j.event,'$.kind') IN ('reminder','slow_reminder') AND NOT (${active}))))))
   AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=j.id AND d.state<>'queued')`).bind(now),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=? WHERE namespace='uptime-notifications' AND state='queued' AND id IN(SELECT id FROM notification_jobs WHERE code='contact_schedule_stopped')`).bind(now),
  env.DB.prepare(`UPDATE alert_contact_schedules AS s SET next_at=NULL WHERE s.next_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM notification_jobs t WHERE t.id=s.trigger_job_id AND ${active})`),
 ]);
 const rows=await env.DB.prepare(`SELECT s.*,t.event,t.event_id,t.destination_id,t.destination_name,t.kind,t.credential_id,
   (SELECT MAX(a.started_at) FROM notification_jobs r JOIN notification_delivery_attempts a ON a.delivery_id=r.id
     WHERE r.id=t.id OR (${sameContact})) last_start,
   (SELECT MAX(a.started_at) FROM notification_jobs r JOIN notification_delivery_attempts a ON a.delivery_id=r.id
     WHERE (a.outcome_category='accepted' OR ${mayHaveArrived('a')}) AND (r.id=t.id OR (${sameContact}))) last_heard,
  (SELECT MAX(a.started_at) FROM notification_delivery_attempts a WHERE a.delivery_id=t.id AND t.kind='email' AND a.number>1 AND (a.outcome_category='accepted' OR ${mayHaveArrived('a')})) late_first
   FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id
   WHERE s.next_at<=? AND ${repeatReady} ORDER BY s.next_at LIMIT 100`).bind(now,proof.json).all<any>();
 for(const row of rows.results){
  const future=row.due_at+(Math.floor((now-row.due_at)/row.repeat_ms)+1)*row.repeat_ms
  if(JSON.parse(row.event).kind==='trigger'&&(row.last_start!==null&&row.last_start>=row.next_at||row.repeat_ms>=COVERS_NEXT&&row.last_heard!==null&&row.last_heard>row.next_at-row.repeat_ms/2||row.late_first!==null&&row.late_first>row.next_at-LATE_COVERS)){
   await env.DB.prepare('UPDATE alert_contact_schedules SET next_at=? WHERE trigger_job_id=? AND next_at=?').bind(future,row.trigger_job_id,row.next_at).run()
   continue
  }
  const number=row.emitted_repeats+1;
  const slow=JSON.parse(row.event).kind==='slow';
  const event:NotificationEvent={...JSON.parse(row.event),id:`reminder:${row.trigger_job_id}:${number}`,kind:slow?'slow_reminder':'reminder',eventType:slow?'uptime.slow.reminder':'uptime.incident.reminder',title:`Reminder ${number}: ${JSON.parse(row.event).monitorName}`,observedAt:now};
  // Continue on the confirmation-anchored cadence, skipping missed windows
  // after downtime instead of delivering a burst of obsolete reminders.
  const next=row.max_repeats!==null&&number>=row.max_repeats?null:future;
  const guard=`EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id WHERE s.trigger_job_id=? AND s.emitted_repeats=? AND s.next_at=? AND ${repeatReady})`;
  const values=[row.trigger_job_id,row.emitted_repeats,row.next_at,proof.json];
  await env.DB.batch([
   env.DB.prepare(`INSERT OR IGNORE INTO outbox(id,monitor_id,slot_id,kind,event) SELECT ?,?,?,?,? WHERE ${guard}`).bind(event.id,event.monitorId,event.slotId,event.kind,JSON.stringify(event),...values),
   env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at)
    SELECT ?,?,?,?,?,?,?,? WHERE changes()=1 AND EXISTS(SELECT 1 FROM outbox WHERE id=?)`).bind(`${event.id}:${row.destination_id}`,event.id,row.destination_id,row.destination_name,row.kind,row.credential_id,JSON.stringify(event),now,event.id),
   auditStatement(env,automated,'reminder_schedule','notification',crypto.randomUUID(),'changes()=1',[],now),
   env.DB.prepare(`UPDATE alert_contact_schedules SET emitted_repeats=?,next_at=? WHERE trigger_job_id=? AND emitted_repeats=? AND next_at=? AND changes()=1 AND EXISTS(SELECT 1 FROM outbox WHERE id=?)`).bind(number,next,row.trigger_job_id,row.emitted_repeats,row.next_at,event.id),
  ]);
 }
}
export async function nextContactFollowupDetail(env:Bindings,incidentId:string){
 const now=Date.now();
 // The same first notices as in repeatReady: one that was given up before any try is followed by no repeat, so none is promised.
 const repeats=`(json_extract(t.event,'$.kind')='slow' OR EXISTS(SELECT 1 FROM notification_jobs initial
  LEFT JOIN integration_deliveries di ON di.namespace='uptime-notifications' AND di.id=initial.id
  WHERE initial.id=t.id AND (${effectiveState('initial','di')} IN ('queued','sending','accepted') OR (${effectiveState('initial','di')} IN ('rejected','uncertain')
   AND EXISTS(SELECT 1 FROM notification_delivery_attempts tried WHERE tried.delivery_id=initial.id)))))`;
 const row=await env.DB.prepare(`SELECT t.id AS deliveryId,
  CASE WHEN t.state='queued' AND (s.due_at>? OR s.quiet_until>? OR ${offeredAgain('t')}) THEN MAX(s.due_at,COALESCE(s.quiet_until,s.due_at),COALESCE(CASE WHEN ${offeredAgain('t')} THEN t.claim_until END,s.due_at)) WHEN ${active} AND s.next_at IS NOT NULL AND ${repeats} THEN MAX(s.next_at,COALESCE(s.quiet_until,s.next_at)) ELSE NULL END AS due,
  CASE WHEN t.state='queued' AND (s.due_at>? OR s.quiet_until>? OR ${offeredAgain('t')}) THEN 'notification' ELSE 'reminder' END AS kind
  FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id WHERE t.event_id=? AND NOT ${closed} ORDER BY due IS NULL,due,t.id LIMIT 1`).bind(now,now,now,now,incidentId).first<{deliveryId:string;due:number|null;kind:'notification'|'reminder'}>();
 return row?.due===null||!row?null:row;
}
export async function nextContactFollowup(env:Bindings,incidentId:string){return (await nextContactFollowupDetail(env,incidentId))?.due??null}
