import {IndependentSteps} from './independent-steps.ts'
import {expireMailClaims,finishMail,mailDue,queuedMail,returnMail,selectedDelay,unsubmittedMail} from './notification-mail-history.server.ts'
export {expireMailClaims}
import {incidentKind,incidentProof,sqlNow} from './incident-admission.server.ts'
import {sendReady} from './incident-contacts.server.ts'
import {notificationAdmission} from '../agent-door/work.server.ts'
import {authorizedDatabase} from './access-database.server.ts'
import {advanceRecurringReports} from './reports/recurring.server.ts'
import {contactReady,advanceContactSchedules,refreshContactQuiet} from './contact-scheduler.server.ts'
import {advanceFallbackChains,attemptPhase} from './notification-fallback.server.ts'
import {auditStatement,automated} from './audit.server.ts'
import {readCredential,retireObsoleteCredentials,notificationKeyPresent} from './notification-credentials.server.ts'
import {MailValidationError} from '../base/modules/mail/index.mjs'
import {mailSender,mailConfigured} from './mail.server.ts'
import {notificationMail,markSubmitted,retireDrillTokens} from './alert-drills.server.ts'
import {storageOperation,classifyStorage} from './storage-error.ts'
import type {Bindings} from './control.server.ts'
import type {SubrequestBudget} from './worker-budget.ts'
import {settleUnmatchedRecoveries} from './alert-route-delivery.server.ts'
// Every storage step is named (see storage-error.ts). A D1 fault is never turned into a rejection or an uncertain send: the claim
// goes back to queued when nothing was sent yet, and the typed fault surfaces to the caller, so the next poll retries naturally.
// A claim is `mail_claimed` until the one write that hands the job to the sender marks it `mail_sending`. A claim that expires
// before that write (its release failed too) goes back to the queue and is sent once; one that expires after it may have been
// sent, so it ends uncertain and is never sent again.
// DELIVERY-002 audits every email attempt like a webhook attempt: one durable record per hand-over to the provider,
// with no address, body or provider credential. Email is never resent automatically (DELIVERY-001).
const mailAttemptStart=(env:Bindings,id:string,claim:string,scheduledAt:number|null,now:number)=>env.DB.prepare(`
 WITH handover AS MATERIALIZED (SELECT j.*,CASE WHEN ${incidentKind()} THEN ${sqlNow} ELSE ? END started
  FROM notification_jobs j WHERE changes()=1 AND j.id=? AND j.claim=? AND j.code='mail_sending')
 INSERT INTO notification_delivery_attempts(delivery_id,destination_id,number,phase,scheduled_at,started_at,key_reference)
 SELECT j.id,j.destination_id,j.attempts,${attemptPhase()},COALESCE(?,MIN(j.created_at,j.started)),j.started,j.event_id FROM handover j`)
 .bind(now,id,claim,scheduledAt);
