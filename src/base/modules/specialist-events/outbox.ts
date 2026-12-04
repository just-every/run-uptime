import { identifier, livePairing, pairingArgs, type Pairing } from './pairing.ts'
import { eventKey } from './key.ts'
import { smallJson } from './json.ts'

interface Event {
  eventId: string
  type: string
  resourceId: string
  localResourceId?: string
  occurredAt: string
  payload?: Record<string, unknown>
}
const utf8 = new TextEncoder()
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

/** Add this statement to the transaction that records the transition. afterInsert binds it to a successful preceding insert. */
export function queueSpecialistEvent(pairing: Pairing, event: Event, afterInsert = false) {
  const { claim, db } = pairing
  if (![event.eventId, event.type, event.resourceId].every(id => typeof id === 'string' && identifier.test(id)) ||
      !timestamp.test(event.occurredAt) || !(Date.parse(event.occurredAt) >= 0)) throw Error('Invalid specialist event')
  const { eventId, type, resourceId, occurredAt, payload } = event
  const body = JSON.stringify({ eventId, installationId: claim.installationId, type, occurredAt, resourceId, payload })
  if ((payload !== undefined && (!payload || typeof payload !== 'object' || Array.isArray(payload) || utf8.encode(JSON.stringify(payload)).length > 2048)) ||
      utf8.encode(body).length > 4096) throw Error('Invalid specialist event payload')
  return db.prepare(`INSERT INTO rer_specialist_events(issuer,app_origin,installation,business,event_id,resource_id,body)
    SELECT ?,?,?,business,?,?,? FROM (${livePairing}) WHERE business IS NOT NULL ${afterInsert ? 'AND changes()=1' : ''}
    ON CONFLICT DO NOTHING`).bind(claim.issuer, claim.appOrigin, claim.installationId, eventId, event.localResourceId ?? resourceId, body, ...pairingArgs(pairing))
}

async function deliver(pairing: Pairing, endpoint: string, body: string, eventId: string) {
  const jwk = await eventKey(pairing)
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8.encode(`POST\n${endpoint}\n${body}`))
  const encoded = btoa(String.fromCharCode(...new Uint8Array(signature))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  const response = await fetch(endpoint, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json', 'RER-Event-Signature': encoded }, body })
  if (response.status !== 200 && response.status !== 202) {
    await response.body?.cancel()
    return `http_${response.status}`
  }
  const receipt = await smallJson(response, 1024)
  return receipt?.status === 'accepted' && receipt.eventId === eventId && receipt.duplicate === (response.status === 200) ? null : 'invalid_receipt'
}

/** One due item per call. Duplicate submissions after a lost response or overlapping ticks have identical bytes. */
export async function sendDueSpecialistEvent(pairing: Pairing) {
  const { db, claim } = pairing
  const scope = [claim.issuer, claim.appOrigin, claim.installationId]
  const row = await db.prepare(`SELECT business,event_id,body,attempts FROM rer_specialist_events
    WHERE issuer=? AND app_origin=? AND installation=? AND business=(${livePairing}) AND retry_at<=?
    ORDER BY retry_at,rowid LIMIT 1`).bind(...scope, ...pairingArgs(pairing), Date.now()).first<{ business: string; event_id: string; body: string; attempts: number }>()
  if (!row || !identifier.test(row.business)) return
  const endpoint = new URL(`/api/business/${encodeURIComponent(row.business)}/specialist-events`, claim.issuer).href
  let error: string | null
  try { error = await deliver(pairing, endpoint, row.body, row.event_id) }
  catch { error = 'delivery_unavailable' }
  const where = 'issuer=? AND app_origin=? AND installation=? AND business=? AND event_id=?'
  const identity = [...scope, row.business, row.event_id]
  if (error === null) await db.prepare(`DELETE FROM rer_specialist_events WHERE ${where}`).bind(...identity).run()
  else await db.prepare(`UPDATE rer_specialist_events SET attempts=attempts+1,last_error=?,retry_at=? WHERE ${where} AND attempts=?`)
    .bind(error, Date.now() + 60000 * 2 ** Math.min(row.attempts, 6), ...identity, row.attempts).run()
}
