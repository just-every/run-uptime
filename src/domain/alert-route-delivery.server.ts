import {routeFilterSql} from './alert-route-filters.ts'
import {selectedTeamRecipientSql} from './alert-team-policy.ts'
import {selectedRouteSql} from './alert-routes-policy.ts'
import {mayHaveArrived} from './mail-offers.ts'
import type {NotificationEvent} from './notification-content.ts'
import type {Bindings} from './control.server.ts'
/** This contact's reminders of an outage, as `rj`. A reminder's id starts with its trigger's. */
export const remindersOf=(trigger:string)=>`rj.id>'reminder:'||${trigger}.id||':' AND rj.id<'reminder:'||${trigger}.id||';' AND rj.destination_id=${trigger}.destination_id AND rj.credential_id=${trigger}.credential_id`;
const reminderIs=(trigger:string,state:'accepted'|'sending')=>`EXISTS(SELECT 1 FROM notification_jobs rj LEFT JOIN integration_deliveries rd ON rd.namespace='uptime-notifications' AND rd.id=rj.id
 WHERE ${remindersOf(trigger)} AND (CASE WHEN rj.kind='email' THEN rj.state ELSE COALESCE(rd.state,rj.state) END)='${state}')`;
/** A reminder this contact accepted told it of the outage even when the first notice failed. */
const reminderAccepted=(trigger:string)=>reminderIs(trigger,'accepted');
/** A mail that waits for its next try, or makes it (mail-offers.ts). */
export const offeredAgain=(job:string)=>`(${job}.kind='email' AND ${job}.state IN ('queued','sending')
 AND EXISTS(SELECT 1 FROM notification_delivery_attempts tried WHERE tried.delivery_id=${job}.id AND tried.finished_at IS NOT NULL))`;
/** The Down mail was offered again until its outage was over, and never got through. */
export const OUTAGE_OVER='outage_over';
const mailMayBeThere=(job:string)=>`(${job}.kind='email' AND EXISTS(SELECT 1 FROM notification_delivery_attempts gone WHERE gone.delivery_id=${job}.id AND ${mayHaveArrived('gone')}))`;
/** By mail this contact may have heard of the outage, by its first notice or by a reminder. */
export const mayHaveHeard=(trigger:string)=>`(${mailMayBeThere(trigger)} OR EXISTS(SELECT 1 FROM notification_jobs rj WHERE ${remindersOf(trigger)} AND ${mailMayBeThere('rj')}))`;
/** A Down mail that has not got through yet. If it never does, the contact hears of the outage at its end. */
const stillTried=(trigger:string)=>`(json_extract(${trigger}.event,'$.kind')='trigger' AND (${trigger}.kind='email' AND ${trigger}.state='sending' OR ${offeredAgain(trigger)}))`;
const wantsNoEnd=(trigger:string)=>`EXISTS(SELECT 1 FROM alert_contact_schedules no WHERE no.trigger_job_id=${trigger}.id AND no.recovery=0)`;
const endedUnheard=(trigger:string)=>`(${trigger}.kind='email' AND ${trigger}.code='${OUTAGE_OVER}' AND NOT ${mayHaveHeard(trigger)})`;
const openingState=(trigger:string,delivery:string)=>`(CASE WHEN ${trigger}.kind='email' THEN ${trigger}.state ELSE COALESCE(${delivery}.state,${trigger}.state) END)`;
/** Whether this contact hears that the outage is over. A Down mail that never got through is made up for by it, also where the contact
 * was set to hear of no recovery. Otherwise the contact accepted a notice of the outage or, by mail, may have got one. */
const hearsTheEnd=(trigger:string,delivery:string)=>`(${endedUnheard(trigger)} OR (NOT ${wantsNoEnd(trigger)} AND (${openingState(trigger,delivery)}='accepted' OR ${reminderAccepted(trigger)}
 OR (${trigger}.kind='email' AND ${trigger}.state IN ('rejected','uncertain') AND json_extract(${trigger}.event,'$.kind')='trigger' AND ${mayHaveHeard(trigger)}))))`;
/** All references are fixed SQL aliases supplied by this module's callers. A close of any kind needs a matched opening
 * this contact accepted, or for a mail about an outage may have got; a missing match never stands in for that (#259). */
export const recoveryAccepted=(job='j')=>`((json_extract(${job}.event,'$.kind') NOT IN ('recovery','dependency_recovery','slow_recovery') AND NOT EXISTS(SELECT 1 FROM alert_recovery_matches rm WHERE rm.recovery_job_id=${job}.id)) OR EXISTS(
 SELECT 1 FROM alert_recovery_matches rm JOIN notification_jobs t ON t.id=rm.trigger_job_id
 LEFT JOIN integration_deliveries td ON td.namespace='uptime-notifications' AND td.id=t.id
 WHERE rm.recovery_job_id=${job}.id AND t.credential_id=${job}.credential_id AND t.destination_id=${job}.destination_id
 AND (json_extract(${job}.event,'$.kind')<>'recovery' OR (
  json_extract(t.event,'$.kind')='trigger' AND json_extract(t.event,'$.monitorId')=json_extract(${job}.event,'$.monitorId')
  AND json_extract(t.event,'$.incidentKey')=json_extract(${job}.event,'$.incidentKey')
  AND EXISTS(SELECT 1 FROM alert_contact_schedules rc WHERE rc.trigger_job_id=t.id)))
 AND ${hearsTheEnd('t','td')}))`;
