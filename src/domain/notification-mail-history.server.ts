import type {Bindings} from './control.server.ts'
import {missingOpening} from './recovery-settlement.server.ts'
import {noDeliveryHistory,openOutcome,scheduleIdentity,unprepared} from './notification-history.server.ts'
import {sqlNow} from './incident-admission.server.ts'
import {noteUntaken} from './untaken-alarms.server.ts'

// Mail has no Base reservation. Only a completed rate limit with a stored
// delay explains a previous attempt on an otherwise sendable mail job.
const mailHistory=`j.kind='email' AND j.finished_at IS NULL AND ${unprepared} AND ${noDeliveryHistory}`
// A lease replaces the queued deadline. The preceding 429 remains the
// durable source of that deadline across a handover or an interrupted claim.
const deadline=`prior.finished_at+ROUND(prior.retry_after_seconds*1000)`
const afterDelay=(number:string,time:string)=>`EXISTS(SELECT 1 FROM notification_delivery_attempts prior
 WHERE prior.delivery_id=j.id AND prior.number=${number}
  AND (${time}=${deadline} OR (prior.retry_after_seconds=0 AND ${time} BETWEEN prior.started_at AND prior.finished_at)))`
// .77 and .79 returned an interrupted claim with a NULL not-before. Their next
// handover then started at or after that deadline but recorded job creation.
const legacyStart=(number:string)=>`EXISTS(SELECT 1 FROM notification_delivery_attempts prior
 WHERE prior.delivery_id=j.id AND prior.number=${number} AND s.started_at>=${deadline})`
const timing=`s.started_at>=s.scheduled_at AND CASE WHEN s.number=1 THEN s.scheduled_at=MIN(j.created_at,s.started_at)
 ELSE ${afterDelay('s.number-1','s.scheduled_at')} OR (s.scheduled_at=MIN(j.created_at,s.started_at) AND ${legacyStart('s.number-1')}) END`
const retries=(count:string)=>`(SELECT count(*) FROM notification_delivery_attempts s WHERE ${scheduleIdentity}
 AND s.number<=${count} AND ${timing} AND s.finished_at>=s.started_at AND s.status IS NULL
 AND s.outcome_category='retryable' AND s.code IN ('provider_rate_limited','mail_rate_limited')
 AND s.retry_after_seconds>=0)=${count}`
const noLaterSchedule=`NOT EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE s.delivery_id=j.id AND s.number>j.attempts)`
// A NULL not-before after a 429 is that legacy return. The stored deadline
// still applies, so a future one keeps holding the job.
export const queuedMail=`${mailHistory} AND j.state='queued' AND j.claim IS NULL AND ${retries('j.attempts')} AND ${noLaterSchedule}
 AND CASE WHEN j.attempts=0 THEN j.claim_until IS NULL ELSE j.claim_until IS NULL OR ${afterDelay('j.attempts','j.claim_until')} END`
export const mailDue=`COALESCE(j.claim_until,(SELECT ${deadline} FROM notification_delivery_attempts prior
 WHERE prior.delivery_id=j.id AND prior.number=j.attempts))`
const reservedMail=`${mailHistory} AND j.state='sending' AND j.claim IS NOT NULL AND j.claim_until IS NOT NULL
 AND j.attempts>0 AND ${retries('j.attempts-1')} AND ${noLaterSchedule}`
export const unsubmittedMail=`${reservedMail} AND j.code='mail_claimed'
 AND NOT EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE s.delivery_id=j.id AND s.number=j.attempts)`

// Recheck the selected deadline after preparation, while the job itself
// carries the lease. A different 429 cannot authorize this handover.
export const selectedDelay=`EXISTS(SELECT 1 FROM (SELECT ? AS due)
 WHERE CASE WHEN j.attempts=1 THEN due IS NULL ELSE ${afterDelay('j.attempts-1','due')} END)`

