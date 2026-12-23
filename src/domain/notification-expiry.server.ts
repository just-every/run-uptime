import {settleMissingOpenings} from './recovery-settlement.server.ts'
import {expiringReservation,queuedDelivery} from './notification-history.server.ts'
import {quietReservation} from './notification-claims.server.ts'
import type {Bindings} from './control.server.ts'
import {sqlNow} from './incident-admission.server.ts'
import {beforeRetryEnd} from './incident-contacts.server.ts'
import {noteUntaken} from './untaken-alarms.server.ts'

// Exhaust only a proved pending schedule. An elapsed retry window cannot
// resolve conflicting evidence. The first-send quiet exception still applies.
export function exhaustRetries(env:Bindings){
 const batch=crypto.randomUUID()
 return env.DB.batch([
  ...settleMissingOpenings(env,Date.now()),
  env.DB.prepare(`WITH overdue AS MATERIALIZED (
    SELECT d.id,d.attempts+1 FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
    WHERE NOT ${beforeRetryEnd('d','j')} AND ${queuedDelivery})
   UPDATE notification_delivery_attempts SET finished_at=${sqlNow},outcome_category='rejected',code=?
    WHERE (delivery_id,number) IN (SELECT * FROM overdue)`).bind(batch),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected' WHERE namespace='uptime-notifications'
   AND state='queued' AND id IN (SELECT delivery_id FROM notification_delivery_attempts WHERE code=?)`).bind(batch),
  env.DB.prepare("UPDATE notification_delivery_attempts SET code='retry_window_exhausted' WHERE code=?").bind(batch),
 ])
}

// Filter before taking a page, including the .77 interruption between
// reservation and registration. Quiet returns have their own page. A private
// marker on the queued job ties both writes to the same set inside the batch.
export async function recoverExpiredDeliveries(env:Bindings,now:number){
 const batch=crypto.randomUUID()
 const selected=`SELECT id FROM notification_jobs WHERE state='queued' AND claim=?`
 const result=await env.DB.batch<{id:string}>([
  env.DB.prepare(`UPDATE notification_jobs SET claim=? WHERE id IN (
    SELECT d.id FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
    LEFT JOIN notification_claim_custody c ON c.claim=d.claim
    WHERE d.claim_until<=? AND ${expiringReservation} AND NOT (${quietReservation})
    ORDER BY d.claim_until,d.id LIMIT 20)`).bind(batch,now),
  env.DB.prepare(`UPDATE integration_attempts SET finished_at=?,outcome=?
   WHERE namespace='uptime-notifications' AND (delivery_id,id) IN (
    SELECT id,claim FROM integration_deliveries WHERE namespace='uptime-notifications' AND id IN (${selected}))`)
   .bind(now,JSON.stringify({kind:'uncertain',code:'claim_expired'}),batch),
  env.DB.prepare(`UPDATE integration_deliveries SET state='uncertain',claim=NULL,claim_until=NULL
   WHERE namespace='uptime-notifications' AND id IN (${selected}) RETURNING id`).bind(batch),
  noteUntaken(env,`j.id IN (${selected})`,batch),
  env.DB.prepare("UPDATE notification_jobs SET claim=NULL WHERE state='queued' AND claim=?").bind(batch),
 ])
 return result[2].results.map(row=>row.id)
}
