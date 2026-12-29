import type {Bindings} from './control.server.ts'
import {missingOpening} from './recovery-settlement.server.ts'
import {lastMailOfferCode,mailHandedOver,noDeliveryHistory,openOutcome,scheduleIdentity,stopOnReturn,testWhileDisabled,testWhileDisabledCode,unprepared} from './notification-history.server.ts'
import {sqlNow} from './incident-admission.server.ts'
import {noteUntaken} from './untaken-alarms.server.ts'
import {nextOffer} from './mail-offers.ts'

// Mail has no Base reservation. Only a completed try with a stored delay
// (mail-offers.ts) explains a previous attempt on an otherwise sendable mail job.
const mailHistory=`j.kind='email' AND j.finished_at IS NULL AND ${unprepared} AND ${noDeliveryHistory}`
// A lease replaces the queued deadline. The preceding try remains the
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
 AND s.number<=${count} AND ${timing} AND s.finished_at>=s.started_at
 AND s.outcome_category IN ('retryable','uncertain') AND s.retry_after_seconds>=0)=${count}`
const noLaterSchedule=`NOT EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE s.delivery_id=j.id AND s.number>j.attempts)`
// A NULL not-before after a try is that legacy return. The stored deadline
// still applies, so a future one keeps holding the job.
export const queuedMail=`${mailHistory} AND j.state='queued' AND j.claim IS NULL AND ${retries('j.attempts')} AND ${noLaterSchedule}
 AND CASE WHEN j.attempts=0 THEN j.claim_until IS NULL ELSE j.claim_until IS NULL OR ${afterDelay('j.attempts','j.claim_until')} END`
export const mailDue=`COALESCE(j.claim_until,(SELECT ${deadline} FROM notification_delivery_attempts prior
 WHERE prior.delivery_id=j.id AND prior.number=j.attempts))`
const reservedMail=`${mailHistory} AND j.state='sending' AND j.claim IS NOT NULL AND j.claim_until IS NOT NULL
 AND j.attempts>0 AND ${retries('j.attempts-1')} AND ${noLaterSchedule}`
export const unsubmittedMail=`${reservedMail} AND (j.code='mail_claimed' OR ${testWhileDisabled} OR ${stopOnReturn})
 AND NOT EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE s.delivery_id=j.id AND s.number=j.attempts)`

// Recheck the selected deadline after preparation, while the job itself
// carries the lease. The deadline of another try cannot authorize this handover.
export const selectedDelay=`EXISTS(SELECT 1 FROM (SELECT ? AS due)
 WHERE CASE WHEN j.attempts=1 THEN due IS NULL ELSE ${afterDelay('j.attempts-1','due')} END)`

// Classify the original row, including its finish and claim, before refund.
// A disabled destination retains priority over the missing opening.
const disabled=`(${stopOnReturn} OR EXISTS(SELECT 1 FROM notification_destinations d
 WHERE d.id=j.destination_id AND d.enabled=0 AND NOT ${testWhileDisabled}))`
const orphan=`(j.attempts=1 AND ${missingOpening})`
export const returnMail=`UPDATE notification_jobs AS j SET
 state=CASE WHEN ${disabled} OR ${orphan} THEN 'rejected' ELSE 'queued' END,
 code=CASE WHEN ${disabled} THEN 'destination_disabled' WHEN ${orphan} THEN 'recovery_opening_missing' WHEN ${testWhileDisabled} THEN j.code ELSE ? END,
 finished_at=CASE WHEN ${disabled} OR ${orphan} THEN ${sqlNow} END,
 claim=NULL,claim_until=(SELECT ${deadline} FROM notification_delivery_attempts prior
  WHERE prior.delivery_id=j.id AND prior.number=j.attempts-1),attempts=attempts-1 WHERE ${unsubmittedMail}`

export const submittedMail=`${reservedMail} AND ${mailHandedOver} AND ${scheduleIdentity}
 AND s.number=j.attempts AND ${timing} AND ${openOutcome}`
/** What a mail's provider made of one try. `refused`: it said that it does not take the mail now. */
export type MailResult={state:'accepted'|'rejected'|'uncertain';code:string;status?:number;refused?:boolean;retryAt?:number}
export type HeldMail={id:string;kind:string;claim:string;claim_until:number;attempts:number;whileDisabled?:boolean}
/** Gives back the claims that ended before their hand-over. What was handed over without an answer ends like any try whose result is unknown. */
export async function expireMailClaims(env:Bindings,now:number){
 const [,lost]=await env.DB.batch<HeldMail>([
  env.DB.prepare(`${returnMail} AND j.claim_until<=?`).bind('waiting_for_runner',now),
  env.DB.prepare(`SELECT j.id,json_extract(j.event,'$.kind') AS kind,j.claim,j.claim_until,j.attempts FROM notification_jobs j
   JOIN notification_delivery_attempts s ON s.delivery_id=j.id AND s.number=j.attempts WHERE j.claim_until<=? AND ${submittedMail}`).bind(now),
 ])
 for(const mail of lost.results)await finishMail(env,mail,{state:'uncertain',code:'claim_expired'},now,true)
}

export async function finishMail(env:Bindings,mail:HeldMail,result:MailResult,now:number,expired=false){
 const {id,claim,claim_until:lease,attempts:attempt}=mail,held=expired?'<=':'>'
 // An incident's handover starts on the database clock and this finish comes from the Worker clock. When the Worker lags by more than
 // the send took, shift the finish and the retry deadline by the start's lead so the attempt keeps one clock and never ends before it
 // began. A rejected mail finished before its handover has no schedule and keeps the Worker reading.
 const tries=await env.DB.prepare(`SELECT (SELECT started_at FROM notification_delivery_attempts WHERE delivery_id=?1 AND number=?2) started_at,
  MIN(started_at) first_at,count(CASE WHEN outcome_category='uncertain' THEN 1 END) unknown,
  (SELECT repeat_ms FROM alert_contact_schedules WHERE trigger_job_id=?1) repeat_ms,(SELECT max_repeats FROM alert_contact_schedules WHERE trigger_job_id=?1) max_repeats
  FROM notification_delivery_attempts WHERE delivery_id=?1`)
  .bind(id,attempt).first<{started_at:number|null;first_at:number|null;unknown:number;repeat_ms:number|null;max_repeats:number|null}>()
 const lead=Math.max(0,(tries?.started_at??0)-now);now+=lead
 const {code,refused=false}=result
 // Another mail under this delivery id is already with the provider: the earlier try that had no clear answer.
 const state=code==='idempotency_conflict'&&tries?.unknown?'uncertain':result.state
 const next=!tries?.started_at||result.state==='accepted'||result.state==='rejected'&&!refused?undefined:
  nextOffer({kind:mail.kind,provider:env.MAIL_PROVIDER,refused,notBefore:result.retryAt===undefined?undefined:result.retryAt+lead,firstAt:tries.first_at??now,now,unknown:tries.unknown+1,repeatMs:tries.repeat_ms??0,maxRepeats:tries.max_repeats})
 // Only a proven refusal with a retry deadline can return a test to the
 // queue. Keep its original scope and the provider's actual attempt result.
 const direct=next!==undefined&&mail.kind==='test'&&mail.whileDisabled
 const stopped=`(j.code='${lastMailOfferCode}'${direct?'':` OR ${disabled}`})`
 // Validation or unavailable mail may finish before the handover. A submitted
 // result requires a successful write to its own still-open schedule.
 await env.DB.batch([
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category=?,code=?,status=?,retry_after_seconds=?
   WHERE s.delivery_id=? AND s.number=? AND EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=s.delivery_id
    AND j.claim=? AND j.claim_until=? AND j.claim_until${held}? AND ${submittedMail})`)
   .bind(now,next!==undefined&&refused?'retryable':state,code,result.status??null,next===undefined?null:Math.max(0,(next-now)/1000),id,attempt,claim,lease,now),
  // A destination switched off while the mail was on its way gets no further try.
  env.DB.prepare(`WITH ending AS (SELECT ?1 AS state,?2 AS code,?3 AS next)
   UPDATE notification_jobs AS j SET claim=NULL,
    state=CASE WHEN ending.state='queued' AND ${stopped} THEN 'rejected' ELSE ending.state END,
    code=CASE WHEN ending.state='queued' AND ${stopped} THEN 'destination_disabled' ELSE ending.code END,
    claim_until=CASE WHEN ${stopped} THEN NULL ELSE ending.next END,
    finished_at=CASE WHEN ending.state<>'queued' OR ${stopped} THEN ?4 END
   FROM ending WHERE j.id=?5 AND j.attempts=?6 AND j.claim=?7 AND j.claim_until=?8 AND j.claim_until${held}?4
    AND (changes()=1 OR (${unsubmittedMail}))`)
   .bind(next===undefined?state:'queued',direct?testWhileDisabledCode:code,next??null,now,id,attempt,claim,lease),
  ...(state==='accepted'?[]:[noteUntaken(env,'j.id=? AND j.claim IS NULL',id)]),
 ])
 return {again:next!==undefined}
}
