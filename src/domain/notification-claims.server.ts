import {currentReservation,queuedDelivery,stopOnReturn,stopOnReturnCode,testWhileDisabled,testWhileDisabledCode,unusedSchedule} from './notification-history.server.ts'
import {missingOpening,unhandedRecovery} from './recovery-settlement.server.ts'
import {incidentProof,incidentKind,incidentReady,sqlNow} from './incident-admission.server.ts'
import {sendReady,beforeRetryEnd} from './incident-contacts.server.ts'
import {sha256} from '../base/modules/integrations/core/crypto.ts'
import {contactReady,contactQuietReady,refreshContactQuiet} from './contact-scheduler.server.ts'
import {readCredential,notificationKeyPresent,type CredentialRow} from './notification-credentials.server.ts'
import type {Bindings} from './control.server.ts'
const namespace='uptime-notifications';
// Keep hosted NULL, the pre-enrolment installation key and each enrolled
// runner distinct. Authentication alone can race a revocation.
const liveRunner=(runner:string)=>`(${runner} IS NULL OR (${runner}='' AND NOT EXISTS(SELECT 1 FROM runners WHERE legacy_key=1))
 OR EXISTS(SELECT 1 FROM runners r WHERE r.runner_id=${runner} AND r.revoked_at IS NULL))`
export const runnerLive=liveRunner('?')
export const reservationDigest=async(token:string,incident:boolean)=>(incident?'incident:':'')+await sha256(token)

