// Webhook and Slack keep the reservation on the delivery, never on the job.
export const pendingJob=`j.state='queued' AND j.attempts=0 AND j.finished_at IS NULL AND j.claim IS NULL AND j.claim_until IS NULL
 AND j.code IN ('waiting_for_runner','waiting_for_contact_quiet','runner_clock_ahead','agent_policy_pending')`

export const openOutcome=`s.finished_at IS NULL AND s.outcome_category IS NULL AND s.code IS NULL
 AND s.status IS NULL AND s.retry_after_seconds IS NULL`
export const unusedSchedule=`s.started_at IS NULL AND ${openOutcome}`
export const scheduleIdentity=`s.delivery_id=j.id AND s.destination_id=j.destination_id AND s.key_reference=j.event_id
 AND s.phase=CASE WHEN json_extract(j.event,'$.fallbackContext') IS NULL THEN 'retry' ELSE 'fallback' END`
export const deliverySchedule=`${scheduleIdentity} AND s.scheduled_at=d.next_at`

export const noDeliveryHistory=`NOT EXISTS(SELECT 1 FROM integration_attempts a WHERE a.namespace='uptime-notifications' AND a.delivery_id=j.id)
 AND NOT EXISTS(SELECT 1 FROM integration_resolutions r WHERE r.namespace='uptime-notifications' AND r.delivery_id=j.id)`
export const unprepared=`NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace='uptime-notifications' AND d.id=j.id)
 AND NOT EXISTS(SELECT 1 FROM notification_retry_policy p WHERE p.delivery_id=j.id)
 AND NOT EXISTS(SELECT 1 FROM notification_claim_custody c WHERE c.delivery_id=j.id)`
export const freshJob=`${pendingJob} AND ${unprepared} AND ${noDeliveryHistory}
 AND NOT EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE s.delivery_id=j.id)`

// Each previous number must explain the next one. 0059 mirrors Base's
// outcome on the schedule. Check both copies, including null status/delay.
// Lookup failures and lost replies can have a retry with no recorded grant.
const retries=(count:string)=>`(SELECT count(*) FROM integration_attempts a
 JOIN notification_claim_custody owner ON owner.claim=a.id AND owner.delivery_id=a.delivery_id
 JOIN notification_delivery_attempts s ON s.delivery_id=a.delivery_id AND s.number=a.number
 JOIN notification_delivery_attempts following ON following.delivery_id=s.delivery_id AND following.number=s.number+1
 WHERE a.namespace=d.namespace AND a.delivery_id=d.id AND a.number BETWEEN 1 AND ${count}
  AND owner.released_at IS NULL AND owner.created_at=a.started_at AND owner.started_at IS s.started_at
  AND ${scheduleIdentity} AND s.scheduled_at<=a.started_at AND (s.number>1 OR s.scheduled_at=d.created_at)
  AND s.finished_at=a.finished_at AND s.finished_at>=COALESCE(s.started_at,a.started_at)
  AND s.outcome_category='retryable' AND CASE WHEN json_valid(a.outcome) THEN
   json_extract(a.outcome,'$.kind')=s.outcome_category AND json_extract(a.outcome,'$.code')=s.code
   AND json_extract(a.outcome,'$.status') IS s.status AND json_extract(a.outcome,'$.retryAfterMs')/1000.0 IS s.retry_after_seconds
   AND following.scheduled_at>=a.finished_at+MAX(1,COALESCE(json_extract(a.outcome,'$.retryAfterMs'),0)) END)=${count}`

// Unique (delivery, number) plus the exact counts exclude extra attempts,
// gaps and later schedules. A returned, unstarted claim has no Base attempt.
const history=(completed:string,scheduled:string)=>`d.namespace='uptime-notifications' AND d.id=j.id
 AND j.kind IN ('webhook','slack') AND ${pendingJob}
 AND (d.max_attempts=1 OR EXISTS(SELECT 1 FROM notification_retry_policy p WHERE p.delivery_id=d.id))
 AND NOT EXISTS(SELECT 1 FROM integration_resolutions r WHERE r.namespace=d.namespace AND r.delivery_id=d.id)
 AND (SELECT count(*) FROM integration_attempts a WHERE a.namespace=d.namespace AND a.delivery_id=d.id)=d.attempts
 AND (SELECT count(*) FROM notification_delivery_attempts s WHERE s.delivery_id=d.id)=${scheduled}
 AND NOT EXISTS(SELECT 1 FROM notification_claim_custody prior WHERE prior.delivery_id=d.id
  AND (prior.started_at IS NOT NULL OR prior.released_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM integration_attempts a WHERE a.namespace=d.namespace AND a.id=prior.claim AND a.delivery_id=d.id))
 AND ${retries(completed)}`

// The reservation trigger uses INSERT OR IGNORE. Never rely on it to
// validate an existing schedule or to reconstruct a missing one.
export const queuedDelivery=`d.state='queued' AND d.claim IS NULL AND d.claim_until IS NULL
 AND d.attempts>=0 AND d.attempts<d.max_attempts AND ${history('d.attempts','d.attempts+1')}
 AND EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE ${deliverySchedule} AND s.number=d.attempts+1 AND ${unusedSchedule})`

// .77 committed the debit before registering custody. Only expiry may close
// that gap, as uncertain. A conflicting custody row never counts as absent.
const reservation=(expiry:boolean)=>`d.state='sending' AND d.attempts BETWEEN 1 AND d.max_attempts
 AND ${history('d.attempts-1','d.attempts')}
 AND EXISTS(SELECT 1 FROM integration_attempts a WHERE a.namespace=d.namespace AND a.id=d.claim
  AND a.delivery_id=d.id AND a.number=d.attempts AND a.finished_at IS NULL AND a.outcome IS NULL AND a.started_at>=d.next_at
  AND (${expiry?'c.claim IS NULL OR ':''}(c.claim=d.claim AND c.delivery_id=d.id AND c.released_at IS NULL AND c.created_at=a.started_at)))
 AND EXISTS(SELECT 1 FROM notification_delivery_attempts s WHERE ${deliverySchedule}
  AND s.number=d.attempts AND s.started_at IS c.started_at AND ${openOutcome})`
export const currentReservation=reservation(false)
export const expiringReservation=reservation(true)
