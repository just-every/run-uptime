import type {Bindings} from './control.server.ts'
import {currentReservation,lastMailOfferCode,staleDisabledTest,stopOnReturnCode,testWhileDisabled,unmarkedTest,unusedSchedule} from './notification-history.server.ts'
import {submittedMail,unsubmittedMail} from './notification-mail-history.server.ts'
import {NOTIFICATION_NAMESPACE} from './notifications.server.ts'

// Webhook jobs stay 'queued' even while their delivery is in flight or
// finished. The reservation and any existing outcome win over cancellation.
const waiting=`j.state='queued' AND j.claim IS NULL AND j.finished_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications'
  AND d.id=j.id AND (d.state<>'queued' OR d.claim IS NOT NULL))`

// Older installs did not distinguish a test requested while disabled from
// one queued before disable. Settle the backlog before either sender polls.
export async function settleDisabledTests(env:Bindings){
 if(await env.DB.prepare(`SELECT 1 FROM notification_jobs j WHERE ${staleDisabledTest} AND ${waiting} LIMIT 1`).first())
  await env.DB.batch(cancel(env,staleDisabledTest))
}

// Follow the destination edit in the same transaction. Switching off stops
// every waiting job. A rename while disabled keeps deliberate tests. Switching
// back on before the first poll must also retire unmarked tests.
export function cancelDestinationStatements(env:Bindings,{id,wasEnabled,enabled}:{id:string;wasEnabled:boolean;enabled:boolean}){
 if(wasEnabled&&enabled)return []
 const scope=wasEnabled?'1':enabled?unmarkedTest:`NOT ${testWhileDisabled}`
 return [
  ...cancel(env,`j.destination_id=? AND ${scope}`,id),
  // A committed reservation can finish. If its holder gives it back unused
  // or the relay refuses it, remember the switch across a later re-enable.
  env.DB.prepare(`WITH held(id,reason) AS MATERIALIZED (
    SELECT j.id,'${stopOnReturnCode}' FROM notification_jobs j WHERE j.destination_id=?1 AND ${unsubmittedMail}
    UNION ALL
    SELECT j.id,'${stopOnReturnCode}' FROM notification_jobs j JOIN integration_deliveries d ON d.id=j.id
     JOIN notification_claim_custody c ON c.claim=d.claim
     WHERE j.destination_id=?1 AND c.started_at IS NULL AND ${currentReservation}
    ${wasEnabled?`UNION ALL
    SELECT j.id,'${lastMailOfferCode}' FROM notification_jobs j JOIN notification_delivery_attempts s ON s.delivery_id=j.id
     WHERE j.destination_id=?1 AND ${submittedMail}`:''})
   UPDATE notification_jobs AS j SET code=held.reason FROM held
   WHERE j.id=held.id AND json_extract(j.event,'$.kind')='test' AND ${scope}`).bind(id),
 ]
}

function cancel(env:Bindings,scope:string,...values:string[]){
 const now=Date.now(),batch=crypto.randomUUID()
 // A private marker ties the envelope, unused schedule and unsent drill to
 // the exact jobs changed in this batch. Never revise an earlier attempt.
 const selected="SELECT id FROM notification_jobs WHERE state='rejected' AND claim=?"
 return [
  env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='destination_disabled',finished_at=MAX(created_at,?),claim=?
   WHERE ${scope} AND ${waiting}`).bind(now,batch,...values),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=?
   WHERE namespace=? AND state='queued' AND id IN (${selected})`).bind(now,NOTIFICATION_NAMESPACE,batch),
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category='rejected',code='destination_disabled'
   WHERE ${unusedSchedule} AND delivery_id IN (${selected} AND json_extract(event,'$.kind')='test')`).bind(now,batch),
  env.DB.prepare(`UPDATE alert_drills SET token_hash=NULL,token_ciphertext=NULL
   WHERE submitted_at IS NULL AND confirmed_at IS NULL AND delivery_id IN (${selected})`).bind(batch),
  env.DB.prepare(`UPDATE notification_jobs SET claim=NULL WHERE state='rejected' AND claim=?`).bind(batch),
 ]
}
