import type {Bindings} from './control.server.ts'
import {freshJob,queuedDelivery,unusedSchedule} from './notification-history.server.ts'

// All predicates use the caller's notification_jobs alias j. A linked opening
// can still be accepted. Its absence says nothing about past handovers.
const recovery=`json_extract(j.event,'$.kind') IN ('recovery','dependency_recovery','slow_recovery')`
export const missingOpening=`${recovery}
 AND NOT EXISTS(SELECT 1 FROM alert_recovery_matches m WHERE m.recovery_job_id=j.id)`

// A released reservation is history. An open or granted one blocks settlement.
export const unhandedRecovery=`${recovery} AND ((${freshJob}) OR EXISTS(
 SELECT 1 FROM integration_deliveries d WHERE d.id=j.id AND d.attempts=0 AND ${queuedDelivery}))`

// Hold exactly this batch's proved rows until their dependent writes finish.
// The claim is acquired from NULL and cleared in the same atomic D1 batch.
export function settleMissingOpenings(env:Bindings,now:number){
 const claim=crypto.randomUUID()
 const selected=`SELECT id FROM notification_jobs WHERE state='queued' AND claim=?`
 return [
  env.DB.prepare(`UPDATE notification_jobs AS j SET claim=? WHERE ${missingOpening} AND ${unhandedRecovery}`).bind(claim),
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category='rejected',code='recovery_opening_missing'
   WHERE number=1 AND ${unusedSchedule} AND delivery_id IN (${selected})`).bind(now,claim),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=?
   WHERE namespace='uptime-notifications' AND state='queued' AND attempts=0 AND id IN (${selected})`).bind(now,claim),
  env.DB.prepare(`UPDATE notification_jobs SET state='rejected',code='recovery_opening_missing',finished_at=?,claim=NULL
   WHERE state='queued' AND claim=?`).bind(now,claim),
 ]
}
