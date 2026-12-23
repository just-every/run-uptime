import {incidentKind,incidentReady,sqlNow} from './incident-admission.server.ts'
import {offeredAgain,recoveryAccepted} from './alert-route-delivery.server.ts'
import {pausedIncident} from './incidents.server.ts'
import {OFFER_EVERY_MS} from './notification-retry.ts'

// An acknowledged delayed primary can still be due. Derived work honours
// the saved stop policy and can never use a superseded parent's acceptance.
export const effectiveState=(j:string,d:string)=>`CASE WHEN ${j}.state='queued' THEN COALESCE(${d}.state,${j}.state) ELSE ${j}.state END`
export const stopped=(event:string,onAck:string)=>`EXISTS(SELECT 1 FROM incident_work w WHERE w.incident_id=${event}
 AND (w.stop_reason IS NOT NULL OR w.status='resolved' OR (${onAck}=1 AND w.status='acknowledged')))`
export const parentAccepted=(job:string)=>`NOT EXISTS(
 SELECT 1 FROM json_each(${job}.event,'$.fallbackContext.previous') named
 LEFT JOIN notification_jobs parent ON parent.id=json_extract(named.value,'$.deliveryId') LEFT JOIN integration_deliveries pd ON pd.id=parent.id AND pd.namespace='uptime-notifications'
 WHERE (parent.event_id=${job}.event_id AND ${effectiveState('parent','pd')}<>'accepted')
 OR (parent.id IS NULL AND json_extract(named.value,'$.code')='destination_unavailable'))`
const ownAck=(job:string)=>`(SELECT stop_on_ack FROM alert_contact_schedules WHERE trigger_job_id=${job}.id)`
export const withdrawn=(job='j')=>`(json_extract(${job}.event,'$.kind')='trigger' AND
 (${stopped(job+'.event_id','0')} OR (${offeredAgain(job)} AND (${pausedIncident(job+'.event_id')} OR ${stopped(job+'.event_id',ownAck(job))})) OR (json_extract(${job}.event,'$.fallbackContext') IS NOT NULL AND
 (${parentAccepted(job)} OR ${stopped(job+'.event_id',ownAck(job))}))))`

// When a new incident overtakes a queued close for this same contact,
// give the matched close its own turn first, without blocking other contacts.
// A close that its mail provider refused has had that turn.
const pendingClose=(job:string)=>`EXISTS(SELECT 1 FROM notification_jobs prior
 LEFT JOIN integration_deliveries old ON old.namespace='uptime-notifications' AND old.id=prior.id
 WHERE prior.destination_id=${job}.destination_id AND prior.credential_id=${job}.credential_id
 AND json_extract(prior.event,'$.monitorId')=json_extract(${job}.event,'$.monitorId')
 AND json_extract(prior.event,'$.kind')='recovery' AND prior.created_at<=${job}.created_at AND NOT (prior.state='queued' AND ${offeredAgain('prior')})
 AND ${effectiveState('prior','old')} IN ('queued','sending') AND ${recoveryAccepted('prior')})`
export function sendReady(job='j'){
 return `(${incidentReady(job)} AND ${recoveryAccepted(job)} AND NOT ${withdrawn(job)}
  AND (NOT (${incidentKind(job)}) OR json_extract(${job}.event,'$.kind')='recovery' OR NOT ${pendingClose(job)}))`
}
/** An alarm offered until it is taken or its outage is over (notification-retry.ts). A pause ends the outage without a recovery. */
export const standingOffer=(d:string,j:string)=>`(json_extract(${d}.retry_delays,'$[#-1]')>=${OFFER_EVERY_MS} AND NOT ${pausedIncident(j+'.event_id')})`
export const beforeRetryEnd=(d:string,j:string,reserved=false)=>`NOT EXISTS(SELECT 1 FROM notification_retry_policy pol
 WHERE pol.delivery_id=${d}.id AND ${d}.created_at+pol.window_ms<=${sqlNow}
 AND (${d}.attempts>${reserved?1:0} OR ${j}.code<>'waiting_for_contact_quiet') AND NOT ${standingOffer(d,j)})`
