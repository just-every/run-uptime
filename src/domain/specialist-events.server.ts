import type {Bindings} from './control.server.ts'
import type {NotificationEvent} from './notification-content.ts'
import {businessClaim, DOOR_KEY} from './business-import/context.server.ts'
import {sha256} from '../base/modules/integrations/core/crypto.ts'
import {identifier, specialistPairing} from '../base/modules/specialist-events/pairing.ts'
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
// Reserve the alias prefix even for native IDs that happen to look like a digest.
// JSON encoding also distinguishes printable IDs containing unpaired UTF-16 surrogates.
async function wireId(value:string, kind:'event'|'monitor') {
 const prefix=kind+'.sha256.'
 if(identifier.test(value) && !value.startsWith(prefix))return value
 return prefix+await sha256(JSON.stringify(value))
}

export async function queueCheckFailure(env:Bindings, event:NotificationEvent, monitorType:string, observations:Failure[]) {
 const pairing = eventPairing(env)
 if (!pairing || !event.monitorId) return null
 const failure = observations.find(o => o.outcome === 'target_failure')
 const assertion = failure?.checks.find(c => !c.pass)?.assertion
 const reason = assertion === 'status' && Number.isInteger(failure?.status) ? `HTTP ${failure!.status}` :
  assertion && checks.has(assertion) ? `Failed ${assertion} check` : `Failed ${monitorType} check`
 const target = URL.canParse(event.url) ? new URL(event.url) : null
 const since = new Date(event.observedAt).toISOString()
 const [eventId,resourceId]=await Promise.all([wireId(event.id,'event'),wireId(event.monitorId,'monitor')])
 return queueSpecialistEvent(pairing, {eventId,resourceId,localResourceId:event.monitorId, type:'uptime.check.failed', occurredAt:since,
  payload:{name:event.monitorName.slice(0,160), target:target?.host && target.host.length<=255 ? `${target.protocol}//${target.host}` : monitorType, reason, since}}, true)
}