// Base defers provider fetch and can finish its timeout race while the
// callback is still awaiting D1. Never let that callback return to a new
// reservation, or convert a policy denial to a provider result.
function mailCustody(env:Bindings,row:any,claim:string,lease:number){
 let closed=false,entered=false,requested=false,failed:unknown,until=0,denied=false
 const release=()=>storageOperation('notifications.mail.releaseClaim',()=>env.DB.prepare(`${returnMail}
  AND j.id=? AND j.claim=? AND j.claim_until=? AND j.attempts=?`)
  .bind(denied?'agent_policy_pending':row.code,row.id,claim,lease,row.attempts+1).run())
 async function authorize(){
  await storageOperation('notifications.mail.quietPolicy',()=>refreshContactQuiet(env,row.id))
  const admission=await notificationAdmission(env,row.id)
  if(!admission.allowed){denied=true;return false}
  const db=admission.access?authorizedDatabase(env,admission.access):env.DB
  const proof=await incidentProof(env,row.id)
  until=Math.min(proof.until,lease)
  if(closed)return false
  const now=Date.now()
  const handed=await storageOperation('notifications.mail.markSubmitted',()=>db.batch([
   db.prepare(`UPDATE notification_jobs AS j SET code='mail_sending' WHERE j.id=? AND ${unsubmittedMail}
    AND j.claim=? AND j.claim_until=? AND j.attempts=? AND j.claim_until>MAX(?,${sqlNow})
    AND ${selectedDelay} AND ${contactReady()} AND ${sendReady()}`).bind(row.id,claim,lease,row.attempts+1,now,row.due,proof.json),
   mailAttemptStart(env,row.id,claim,row.due,now),markSubmitted(env,row.id,now,claim),
  ]))
  return Boolean(handed[0].meta.changes)
 }
 return {
  authorize,release,
  async provider(url:RequestInfo|URL,init:RequestInit){
   if(closed||requested)throw Error('Mail request unavailable')
   requested=true
   try{
    if(!await authorize()||closed||init.signal?.aborted||Date.now()>=until)throw Error('Mail claim cannot start')
    entered=true
    return fetch(url,init)
   }catch(error){failed=error;throw error}
  },
  async close(){
   closed=true
   if(!requested||entered)return true
   await release()
   if(classifyStorage(failed))throw failed
   return false
  },
 }
}
// The selected deadline, kept or derived, is due on both clocks for incidents.
const mailReady=`(${mailDue} IS NULL OR (${mailDue}<=? AND (NOT (${incidentKind()}) OR ${mailDue}<=${sqlNow})))`
export async function dispatchNotificationMail(env:Bindings,budget?:SubrequestBudget){
 const now=Date.now(),op=storageOperation;
 // A report, schedule or fallback that cannot advance never holds back the mail that is ready, nor does one message another.
 const steps=new IndependentSteps();
 await steps.run('mail.reports',()=>advanceRecurringReports(env));await steps.run('mail.contact_schedules',()=>advanceContactSchedules(env));await steps.run('mail.fallbacks',()=>op('notifications.mail.fallbacks',()=>advanceFallbackChains(env)));await refreshContactQuiet(env);
 await op('notifications.mail.expireClaims',()=>env.DB.batch(expireMailClaims(env,now)));
 await op('notifications.mail.recoveryMatches',()=>settleUnmatchedRecoveries(env));
 const proof=await incidentProof(env);
 const rows=await op('notifications.mail.selectQueued',()=>env.DB.prepare(`SELECT j.*,c.id AS credential_record_id,c.destination_id AS credential_destination_id,c.created_at AS credential_created_at,c.endpoint,c.signing_secret,c.ciphertext,c.retired_at,c.unavailable_at,${mailDue} AS due FROM notification_jobs j JOIN notification_credentials c ON c.id=j.credential_id WHERE ${queuedMail} AND ${sendReady()} AND ${contactReady()} AND ${mailReady} ORDER BY j.created_at,j.id LIMIT 10`).bind(proof.json,proof.now).all<any>());
 // False once the run can afford no more requests.
 const deliver=async(row:any):Promise<boolean|void>=>{
  let credential;
  try{credential=await readCredential(env,{...row,id:row.credential_record_id,destination_id:row.credential_destination_id,created_at:row.credential_created_at})}
  catch(error){if(classifyStorage(error))throw error;if(!notificationKeyPresent(env))return;await op('notifications.mail.rejectCredential',()=>env.DB.prepare("UPDATE notification_jobs SET state='rejected',code='credential_unavailable',finished_at=? WHERE id=? AND state='queued'").bind(Date.now(),row.id).run());return}
  // A provider request the run cannot afford waits, still queued, for the next run.
  const slot=budget?.reserve(1);if(budget&&!slot)return false;
  const current=await incidentProof(env,row.id);
  const claim=crypto.randomUUID(),lease=Date.now()+60000;
  const changes=await op('notifications.mail.claim',()=>env.DB.batch([
   env.DB.prepare(`UPDATE notification_jobs AS j SET state='sending',code='mail_claimed',attempts=attempts+1,claim=?,claim_until=?
    WHERE id=? AND attempts=? AND ${queuedMail} AND ${sendReady()} AND ${contactReady()}
     AND claim_until IS ? AND ${mailReady}
     AND EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=j.destination_id AND d.credential_id=j.credential_id
      AND d.deleted_at IS NULL AND (d.enabled=1 OR json_extract(j.event,'$.kind')='test'))`)
    .bind(claim,lease,row.id,row.attempts,current.json,row.claim_until,current.now),
   auditStatement(env,automated,'notification_send','notification',crypto.randomUUID(),'changes()=1 AND ?=1',[Number(mailConfigured(env))])
  ]))
  // Another dispatcher (the cron or a second poll) claimed this job first: nothing for this one to do.
  if(!changes[0].meta.changes){slot?.release();return}
  const custody=mailCustody(env,row,claim,lease)
  const deferred=['trigger','recovery','reminder'].includes(JSON.parse(row.event).kind)&&env.MAIL_PROVIDER!=='development'
  let retryAt:number|undefined,state='rejected',code=env.MAIL_PROVIDER==='none'?'mail_unavailable':'mail_not_configured',sender:ReturnType<typeof mailSender>|null=null,content:any;
  if(env.MAIL_FROM){
   try{
    sender=mailSender(env,deferred?{fetch:custody.provider}:{});
    if(sender){
     content=await op('notifications.mail.prepare',()=>notificationMail(env,row));
     if(!deferred&&!await custody.authorize()){await custody.release();slot?.release();return}
    }
   }catch(error){
    if(classifyStorage(error)){await custody.release().catch(()=>{});throw error}
    state=error instanceof MailValidationError?'rejected':'uncertain';code=error instanceof MailValidationError?'mail_input_invalid':'mail_result_unknown';sender=null
   }
   if(sender){
    try{const result=await sender.send({deliveryId:row.id,from:env.MAIL_FROM,to:[credential.endpoint],...content});state=['accepted','development'].includes(result.status)?'accepted':result.status==='uncertain'?'uncertain':'rejected';code=result.status==='development'?'mail_development':result.code??`mail_${result.status}`;
     // A 429 confirms the relay did not accept the message. Keep it queued until Retry-After;
     // claim_until is the queued job's not-before time and becomes a lease when claimed.
     if(result.status==='rate_limited'&&result.retryAt!==undefined){state='queued';retryAt=result.retryAt}
    }
    catch(error){state=error instanceof MailValidationError?'rejected':'uncertain';code=error instanceof MailValidationError?'mail_input_invalid':'mail_result_unknown'}
   }
  }
  if(!await custody.close()){slot?.release();return}
  const finishedAt=Date.now();
  await op('notifications.mail.finish',()=>finishMail(env,row.id,claim,lease,row.attempts+1,state,code,retryAt,finishedAt))
 }
 for(const row of rows.results)if(await steps.run('mail.send',()=>deliver(row))===false)break;
 await steps.run('mail.retire_credentials',()=>op('notifications.mail.retireCredentials',()=>retireObsoleteCredentials(env)));await steps.run('mail.retire_drill_links',()=>op('notifications.mail.retireDrillTokens',()=>retireDrillTokens(env)));
 steps.report();
}
