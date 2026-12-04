import type {Bindings} from './control.server.ts'
import type {NotificationEvent} from './notification-content.ts'
import {businessClaim, DOOR_KEY} from './business-import/context.server.ts'
import {specialistPairing} from '../base/modules/specialist-events/pairing.ts'
import {queueSpecialistEvent} from '../base/modules/specialist-events/outbox.ts'

export function eventPairing(env:Bindings) {
 if (!env.RER_OWNER_CLAIM_PUBLIC_KEYS) return null
 try { return specialistPairing(env.DB, businessClaim(env), DOOR_KEY, env.SESSION_SECRET ?? '') }
 catch { return null }
}

interface Failure { outcome:string; status?:number; checks:{assertion:string; pass:boolean}[] }
// Keep response text, headers, assertion values and capability URLs local. Share the failed
// check category and numeric status. A target's origin suffices to identify its service.
const checks = new Set(['status','body','body-absent','body-regex','header','json','latency','connection','timeout',
 'transport','unresolved','dns','tls','expiry','heartbeat','ping','tcp','udp','flow','mail','domain'])
export function queueCheckFailure(env:Bindings, event:NotificationEvent, monitorType:string, observations:Failure[]) {
 const pairing = eventPairing(env)
 if (!pairing || !event.monitorId) return null
 const failure = observations.find(o => o.outcome === 'target_failure')
 const assertion = failure?.checks.find(c => !c.pass)?.assertion
 const reason = assertion === 'status' && Number.isInteger(failure?.status) ? `HTTP ${failure!.status}` :
  assertion && checks.has(assertion) ? `Failed ${assertion} check` : `Failed ${monitorType} check`
 const target = URL.canParse(event.url) ? new URL(event.url) : null
 const since = new Date(event.observedAt).toISOString()
 return queueSpecialistEvent(pairing, {eventId:event.id, resourceId:event.monitorId, type:'uptime.check.failed', occurredAt:since,
  payload:{name:event.monitorName, target:target?.host ? `${target.protocol}//${target.host}` : monitorType, reason, since}}, true)
}