// Classify the original row, including its finish and claim, before refund.
// A disabled destination retains priority over the missing opening.
const disabled=`EXISTS(SELECT 1 FROM notification_destinations d
 WHERE d.id=j.destination_id AND d.enabled=0 AND json_extract(j.event,'$.kind')<>'test')`
const orphan=`(j.attempts=1 AND ${missingOpening})`
export const returnMail=`UPDATE notification_jobs AS j SET
 state=CASE WHEN ${disabled} OR ${orphan} THEN 'rejected' ELSE 'queued' END,
 code=CASE WHEN ${disabled} THEN 'destination_disabled' WHEN ${orphan} THEN 'recovery_opening_missing' ELSE ? END,
 finished_at=CASE WHEN ${disabled} OR ${orphan} THEN ${sqlNow} END,
 claim=NULL,claim_until=(SELECT ${deadline} FROM notification_delivery_attempts prior
  WHERE prior.delivery_id=j.id AND prior.number=j.attempts-1),attempts=attempts-1 WHERE ${unsubmittedMail}`

const submitted=`${reservedMail} AND j.code='mail_sending' AND ${scheduleIdentity}
 AND s.number=j.attempts AND ${timing} AND ${openOutcome}`
export function expireMailClaims(env:Bindings,now:number){
 // A private marker joins only this batch's handed attempts to their jobs.
 const batch=crypto.randomUUID()
 return [
  env.DB.prepare(`${returnMail} AND j.claim_until<=?`).bind('waiting_for_runner',now),
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category='uncertain',code=?
   WHERE EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=s.delivery_id AND j.claim_until<=? AND ${submitted})`).bind(now,batch,now),
  env.DB.prepare(`UPDATE notification_jobs SET state='uncertain',code='claim_expired',claim=NULL,claim_until=NULL,finished_at=?
   WHERE (id,attempts) IN(SELECT delivery_id,number FROM notification_delivery_attempts WHERE code=?)`).bind(now,batch),
  noteUntaken(env,'j.id IN(SELECT delivery_id FROM notification_delivery_attempts WHERE code=?)',batch),
  env.DB.prepare("UPDATE notification_delivery_attempts SET code='claim_expired' WHERE code=?").bind(batch),
 ]
}

export async function finishMail(env:Bindings,id:string,claim:string,lease:number,attempt:number,state:string,code:string,retryAt:number|undefined,now:number){
 // An incident's handover starts on the database clock and this finish comes from the Worker clock. When the Worker lags by more than
 // the send took, shift the finish and the retry deadline by the start's lead so the attempt keeps one clock and never ends before it
 // began. A rejected mail finished before its handover has no schedule and keeps the Worker reading.
 const started=await env.DB.prepare('SELECT started_at FROM notification_delivery_attempts WHERE delivery_id=? AND number=?').bind(id,attempt).first<{started_at:number|null}>()
 const lead=Math.max(0,(started?.started_at??0)-now);now+=lead;if(retryAt!==undefined)retryAt+=lead
 // Validation or unavailable mail may finish before the handover. A submitted
 // result requires a successful write to its own still-open schedule.
 return env.DB.batch([
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category=?,code=?,retry_after_seconds=?
   WHERE s.delivery_id=? AND s.number=? AND EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=s.delivery_id
    AND j.claim=? AND j.claim_until=? AND j.claim_until>? AND ${submitted})`)
   .bind(now,state==='queued'?'retryable':state,code,retryAt===undefined?null:Math.max(0,(retryAt-now)/1000),id,attempt,claim,lease,now),
  env.DB.prepare(`UPDATE notification_jobs AS j SET state=?,code=?,claim=NULL,claim_until=?,finished_at=?
   WHERE j.id=? AND j.attempts=? AND j.claim=? AND j.claim_until=? AND j.claim_until>?
    AND (changes()=1 OR (${unsubmittedMail}))`)
   .bind(state,code,retryAt??null,retryAt===undefined?now:null,id,attempt,claim,lease,now),
  ...(state==='accepted'?[]:[noteUntaken(env,'j.id=? AND j.claim IS NULL',id)]),
 ])
}
