import type {Bindings} from './control.server.ts'
import {sqlNow} from './incident-admission.server.ts'
import {beforeRetryEnd} from './incident-contacts.server.ts'

// Exhaustion is settlement, not dispatch. Run even if every contact is held.
// The original prepared time, pending schedule and quiet exception survive release.
export function exhaustRetries(env:Bindings){
 const expired=`SELECT d.id FROM integration_deliveries d JOIN notification_jobs j ON d.id=j.id
  WHERE d.namespace='uptime-notifications' AND d.state='queued' AND j.state='queued'
   AND NOT ${beforeRetryEnd('d','j')}`
 return env.DB.batch([
  env.DB.prepare(`UPDATE notification_delivery_attempts SET finished_at=${sqlNow},outcome_category='rejected',code='retry_window_exhausted'
   WHERE started_at IS NULL AND finished_at IS NULL AND delivery_id IN (${expired})`),
  env.DB.prepare(`UPDATE integration_deliveries SET state='rejected' WHERE namespace='uptime-notifications'
   AND state='queued' AND id IN (SELECT delivery_id FROM notification_delivery_attempts WHERE code='retry_window_exhausted')`),
 ])
}