// On return each statement follows one successful write for the same id.
// Replaying a release at its original timestamp proves nothing.
function queuedPolicyStatements(env:Bindings,id:string,now:number,returned=false){
 const orphan=returned?`WHEN ${missingOpening} AND ${unhandedRecovery} THEN 'recovery_opening_missing'`:''
 return [
  env.DB.prepare(`WITH policy AS MATERIALIZED (SELECT j.id,CASE
   WHEN EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=j.destination_id AND d.deleted_at IS NOT NULL) THEN 'destination_deleted'
   WHEN NOT EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=j.destination_id AND d.credential_id=j.credential_id) THEN 'credential_rotated'
   WHEN ${stopOnReturn} OR (NOT ${testWhileDisabled} AND EXISTS(SELECT 1 FROM notification_destinations d WHERE d.id=j.destination_id AND d.enabled=0)) THEN 'destination_disabled'
   WHEN NOT EXISTS(SELECT 1 FROM notification_destinations d JOIN notification_credentials c ON c.id=d.credential_id AND c.destination_id=d.id
    WHERE d.id=j.destination_id AND d.credential_id=j.credential_id AND d.deleted_at IS NULL
    AND (d.enabled=1 OR ${testWhileDisabled})
    AND c.retired_at IS NULL AND c.unavailable_at IS NULL AND c.ciphertext IS NOT NULL AND c.endpoint IS NULL AND c.signing_secret IS NULL)
    THEN 'credential_unavailable'
   ${orphan} END reason
   FROM notification_jobs j WHERE j.id=? AND j.state='queued' ${returned?'AND changes()=1':''}
    AND EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace=? AND d.id=j.id AND d.state='queued'))
   UPDATE notification_jobs SET state='rejected',finished_at=?,code=policy.reason
    FROM policy WHERE notification_jobs.id=policy.id AND policy.reason IS NOT NULL`).bind(id,namespace,now),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected',next_at=? WHERE namespace=? AND id=? AND state='queued'
   ${returned?'AND changes()=1':''} AND EXISTS(SELECT 1 FROM notification_jobs WHERE id=? AND state='rejected')`).bind(now,namespace,id,id),
  // An old poll may arrive before the first new poll, or a runner may return
  // its unstarted reservation after disable. Close only its unused schedule.
  env.DB.prepare(`UPDATE notification_delivery_attempts AS s SET finished_at=?,outcome_category='rejected',code=j.code
   FROM notification_jobs j WHERE changes()=1 AND j.id=? AND s.delivery_id=j.id AND s.number=1 AND ${unusedSchedule}
    AND j.state='rejected' AND ((j.code='destination_disabled' AND json_extract(j.event,'$.kind')='test')
     ${returned?"OR j.code='recovery_opening_missing'":''})`).bind(now,id),
  env.DB.prepare(`UPDATE alert_drills SET token_hash=NULL,token_ciphertext=NULL
   WHERE changes()=1 AND delivery_id=? AND submitted_at IS NULL AND confirmed_at IS NULL`).bind(id),
 ]
}
/** Edition admission adds current destination/custody policy to Base's claim
 * and attempt transaction. A cached poll is never fresh sending authority. */
export async function claimNotification(env:Bindings,id:string,now:number,leaseMs:number,reservation:string,runner:string|null,incident:boolean){
 await refreshContactQuiet(env,id);
 // Decryption is scoped to this queued delivery under the current Worker key.
 // Neither a previous poll nor an unavailable_at marker establishes custody.
 const credential=await env.DB.prepare(`SELECT c.* FROM notification_jobs j
  JOIN notification_credentials c ON c.id=j.credential_id AND c.destination_id=j.destination_id
  JOIN integration_deliveries d ON d.namespace=? AND d.id=j.id
  WHERE j.id=? AND j.state='queued' AND d.state='queued' AND d.next_at<=? AND d.attempts<d.max_attempts`).bind(namespace,id,now).first<CredentialRow>();
 let verified:CredentialRow|null=null;
 const invalid=[];
 if(credential){
  try{await readCredential(env,credential);verified=credential}
  catch{
   // A missing or short key says nothing about this row: leave it queued.
   // Do not mark a replacement row using an earlier failed observation.
   if(notificationKeyPresent(env))invalid.push(env.DB.prepare(`UPDATE notification_credentials SET unavailable_at=?,endpoint=NULL,signing_secret=NULL
    WHERE id=? AND destination_id=? AND created_at=? AND ciphertext IS ? AND endpoint IS ? AND signing_secret IS ?
    AND retired_at IS NULL AND unavailable_at IS NULL`).bind(now,credential.id,credential.destination_id,credential.created_at,credential.ciphertext,credential.endpoint,credential.signing_secret));
  }
 }
 const claim=crypto.randomUUID(),digest=await reservationDigest(reservation,incident);
 const proof=await incidentProof(env,id);
 const result=await env.DB.batch([
  ...invalid,
  ...queuedPolicyStatements(env,id,now),
  env.DB.prepare(`WITH ready_contact AS MATERIALIZED (SELECT j.id FROM notification_jobs j WHERE j.id=? AND (${incidentKind()})=? AND ${contactReady()} AND ${sendReady()}),
   ready_delivery AS MATERIALIZED (SELECT d.id FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
    WHERE d.id=? AND ${queuedDelivery})
   UPDATE integration_deliveries SET state='sending',attempts=attempts+1,claim=?,claim_until=?
   WHERE namespace=? AND id=? AND state='queued' AND next_at<=MIN(?,${sqlNow}) AND attempts<max_attempts AND ${runnerLive} AND ${sqlNow}<?
   AND id IN(SELECT id FROM ready_contact) AND id IN(SELECT id FROM ready_delivery)
   AND EXISTS(SELECT 1 FROM notification_jobs j JOIN notification_credentials c ON c.id=j.credential_id AND c.destination_id=j.destination_id
    WHERE j.id=? AND j.state='queued' AND c.id=? AND c.destination_id=? AND c.created_at=? AND c.ciphertext=?
    AND c.retired_at IS NULL AND c.unavailable_at IS NULL AND c.endpoint IS NULL AND c.signing_secret IS NULL AND ${beforeRetryEnd('integration_deliveries','j')})`)
    // Bind the exact authenticated version and AAD identity in the transaction:
    // any mutation while decryption yielded requires a fresh validation.
    .bind(id,Number(incident),proof.json,id,claim,now+leaseMs,namespace,id,now,runner,runner,runner,now+leaseMs,id,verified?.id??null,verified?.destination_id??null,verified?.created_at??null,verified?.ciphertext??null),
  env.DB.prepare(`INSERT INTO integration_attempts(namespace,id,delivery_id,number,started_at)
   SELECT namespace,claim,id,attempts,? FROM integration_deliveries WHERE namespace=? AND id=? AND claim=?`).bind(now,namespace,id,claim),
  env.DB.prepare(`INSERT INTO notification_claim_custody(claim,delivery_id,created_at,reservation_hash,runner_id)
   SELECT claim,id,?,?,? FROM integration_deliveries WHERE namespace=? AND id=? AND claim=? AND state='sending'`).bind(now,digest,runner,namespace,id,claim),
 ]);
 return result.at(-1)!.meta.changes?claim:null;
}
/** A private runner's claim belongs to the runner that took it (custody.runner_id); hosted claims have none. */
export async function claimHeldBy(env:Bindings,id:string,claim:unknown,runnerId:string){
 return typeof claim==='string'&&Boolean(await env.DB.prepare('SELECT 1 FROM notification_claim_custody WHERE claim=? AND delivery_id=? AND runner_id=?').bind(claim,id,runnerId).first())
}
export async function releaseUnstartedClaim(env:Bindings,id:string,claim:unknown,reservation:unknown,now:number,runner:string,incident:boolean){
 if(typeof claim!=='string'||typeof reservation!=='string'||reservation.length>128)return false;
 const result=await env.DB.batch(releaseStatements(env,id,claim,await reservationDigest(reservation,incident),now,'runner_clock_ahead',runner));
 return Boolean(result[0].meta.changes);
}
export function releaseStatements(env:Bindings,id:string,claim:string,reservationHash:string,now:number,reason:string,runner:string|null){
 const quiet=`EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=c.delivery_id AND NOT ${contactQuietReady()})`;
 const orphan=`EXISTS(SELECT 1 FROM notification_jobs j WHERE j.id=c.delivery_id
  AND j.state='queued' AND NOT (${incidentKind()}) AND ${missingOpening})`;
 const denial=reason==='denied'?` AND (reservation_hash LIKE 'incident:%' OR ${quiet} OR ${orphan})`:'';
 const live=reason==='waiting_for_contact_quiet'?'1=1':`d.claim_until>MAX(?,${sqlNow})`,liveValues=reason==='waiting_for_contact_quiet'?[]:[now];
 return [
  env.DB.prepare(`UPDATE notification_claim_custody AS c SET released_at=?
   WHERE delivery_id=? AND claim=? AND reservation_hash=? AND runner_id IS ? AND started_at IS NULL AND released_at IS NULL${denial}
   AND EXISTS(SELECT 1 FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
    WHERE d.id=c.delivery_id AND ${live} AND ${currentReservation})`).bind(now,id,claim,reservationHash,runner,...liveValues),
  env.DB.prepare(`DELETE FROM integration_attempts WHERE changes()=1 AND namespace=? AND delivery_id=? AND id=?
   AND finished_at IS NULL AND outcome IS NULL`).bind(namespace,id,claim),
  env.DB.prepare(`UPDATE integration_deliveries SET state='queued',attempts=attempts-1,claim=NULL,claim_until=NULL
   WHERE changes()=1 AND namespace=? AND id=? AND claim=? AND state='sending'`).bind(namespace,id,claim),
  env.DB.prepare(`UPDATE notification_jobs SET code=CASE WHEN NOT ${contactQuietReady('notification_jobs')} THEN 'waiting_for_contact_quiet'
    WHEN ?='denied' OR code IN ('waiting_for_contact_quiet','${testWhileDisabledCode}','${stopOnReturnCode}') THEN code ELSE ? END WHERE changes()=1 AND id=? AND state='queued'`).bind(reason,reason,id),
  ...queuedPolicyStatements(env,id,now,true),
 ];
}

export const quietReservation=`c.claim IS NOT NULL AND c.started_at IS NULL AND EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN notification_jobs t ON t.id=s.trigger_job_id
   WHERE t.destination_id=j.destination_id AND s.monitor_id=json_extract(j.event,'$.monitorId') AND s.incident_key=json_extract(j.event,'$.incidentKey') AND (s.quiet_rules IS NOT NULL OR s.route_quiet_rules IS NOT NULL))`

/** A restart can land between the quiet evaluation and a runner's start RPC.
 * Registered, never-started custody proves no transport was handed the work;
 * reclaim those quiet-policy reservations before Base expires them uncertain. */
export async function releaseQuietClaims(env:Bindings,now:number){
 await refreshContactQuiet(env);
 const rows=(await env.DB.prepare(`SELECT c.delivery_id,c.claim,c.reservation_hash,c.runner_id FROM notification_claim_custody c
  JOIN integration_deliveries d ON d.namespace=? AND d.id=c.delivery_id AND d.claim=c.claim
  JOIN notification_jobs j ON j.id=d.id
  WHERE ${currentReservation} AND ${quietReservation}
  AND (d.claim_until<=? OR NOT ${contactQuietReady()})
  ORDER BY d.claim_until,d.id LIMIT 20`)
  .bind(namespace,now).all<{delivery_id:string;claim:string;reservation_hash:string;runner_id:string|null}>()).results;
 for(const row of rows)await env.DB.batch(releaseStatements(env,row.delivery_id,row.claim,row.reservation_hash,now,'waiting_for_contact_quiet',row.runner_id));
}

// A runner can disappear after reserve without asking to start. Withdraw
// only live, versioned, unstarted custody for a policy hold or revocation.
// A concurrent grant wins the same conditional update and is never requeued.
// Every eligible claim is visited in this call, one bounded page at a time. A
// claim left for a later poll could pass its lease first and expire charged.
// The cursor, not a successful release, advances, so a refused row never repeats.
export async function releaseHeldClaims(env:Bindings,now:number){
 const proof=await incidentProof(env)
 let after:{claim_until:number;delivery_id:string}|null=null
 for(;;){
  const rows:{delivery_id:string;claim:string;reservation_hash:string;runner_id:string|null;claim_until:number}[]=(await env.DB.prepare(`SELECT c.delivery_id,c.claim,c.reservation_hash,c.runner_id,d.claim_until
   FROM notification_claim_custody c JOIN integration_deliveries d ON d.claim=c.claim AND d.id=c.delivery_id
   JOIN notification_jobs j ON j.id=d.id
   WHERE d.claim_until>? AND c.started_at IS NULL AND c.reservation_hash LIKE 'incident:%'
    AND (NOT ${liveRunner('c.runner_id')} OR NOT ${incidentReady()}) AND ${currentReservation}
    AND (? IS NULL OR d.claim_until>? OR (d.claim_until=? AND d.id>?))
   ORDER BY d.claim_until,d.id LIMIT 20`)
   .bind(now,proof.json,after?.claim_until??null,after?.claim_until??null,after?.claim_until??null,after?.delivery_id??null).all<any>()).results
  for(const row of rows)await env.DB.batch(releaseStatements(env,row.delivery_id,row.claim,row.reservation_hash,now,'denied',row.runner_id))
  if(rows.length<20)return
  after=rows.at(-1)!
 }
}
