import type { Pairing } from './pairing.ts'
// @ts-ignore The server-only operator-auth Web Crypto implementation.
import { keyedHash, seal, unseal } from '../operator-auth/identity/oidc/crypto.mjs'

const purpose = 'rer-specialist-event-key-v1'

export async function eventKey({ db, sessionSecret }: Pairing): Promise<JsonWebKey> {
  const wrapping = await keyedHash(sessionSecret, purpose, 'at-rest')
  // This lookup tag cannot unwrap the ciphertext. Overlapping deployments may
  // read the same DB without replacing a key belonging to another generation.
  const generation = await keyedHash(sessionSecret, purpose, 'generation')
  const read = (id: string) => db.prepare('SELECT sealed_key FROM rer_specialist_event_key WHERE generation=?').bind(id).first<string>('sealed_key')
  const stored = await read(generation)
  if (stored) return unseal(wrapping, purpose, stored)

  // A pre-release singleton has no generation tag. Adopt it only after its
  // ciphertext authenticates. Preserve it for its owning generation otherwise.
  let wrapped = await read('legacy')
  if (wrapped) {
    try { await unseal(wrapping, purpose, wrapped) }
    catch { wrapped = null }
  }
  if (wrapped) {
    await db.prepare("UPDATE rer_specialist_event_key SET generation=? WHERE generation='legacy' AND sealed_key=?")
      .bind(generation, wrapped).run()
  } else {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    const sealed = await seal(wrapping, purpose, await crypto.subtle.exportKey('jwk', pair.privateKey))
    await db.prepare('INSERT INTO rer_specialist_event_key(generation,sealed_key) VALUES(?,?) ON CONFLICT DO NOTHING')
      .bind(generation, sealed).run()
  }
  const winner = await read(generation)
  if (!winner) throw Error('Specialist event key unavailable')
  return unseal(wrapping, purpose, winner)
}
