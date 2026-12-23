import {currentReservation} from './notification-history.server.ts'
import type {Bindings} from './control.server.ts'
import {notificationAdmission} from '../agent-door/work.server.ts'
import {authorizedDatabase} from './access-database.server.ts'
import {contactReady,refreshContactQuiet} from './contact-scheduler.server.ts'
import {auditStatement,automated} from './audit.server.ts'
import {incidentProof,sqlNow} from './incident-admission.server.ts'
import {beforeRetryEnd,sendReady,standingOffer} from './incident-contacts.server.ts'
import {releaseStatements,runnerLive,reservationDigest} from './notification-claims.server.ts'

// A grant records permission, not provider entry. If the reply is lost the
// caller cannot infer denial and retry. Only unstarted custody can be returned.
export async function startClaim(env:Bindings,id:string,claim:unknown,reservation:unknown,runner:string|null,incident:boolean){
 if(typeof claim!=='string'||typeof reservation!=='string'||reservation.length>128)return false
 const admission=await notificationAdmission(env,id)
 if(!admission.allowed)return false
 if(admission.access)env={...env,DB:authorizedDatabase(env,admission.access)}
 await refreshContactQuiet(env,id)
 const digest=await reservationDigest(reservation,incident)
 const proof=await incidentProof(env,id)
 const now=Date.now()
 // Keep contact, incident and reservation checks in separate sets within
 // this write. Nesting the reservation under the grant exceeds D1's depth.
 const result=await env.DB.batch([
  env.DB.prepare(`WITH ready_contact AS MATERIALIZED (SELECT j.id FROM notification_jobs j
   WHERE j.id=? AND j.state='queued' AND ${contactReady()}),
   ready_event AS MATERIALIZED (SELECT j.id FROM notification_jobs j WHERE j.id=? AND ${sendReady()}),
   ready_claim AS MATERIALIZED (SELECT d.claim FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id
    JOIN notification_claim_custody c ON c.claim=d.claim
    WHERE d.id=? AND d.claim=? AND d.claim_until>MAX(?,${sqlNow}) AND d.next_at<=MIN(?,${sqlNow})
     AND ${beforeRetryEnd('d','j',true)} AND ${currentReservation})
   UPDATE notification_claim_custody SET started_at=${sqlNow}
   WHERE delivery_id=? AND claim=? AND reservation_hash=? AND runner_id IS ? AND ${runnerLive}
   AND started_at IS NULL AND released_at IS NULL AND delivery_id IN(SELECT id FROM ready_contact)
   AND delivery_id IN(SELECT id FROM ready_event) AND claim IN(SELECT claim FROM ready_claim)`)
    .bind(id,id,proof.json,id,claim,now,now,id,claim,digest,runner,runner,runner,runner),
  auditStatement(env,automated,'notification_send','notification',crypto.randomUUID(),'changes()=1',[],now),
  env.DB.prepare(`UPDATE notification_delivery_attempts SET started_at=(
    SELECT started_at FROM notification_claim_custody WHERE claim=? AND delivery_id=?)
   WHERE changes()=1 AND delivery_id=? AND started_at IS NULL
   AND number=(SELECT attempts FROM integration_deliveries WHERE namespace='uptime-notifications' AND id=? AND claim=?)
   AND EXISTS(SELECT 1 FROM notification_claim_custody WHERE delivery_id=? AND claim=? AND started_at IS NOT NULL)`).bind(claim,id,id,id,claim,id,claim),
  env.DB.prepare(`UPDATE alert_drills SET submitted_at=(SELECT started_at FROM notification_claim_custody
    WHERE delivery_id=? AND claim=?) WHERE changes()=1 AND delivery_id=? AND submitted_at IS NULL
    AND EXISTS(SELECT 1 FROM notification_claim_custody WHERE delivery_id=? AND claim=? AND started_at IS NOT NULL)`).bind(id,claim,id,id,claim),
  env.DB.prepare(`SELECT MIN(d.claim_until,COALESCE(CASE WHEN (d.attempts>1 OR j.code<>'waiting_for_contact_quiet') AND NOT ${standingOffer('d','j')}
    THEN d.created_at+p.window_ms END,d.claim_until)) deadline
   FROM integration_deliveries d JOIN notification_jobs j ON j.id=d.id LEFT JOIN notification_retry_policy p ON p.delivery_id=d.id
   WHERE d.namespace='uptime-notifications' AND d.id=? AND d.claim=?`).bind(id,claim),
  ...releaseStatements(env,id,claim,digest,now,'denied',runner),
 ])
 if(!result[0].meta.changes)return false
 if(!incident)return true
 const row=result[4].results[0] as {deadline:number}
 return {claim,until:Math.min(proof.until,row.deadline)}
}
