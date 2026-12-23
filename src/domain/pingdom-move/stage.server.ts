import {canonical, sha256} from '../definitions/format.ts'
import {mutationGuard} from '../audit.server.ts'
import type {Bindings} from '../control.server.ts'
import {firstRunnerStatements} from '../runner-registration.server.ts'
// @ts-expect-error Base's AES-GCM and key derivation primitives are shared with notification custody.
import {keyedHash, seal, unseal} from '../../base/modules/operator-auth/identity/oidc/crypto.mjs'
import {fail, readMove, withholdPingdomRequestValues} from './capture.ts'

export const STAGE_BYTES = 1024 * 1024
const ttl = 60 * 60 * 1000
const associatedData = (stageId: string, agentRef: string) => JSON.stringify(['pingdom-stage', stageId, agentRef])
const key = (env: Bindings) => keyedHash(env.SESSION_SECRET, 'uptime-pingdom-stage', 'aes-gcm-v1')

/** `replace` names the Pingdom checks whose edits made here give way to Pingdom's settings. */
export type MoveInput = {capture: unknown; locations?: Record<string, string>; replace?: number[]; digest?: string}
export type MoveStage = {id: string; agentRef: string}

export function moveStageOwner(identity: {agent: {id: string}; person: {id: string}; clientId?: string; consent?: string}) {
 return sha256(JSON.stringify([identity.agent.id, identity.person.id, identity.clientId ?? '', identity.consent ?? '']))
}

export async function stagePingdomMove(env: Bindings, input: MoveInput, agentRef: string) {
 const clean = {...input, capture: withholdPingdomRequestValues(input.capture)}
 readMove(clean.capture)
 if (input.locations !== undefined && (!input.locations || typeof input.locations !== 'object' || Array.isArray(input.locations) || Object.values(input.locations).some(id => typeof id !== 'string'))) {
  fail('Locations must map region filters to installed runner IDs')
 }
 if (input.replace !== undefined && (!Array.isArray(input.replace) || input.replace.length > 500 || input.replace.some(id => !Number.isSafeInteger(id) || id < 1))) {
  fail('replace must list the Pingdom check IDs whose edits made here give way to Pingdom\'s settings')
 }
 const stageId = await sha256(JSON.stringify(canonical(clean)))
 const now = Date.now(), expiresAt = now + ttl
 // One move at a time. An undone one no longer stands in the way of the next.
 const complete = await env.DB.prepare('SELECT stage_id,agent_ref FROM pingdom_move_receipts WHERE singleton=1 AND undo_receipt IS NULL').first<{stage_id: string; agent_ref: string}>()
 if (complete) {
  if (complete.stage_id !== stageId || complete.agent_ref !== agentRef) fail('This installation already completed a Pingdom move')
  return {stageId, unchanged: true}
 }
 const ciphertext = await seal(await key(env), associatedData(stageId, agentRef), clean)
 await env.DB.batch([
  mutationGuard(env, 'NOT EXISTS(SELECT 1 FROM pingdom_move_receipts WHERE undo_receipt IS NULL)', []),
  mutationGuard(env, 'NOT EXISTS(SELECT 1 FROM pingdom_move_stage WHERE agent_ref<>? AND expires_at>?)', [agentRef, now]),
  ...firstRunnerStatements(env),
  env.DB.prepare(`INSERT INTO pingdom_move_stage VALUES(1,?,?,?,?)
   ON CONFLICT(singleton) DO UPDATE SET id=excluded.id,agent_ref=excluded.agent_ref,expires_at=excluded.expires_at,ciphertext=excluded.ciphertext`).bind(stageId, agentRef, expiresAt, ciphertext),
 ])
 return {stageId, expiresAt}
}

export async function stagedPingdomMove(env: Bindings, stageId: string, agentRef: string): Promise<MoveInput | null> {
 const row = await env.DB.prepare('SELECT ciphertext FROM pingdom_move_stage WHERE id=? AND agent_ref=? AND expires_at>?')
  .bind(stageId, agentRef, Date.now()).first<{ciphertext: string}>()
 return row ? await unseal(await key(env), associatedData(stageId, agentRef), row.ciphertext) : null
}