export function incidentDeliveryStatements(env:Bindings,event:NotificationEvent,guard:string,values:unknown[],slowRoute?:any){
 const eventJson=JSON.stringify(event),openingKind=event.kind==='slow_recovery'?'slow':event.kind==='dependency_recovery'?'dependency':'trigger';
 const custom=event.kind==='slow'&&Array.isArray(slowRoute?.destinationIds),selection=custom?`SELECT 'selected' mode,? destination_ids,? contact_settings,'{}' fallback,'[]' team_ids,normal.filters,normal.quiet_hours FROM (SELECT 1) seed LEFT JOIN (${selectedRouteSql}) normal ON 1`:selectedRouteSql,selectionValues=custom?[JSON.stringify(slowRoute.destinationIds),JSON.stringify(slowRoute.contactSettings??{}),event.monitorId]:[event.monitorId];
 // An expiry warning and its renewal go once to every contact the route selects. No route filter can name an expiry, so filters do not hold it back.
 const expiry=event.kind==='expiry'||event.kind==='renewal';
 if(expiry||event.kind==='trigger'||event.kind==='slow'||event.kind==='dependency')return [env.DB.prepare(`WITH selected AS (${selection}), incoming AS (SELECT ? event)
 INSERT OR IGNORE INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at)
 SELECT ?||':'||d.id,?,d.id,d.name,d.kind,d.credential_id,?,? FROM notification_destinations d JOIN monitors m ON m.id=? CROSS JOIN incoming
 WHERE d.enabled=1 AND d.deleted_at IS NULL
 AND ((COALESCE((SELECT mode FROM selected),'all')='all' AND d.id NOT GLOB 'pingdom-contact-*') OR d.id IN(SELECT value FROM json_each((SELECT destination_ids FROM selected))) OR ${selectedTeamRecipientSql('(SELECT team_ids FROM selected)')})
 AND ${expiry?'1':routeFilterSql("COALESCE((SELECT filters FROM selected),'{}')",'incoming.event','m.definition')}
 AND EXISTS(SELECT 1 FROM notification_credentials c WHERE c.id=d.credential_id AND c.retired_at IS NULL AND c.unavailable_at IS NULL AND (c.ciphertext IS NOT NULL OR c.endpoint IS NOT NULL))
 AND EXISTS(SELECT 1 FROM outbox WHERE id=?) AND ${guard}`).bind(...selectionValues,eventJson,event.id,event.id,eventJson,event.observedAt,event.monitorId,event.id,...values),
  env.DB.prepare(`WITH selected AS (${selection}) INSERT OR IGNORE INTO alert_team_deliveries(trigger_job_id,operator_id,team_ids)
   SELECT j.id,rc.operator_id,(SELECT team_ids FROM selected) FROM notification_jobs j JOIN notification_destinations d ON d.id=j.destination_id JOIN alert_recipient_consents rc ON rc.destination_id=d.id JOIN monitors m ON m.id=?
   WHERE j.event_id=? AND COALESCE((SELECT mode FROM selected),'all')='selected' AND d.id NOT IN(SELECT value FROM json_each((SELECT destination_ids FROM selected))) AND ${selectedTeamRecipientSql('(SELECT team_ids FROM selected)')} AND ${guard}`).bind(...selectionValues,event.monitorId,event.id,...values),
  // DEPENDENCY-002: a dependency notice is sent once at its transition to every contact the route selects, and once more on recovery;
  // the contact's delay and repeat do not apply, but its quiet hours do.
  ...(expiry?[]:event.kind==='dependency'?[env.DB.prepare(`WITH selected AS (${selection}) INSERT OR IGNORE INTO alert_contact_schedules(trigger_job_id,monitor_id,incident_key,due_at,repeat_ms,max_repeats,next_at,recovery,stop_on_ack,quiet_rules,route_quiet_rules)
   SELECT j.id,?,?,?,0,NULL,NULL,1,0,json_extract(s.value,'$.quietHours'),(SELECT quiet_hours FROM selected)
   FROM notification_jobs j LEFT JOIN json_each(COALESCE((SELECT contact_settings FROM selected),'{}')) s ON s.key=j.destination_id
   WHERE j.event_id=? AND ${guard}`).bind(...selectionValues,event.monitorId,event.incidentKey,event.observedAt,event.id,...values)]:[env.DB.prepare(`WITH selected AS (${selection}) INSERT OR IGNORE INTO alert_contact_schedules(trigger_job_id,monitor_id,incident_key,due_at,repeat_ms,max_repeats,next_at,recovery,stop_on_ack,quiet_rules,route_quiet_rules)
   SELECT j.id,?,?,?+COALESCE(json_extract(s.value,'$.delayMinutes'),0)*60000,COALESCE(json_extract(s.value,'$.repeatMinutes'),0)*60000,json_extract(s.value,'$.maxRepeats'),
    CASE WHEN COALESCE(json_extract(s.value,'$.repeatMinutes'),0)>0 THEN ?+(COALESCE(json_extract(s.value,'$.delayMinutes'),0)+json_extract(s.value,'$.repeatMinutes'))*60000 ELSE NULL END,
    COALESCE(json_extract(s.value,'$.recovery'),1),COALESCE(json_extract(s.value,'$.stopOnAck'),0),json_extract(s.value,'$.quietHours'),(SELECT quiet_hours FROM selected)
   FROM notification_jobs j LEFT JOIN json_each(COALESCE((SELECT contact_settings FROM selected),'{}')) s ON s.key=j.destination_id
   WHERE j.event_id=? AND ${guard}`).bind(...selectionValues,event.monitorId,event.incidentKey,event.observedAt,event.observedAt,event.id,...values)]),
  // DELIVERY-002: snapshot the route's fallback chain with the confirmed trigger or dependency notice; slow notices have none.
  ...((event.kind==='trigger'||event.kind==='dependency')&&!custom?[env.DB.prepare(`WITH selected AS (${selection}) INSERT OR IGNORE INTO alert_fallback_chains(event_id,monitor_id,incident_key,destination_ids,deadline_ms,contact_settings,created_at,route_quiet_rules)
   SELECT ?,?,?,json_extract(s.fallback,'$.destinationIds'),json_extract(s.fallback,'$.deadlineSeconds')*1000,s.contact_settings,?,s.quiet_hours FROM selected s
   WHERE EXISTS(SELECT 1 FROM notification_jobs WHERE event_id=?) AND s.mode='selected' AND json_array_length(json_extract(s.fallback,'$.destinationIds'))>0 AND EXISTS(SELECT 1 FROM outbox WHERE id=?) AND ${guard}`).bind(...selectionValues,event.id,event.monitorId,event.incidentKey,event.observedAt,event.id,event.id,...values)]:[])];
 return [
  env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at)
   SELECT ?||':'||d.id,?,d.id,d.name,d.kind,t.credential_id,?,? FROM notification_jobs t
   JOIN notification_destinations d ON d.id=t.destination_id AND d.credential_id=t.credential_id
   WHERE json_extract(t.event,'$.kind')=? AND json_extract(t.event,'$.monitorId')=? AND json_extract(t.event,'$.incidentKey')=?
   AND d.enabled=1 AND d.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM alert_contact_schedules s WHERE s.trigger_job_id=t.id AND (s.recovery=0 AND NOT ${stillTried('t')} OR s.due_at>=?)) AND EXISTS(SELECT 1 FROM outbox WHERE id=?) AND ${guard}`)
   .bind(event.id,event.id,eventJson,event.observedAt,openingKind,event.monitorId,event.incidentKey,event.observedAt,event.id,...values),
  env.DB.prepare(`INSERT OR IGNORE INTO alert_recovery_matches(recovery_job_id,trigger_job_id)
   SELECT r.id,t.id FROM notification_jobs r JOIN notification_jobs t ON t.destination_id=r.destination_id AND t.credential_id=r.credential_id
   WHERE r.event_id=? AND json_extract(t.event,'$.kind')=? AND json_extract(t.event,'$.monitorId')=? AND json_extract(t.event,'$.incidentKey')=? AND ${guard}`)
   .bind(event.id,openingKind,event.monitorId,event.incidentKey,...values),
 ];
}
/** A terminal unsuccessful trigger authorizes its recovery only as hearsTheEnd says. A pending
 * trigger, or a reminder on its way as the outage ended, leaves the recovery queued until its own outcome is known. */
export async function settleUnmatchedRecoveries(env:Bindings){
 const now=Date.now();
 await env.DB.batch([
  env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='trigger_not_accepted',finished_at=? WHERE state='queued'
   AND EXISTS(SELECT 1 FROM alert_recovery_matches rm JOIN notification_jobs t ON t.id=rm.trigger_job_id
    LEFT JOIN integration_deliveries td ON td.namespace='uptime-notifications' AND td.id=t.id
    WHERE rm.recovery_job_id=j.id AND ${openingState('t','td')} IN ('accepted','rejected','uncertain','imported-inactive') AND NOT ${hearsTheEnd('t','td')} AND NOT ${reminderIs('t','sending')})`).bind(now),
  env.DB.prepare(`UPDATE integration_deliveries AS d SET state='rejected',next_at=? WHERE namespace='uptime-notifications' AND state='queued'
   AND EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=d.id AND j.state='rejected' AND j.code='trigger_not_accepted')`).bind(now),
 ]);
}
