import {lampIntakeDestination} from './lamp-destination.server.ts'
import {lampReceipt} from './lamp-receipt.ts'
import {takesOutagesOnly} from './slow-recipients.server.ts'
import {IndependentSteps} from './independent-steps.ts'
import {incidentKind,incidentProof,sqlNow} from './incident-admission.server.ts'
import {beforeRetryEnd,sendReady,standingOffer} from './incident-contacts.server.ts'
import {noteUntaken} from './untaken-alarms.server.ts'
import {startClaim} from './notification-grant.server.ts'
import {currentReservation,freshJob,queuedDelivery,testReady} from './notification-history.server.ts'
import {settleDisabledTests} from './notification-cancellation.server.ts'
import {exhaustRetries,recoverExpiredDeliveries} from './notification-expiry.server.ts'
import {notificationWorkDue} from './due-notifications.server.ts'
import {deduplicatedNotification,lookupUnavailable,notificationRetryTime,STANDARD_RETRY,storedRetry} from './notification-retry.ts'
import {contactReady} from './contact-scheduler.server.ts'
import {attemptPhase} from './notification-fallback.server.ts'
import {ensureNotificationCustody,readCredential,retireObsoleteCredentials,notificationDestinationHash,notificationKeyPresent} from './notification-credentials.server.ts'
import {claimNotification,releaseUnstartedClaim,releaseQuietClaims,releaseHeldClaims,claimHeldBy} from './notification-claims.server.ts'
import {D1SqlDatabase} from '../base/modules/integrations/core/database.ts'
import {pickEnvelope,IntegrationsRepository} from '../base/modules/integrations/core/repository.ts'
import type {Delivery} from '../base/modules/integrations/core/types.ts'
import {DeliveryService} from '../base/modules/integrations/core/delivery.ts'
import {SLACK_WEBHOOK_PROTOCOL} from '../base/modules/integrations/slack/protocol.ts'
import {notificationProtocols} from './notification-protocols.ts'
import {slackContent} from './notification-content.ts'
import {NOTIFICATION_NAMESPACE} from './notifications.server.ts'
import {dispatchNotificationMail,expireMailClaims} from './notification-mail.server.ts'
import {recordContact} from './runner-contact.server.ts'
import {withDrillBody,retireDrillTokens} from './alert-drills.server.ts'
import {storageOperation,classifyStorage} from './storage-error.ts'
import type {Bindings} from './control.server.ts'
import type {SubrequestBudget} from './worker-budget.ts'
import {settleUnmatchedRecoveries} from './alert-route-delivery.server.ts'
import {notificationEnvelopeBody,checkedNotificationEndpoint,webhookConfigText,notificationResponseExcerpt} from './notification-webhook.ts'
export function notificationRepository(env:Bindings){return new NotificationRepository(env)}

export class NotificationRepository extends IntegrationsRepository {
 protected env:Bindings;
 private templates=new Map<string,string|null>();
 private excerpts=new Map<string,string>();
 private random:()=>number;
 private retryEligible=new Set<string>();
 setRetryEligibility(id:string,eligible:boolean){if(eligible)this.retryEligible.add(id)}
 constructor(env:Bindings,random:()=>number=Math.random){super(new D1SqlDatabase(env.DB),NOTIFICATION_NAMESPACE);this.env=env;this.random=random}
 setTemplateSnapshot(id:string,value:string|null){this.templates.set(id,value)}
 responseExcerpt(id:string,value:string){this.excerpts.set(id,value)}
 async insert(delivery:Delivery){
  const template=this.templates.get(delivery.id)??null;
  // The template update owns preparation. A stale poll that lost the
  // insert cannot replace the winner's policy or fill gaps in its history.
  await this.env.DB.batch([
   this.env.DB.prepare(`UPDATE notification_jobs AS j SET webhook_template=? WHERE j.id=? AND j.credential_id=? AND ${freshJob}
    AND EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=j.destination_id AND d.credential_id=j.credential_id AND d.deleted_at IS NULL)`)
    .bind(template,delivery.id,delivery.destinationId),
   this.env.DB.prepare(`INSERT INTO integration_deliveries(namespace,id,fingerprint,destination_hash,envelope,state,created_at,next_at,max_attempts,retry_delays)
    SELECT ?,?,?,?,?,'queued',?,?,?,? WHERE changes()=1`)
    .bind(NOTIFICATION_NAMESPACE,delivery.id,delivery.fingerprint,delivery.destinationHash,JSON.stringify(pickEnvelope(delivery)),delivery.createdAt,delivery.nextAt,delivery.maxAttempts,JSON.stringify(delivery.retryDelaysMs)),
   this.env.DB.prepare(`INSERT INTO notification_delivery_attempts(delivery_id,destination_id,number,phase,scheduled_at,key_reference)
    SELECT id,destination_id,1,${attemptPhase('notification_jobs')},?,event_id FROM notification_jobs WHERE id=? AND changes()=1`).bind(delivery.nextAt,delivery.id),
   this.env.DB.prepare(`INSERT INTO notification_retry_policy(delivery_id,window_ms)
    SELECT ?,window_ms FROM notification_retry_settings WHERE singleton=1 AND ?=1 AND changes()=1`).bind(delivery.id,Number(this.retryEligible.has(delivery.id))),
  ]);
  const current=await this.get(delivery.id);if(!current||current.fingerprint!==delivery.fingerprint)throw Error('Notification erased or changed');return current;
 }
 async finish(id:string,claim:string,outcome:any,now:number,nextAt:number|null,runner:string|null=null,legacy=false){
  // Only this installation can attest the configured Lamp origin. A runner
  // reports the generic HTTP result, never the trusted classification.
  if(outcome.code==='lamp_intake_accepted')throw Error('Invalid notification outcome');
  const excerpt=outcome.responseExcerpt??this.excerpts.get(id);this.excerpts.delete(id);
  if(excerpt!==undefined){
   const row=await this.env.DB.prepare(`SELECT c.*,d.envelope FROM notification_jobs j JOIN notification_credentials c ON c.id=j.credential_id JOIN integration_deliveries d ON d.id=j.id AND d.namespace='uptime-notifications' WHERE j.id=?`).bind(id).first<any>();
   if(!row)throw Error('Notification erased or changed');const credential=await readCredential(this.env,row);
   const raw=String(excerpt).replace(/&(?:amp|lt|gt|quot|#39);/g,entity=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}[entity]!));
   // Use the immutable stored envelope, never a runner-supplied body or the
   // destination's possibly edited current template. This also fences older
   // runners that submit unsanitized excerpts through the finish RPC.
   const envelope=JSON.parse(row.envelope);
   // Drill links are augmented at send time and may already be retired or
   // confirmed. Their complete sent body cannot always be reconstructed.
   outcome={...outcome,responseExcerpt:envelope.event!=='uptime.notification.drill'&&typeof envelope.body==='string'?notificationResponseExcerpt(raw,credential,{},credential.webhook?.config.mode==='oncall'?undefined:envelope.body):''};
   if(outcome.kind==='accepted'&&outcome.code==='webhook_accepted'&&outcome.status===202&&
    ['uptime.incident.firing','uptime.incident.recovered'].includes(envelope.event)&&
    !credential.webhook&&credential.signing_secret&&lampReceipt(outcome.responseExcerpt)&&
    lampIntakeDestination(this.env,{kind:'webhook',url:credential.endpoint}))outcome.code='lamp_intake_accepted';
  }
  // The grant start is stored on the database clock and this finish arrives on the Worker clock. A Worker that lags by more than the
  // send took would store a finish before its own start, which the history checks refuse for good. Keep one clock for the attempt: shift
  // the finish, and any deadline given with it, by exactly the lead the start has over this Worker's reading.
  const row=await this.env.DB.prepare(`SELECT d.*,p.window_ms,(SELECT ${standingOffer('d','j')} FROM notification_jobs j WHERE j.id=d.id) standing,(SELECT MAX(COALESCE(c.started_at,0),a.started_at) FROM integration_attempts a
    LEFT JOIN notification_claim_custody c ON c.claim=a.id AND c.delivery_id=a.delivery_id WHERE a.namespace=d.namespace AND a.id=? AND a.delivery_id=d.id) started_floor
   FROM integration_deliveries d JOIN notification_retry_policy p ON p.delivery_id=d.id WHERE d.namespace=? AND d.id=?`).bind(claim,NOTIFICATION_NAMESPACE,id).first<any>();
  const lead=Math.max(0,Number(row?.started_floor??0)-now);now+=lead;nextAt=nextAt===null?null:nextAt+lead;
  // The policy was snapshotted when the immutable delivery was first prepared.
  // Both runner and hosted sends use this authoritative Worker decision.
  if(row&&!(legacy&&outcome.code==='response_unknown')){
   const decision=notificationRetryTime(row,outcome,now,this.random);nextAt=decision.nextAt;
   if(decision.exhausted)outcome={...outcome,kind:'rejected',code:'retry_window_exhausted'};
   else if(nextAt!==null)outcome={...outcome,kind:'retryable'};
   else if(outcome.kind==='retryable'||outcome.kind==='uncertain')outcome={...outcome,kind:'rejected',code:'retry_attempts_exhausted'};
  }
  const preflight=Number(outcome.kind==='rejected'&&outcome.code==='preflight_failed'||outcome.kind===lookupUnavailable.kind&&outcome.code===lookupUnavailable.code);
  const state=outcome.kind==='retryable'?(nextAt===null?'rejected':'queued'):outcome.kind;
  // Only a standing offer is queued again with every stored attempt used. The attempt before the latest makes room for the next one.
  const full=`EXISTS(SELECT 1 FROM integration_deliveries WHERE namespace='uptime-notifications' AND id=?1 AND state='queued' AND attempts=max_attempts)`,last=`(SELECT max_attempts FROM integration_deliveries WHERE namespace='uptime-notifications' AND id=?1)`;
  const makeRoom=state==='queued'&&row&&row.attempts===row.max_attempts?[
   `DELETE FROM notification_claim_custody WHERE claim=(SELECT id FROM integration_attempts WHERE namespace='uptime-notifications' AND delivery_id=?1 AND number=${last}-1) AND ${full}`,
   `DELETE FROM notification_delivery_attempts WHERE delivery_id=?1 AND number=${last}-1 AND ${full}`,
   `DELETE FROM integration_attempts WHERE namespace='uptime-notifications' AND delivery_id=?1 AND number=${last}-1 AND ${full}`,
   `UPDATE integration_attempts SET number=number-1 WHERE namespace='uptime-notifications' AND delivery_id=?1 AND number=${last} AND ${full}`,
   `UPDATE notification_delivery_attempts SET number=number-1 WHERE delivery_id=?1 AND number=${last} AND ${full}`,
   `UPDATE integration_deliveries SET attempts=attempts-1 WHERE namespace='uptime-notifications' AND id=?1 AND ${full}`,
  ].map(sql=>this.env.DB.prepare(sql).bind(id)):[];
  const result=await this.env.DB.batch([
   this.env.DB.prepare(`UPDATE integration_attempts SET finished_at=?,outcome=?
    WHERE namespace=? AND id=? AND delivery_id=? AND finished_at IS NULL AND outcome IS NULL
     AND EXISTS(SELECT 1 FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
      JOIN notification_claim_custody c ON c.claim=d.claim
      WHERE d.id=? AND d.claim=? AND d.claim_until>MAX(?,${sqlNow}) AND c.runner_id IS ? AND ${currentReservation}
       AND (NOT (${incidentKind()}) OR ((c.reservation_hash LIKE 'incident:%')=?
        AND ((c.started_at IS NOT NULL AND ?=0) OR (c.started_at IS NULL AND ?=1)))))`)
    .bind(now,JSON.stringify(outcome),NOTIFICATION_NAMESPACE,claim,id,id,claim,now,runner,Number(!legacy),preflight,preflight),
   this.env.DB.prepare(`UPDATE integration_deliveries SET state=?,claim=NULL,claim_until=NULL,next_at=?
    WHERE changes()=1 AND namespace=? AND id=? AND state='sending' AND claim=?`).bind(state,nextAt??now,NOTIFICATION_NAMESPACE,id,claim),
   ...makeRoom,
   this.env.DB.prepare(`INSERT INTO notification_delivery_attempts(delivery_id,destination_id,number,phase,scheduled_at,key_reference)
    SELECT j.id,j.destination_id,d.attempts+1,${attemptPhase()},d.next_at,j.event_id FROM notification_jobs j JOIN integration_deliveries d ON d.id=j.id AND d.namespace=?
    WHERE changes()=1 AND j.id=? AND d.state='queued'`).bind(NOTIFICATION_NAMESPACE,id),
   ...(state==='accepted'?[]:[noteUntaken(this.env,'j.id=?',id)]),
  ]);
  return Boolean(result[1].meta.changes);
 }
 // A dispatcher must supply custody in the reservation transaction.
 async claim(_id:string,_now:number,_leaseMs:number):ReturnType<IntegrationsRepository['claim']>{throw Error('Notification reservation required')}
 async recoverExpired(now:number){await releaseQuietClaims(this.env,now);const recovered=await recoverExpiredDeliveries(this.env,now);await expireMailClaims(this.env,now);await retireObsoleteCredentials(this.env);return recovered}
}
/** Sends queued email, then prepares queued webhook and Slack jobs for whichever dispatcher claims them first: the
 * hosted Worker's cron or a private runner's poll. Both use one Base delivery row, so a job is sent at most once. */
export async function pollNotificationJobs(env:Bindings,budget?:SubrequestBudget,{checkerOnly=false,due=false,incidents=true,steps:shared}:{checkerOnly?:boolean;due?:boolean;incidents?:boolean;steps?:IndependentSteps}={}){
 const repository=notificationRepository(env),now=Date.now(),op=storageOperation;
 // Work can originate in a contact, fallback or report schedule even when the queue is empty.
 if(!due&&!await notificationWorkDue(env,now))return [];
 // Upkeep of earlier jobs and the mail run beside the webhook and Slack jobs: none of them stops the others.
 const steps=shared??new IndependentSteps();
 await steps.run('alerts.disabled_tests',()=>op('notifications.poll.disabledTests',()=>settleDisabledTests(env)));
 await steps.run('alerts.held_claims',()=>releaseHeldClaims(env,now));
 await steps.run('alerts.retries',()=>exhaustRetries(env));
 await steps.run('alerts.expired_claims',()=>op('notifications.poll.recoverExpired',()=>repository.recoverExpired(now)));await steps.run('alerts.custody',()=>op('notifications.poll.custody',()=>ensureNotificationCustody(env)));await steps.run('alerts.recovery_matches',()=>op('notifications.poll.recoveryMatches',()=>settleUnmatchedRecoveries(env)));await steps.run('alerts.mail',()=>dispatchNotificationMail(env,budget));
 const proof=await incidentProof(env);
 const rows=await op('notifications.poll.selectQueued',()=>env.DB.prepare(`SELECT j.*,c.id AS credential_record_id,c.destination_id AS credential_destination_id,c.created_at AS credential_created_at,c.endpoint,c.signing_secret,c.ciphertext,c.retired_at,c.unavailable_at FROM notification_jobs j JOIN notification_credentials c ON c.id=j.credential_id
  WHERE j.kind IN ('webhook','slack') ${checkerOnly?"AND json_extract(j.event,'$.kind')='checker_stopped'":''}
   AND j.state='queued' AND ${sendReady()} AND ${contactReady()} ${incidents?'':`AND NOT (${incidentKind()})`}
   AND ${testReady}
   AND ((${freshJob}) OR EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.id=j.id AND d.next_at<=MIN(?,${sqlNow})
    AND ${beforeRetryEnd('d','j')} AND ${queuedDelivery}))
  ORDER BY COALESCE((SELECT d.attempts FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=j.id),0)>=${STANDARD_RETRY.maxAttempts},j.created_at,j.id LIMIT 20`).bind(proof.json,proof.now).all<any>());
 const jobs:{id:string;credentialId:string;credential:any;event:any;destinationHash:string}[]=[];
 // A job is rejected only for its own fault (an unreadable credential, an envelope that cannot be prepared). A storage fault is
 // never recorded as a rejection: it surfaces typed and the next poll finds the job still queued.
 const prepare=async(row:any)=>{let credential;try{credential=await readCredential(env,{...row,id:row.credential_record_id,destination_id:row.credential_destination_id,created_at:row.credential_created_at})}catch(error){if(classifyStorage(error))throw error;if(!notificationKeyPresent(env))return;await op('notifications.poll.rejectCredential',()=>env.DB.batch([env.DB.prepare("UPDATE notification_jobs SET state='rejected',code='credential_unavailable',finished_at=? WHERE id=? AND state='queued' AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace=? AND d.id=notification_jobs.id AND d.state<>'queued')").bind(now,row.id,NOTIFICATION_NAMESPACE),env.DB.prepare("UPDATE integration_deliveries SET state='rejected',next_at=? WHERE namespace=? AND id=? AND state='queued'").bind(now,NOTIFICATION_NAMESPACE,row.id),noteUntaken(env,"j.id=? AND j.state='rejected'",row.id)]));return}const event=JSON.parse(row.event);
  // A status page would publish a slow notice as an outage, and Oncall would page for one: both take confirmed outages only. The
  // end of one that was sent before still goes, so that the receiver can close it.
  if(row.kind==='webhook'&&['slow','slow_reminder'].includes(event.kind)&&takesOutagesOnly(credential)){
   await op('notifications.poll.rejectSlow',()=>env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='outages_only',finished_at=? WHERE j.id=? AND ${freshJob}`).bind(Date.now(),row.id).run());return
  }
  repository.setTemplateSnapshot(row.id,row.kind==='webhook'?webhookConfigText(credential):null);
  const service=new DeliveryService({repository,hashDestination:url=>notificationDestinationHash(env,checkedNotificationEndpoint(credential,event,url)),protocols:notificationProtocols(credential,row.credential_id,event),transport:{async send(){throw Error('Preparing a job never sends it')}}});
  const existing=await repository.get(row.id);
  const settings=await env.DB.prepare('SELECT max_attempts maxAttempts,window_ms windowMs FROM notification_retry_settings WHERE singleton=1').first<{maxAttempts:number;windowMs:number}>();
  const eligible=deduplicatedNotification(credential,event);repository.setRetryEligibility(row.id,eligible);
  try{if(!existing)await op('notifications.poll.enqueue',()=>service.enqueue({id:row.id,tenant:NOTIFICATION_NAMESPACE,destinationId:row.credential_id,event:event.eventType,protocol:row.kind==='slack'?SLACK_WEBHOOK_PROTOCOL:'webhook',body:row.kind==='slack'?slackContent(event):notificationEnvelopeBody(credential,event)},storedRetry(eligible,event,settings??undefined)))}
  catch(error){if(classifyStorage(error))throw error;await op('notifications.poll.rejectPreparation',()=>env.DB.prepare(`UPDATE notification_jobs AS j SET state='rejected',code='preparation_failed',finished_at=?
    WHERE j.id=? AND ${freshJob}`).bind(Date.now(),row.id).run());await noteUntaken(env,"j.id=? AND j.state='rejected'",row.id).run();return}
  jobs.push({id:row.id,credentialId:row.credential_id,credential,event,destinationHash:await notificationDestinationHash(env,credential.endpoint)});
 }
 for(const row of rows.results)await steps.run('alerts.prepare',()=>prepare(row));
 // A runner's poll with jobs to send answers with them, and the log has the fault. With none, the runner hears of it.
 if(!shared&&!jobs.length)steps.report();
 return jobs;
}
/** Scoped runner operations. The caller cannot supply SQL, tenant, endpoint, envelope or retry policy.
 * `runnerId` is the authenticated runner ('' for the legacy installation key before any runner enrols): a delivery's live claim,
 * its drill content and its outcome belong only to the runner that claimed it. */
export async function notificationRpc(env:Bindings,input:any,runnerId:string){
 const repository=notificationRepository(env),now=Date.now(),op=storageOperation;
 if(input?.operation==='poll'){
  const jobs=await pollNotificationJobs(env,undefined,{incidents:input.incidentProtocol===1});
  await op('notifications.poll.recordContact',()=>recordContact(env.DB));return {jobs,incidentProtocol:1,serverNow:Date.now()};
 }
 if(input?.operation==='recoverExpired')return op('notifications.recoverExpired',()=>repository.recoverExpired(now));
 if(typeof input?.id!=='string'||input.id.length>512)throw Error('Invalid notification identity');
 const job=await op('notifications.findJob',()=>env.DB.prepare(`SELECT id,(${incidentKind()}) incident FROM notification_jobs j WHERE id=? AND kind IN ('webhook','slack')`).bind(input.id).first<{id:string;incident:number}>());if(!job)throw Error('Notification not found');
 switch(input.operation){
  case 'get':
   // Worker time remains authoritative even when a runner clock is behind.
   return op('notifications.get',async()=>{await repository.recoverExpired(now);const delivery=await repository.get(input.id);
    if(!delivery||delivery.state!=='sending'||await claimHeldBy(env,input.id,delivery.claim,runnerId))return withDrillBody(env,delivery);
    return {...delivery,claim:null}});
  case 'log':return op('notifications.log',async()=>{const attempts=await repository.log(input.id),delivery=await repository.get(input.id);
   const held=delivery?.state==='sending'&&await claimHeldBy(env,input.id,delivery.claim,runnerId);
   // An unfinished attempt's id is the live claim.
   return attempts.map(attempt=>attempt.finishedAt===null&&!held?{...attempt,id:null}:attempt)});
  case 'claimIncident':
  case 'claim':{
   if(Boolean(job.incident)!==(input.operation==='claimIncident'))return null;
   if(input.runnerNow!==undefined&&(!Number.isFinite(input.runnerNow)||(job.incident?Math.abs(input.runnerNow-now):input.runnerNow-now)>=60000))return null;
   // Custody needs the runner's reservation: a claim no runner can prove it holds is never taken.
   if(typeof input.reservation!=='string'||!/^[a-f0-9-]{36}$/.test(input.reservation))return null;
   return op('notifications.claim',()=>claimNotification(env,input.id,now,60000,input.reservation,runnerId,Boolean(job.incident)));
  }
  case 'releaseUnstarted':return op('notifications.releaseUnstarted',()=>releaseUnstartedClaim(env,input.id,input.claim,input.reservation,now,runnerId,Boolean(job.incident)));
  case 'startIncident':
  case 'start':
   if(Boolean(job.incident)!==(input.operation==='startIncident'))return false;
   return op('notifications.start',()=>startClaim(env,input.id,input.claim,input.reservation,runnerId,Boolean(job.incident)));
  case 'finishIncident':
  case 'finish':{
   if(!job.incident&&input.operation==='finishIncident')return false;
   const o=input.outcome;
   if(typeof input.claim!=='string'||!o||!['accepted','rejected','retryable','uncertain'].includes(o.kind)||typeof o.code!=='string'||!/^[a-z][a-z0-9_]{0,79}$/.test(o.code)||Object.keys(o).some(k=>!['kind','code','status','retryAfterMs','responseExcerpt'].includes(k))||(o.status!==undefined&&(!Number.isInteger(o.status)||o.status<100||o.status>599))||(o.retryAfterMs!==undefined&&(!Number.isFinite(o.retryAfterMs)||o.retryAfterMs<0))||(o.responseExcerpt!==undefined&&(typeof o.responseExcerpt!=='string'||o.responseExcerpt.length>512)))throw Error('Invalid notification outcome');
   return op('notifications.finish',async()=>{if(!await claimHeldBy(env,input.id,input.claim,runnerId))return false;const legacy=job.incident&&input.operation==='finish';
    const finished=await repository.finish(input.id,input.claim,o,now,null,runnerId,Boolean(legacy));await retireObsoleteCredentials(env);await retireDrillTokens(env);return finished});
  }
  default:throw Error('Unknown notification operation');
 }
}
