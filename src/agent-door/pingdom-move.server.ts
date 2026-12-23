import {fenceCaptureWrites} from '../domain/disposable-transfer-write.server.ts'
import {joinedReads} from '../domain/joined-reads.ts'
import {authenticate} from '../base/modules/agent-door/credentials.ts'
import {admit} from '../base/modules/agent-door/admission.ts'
import {usage, usageToday} from '../base/modules/agent-door/audit.ts'
import {policyRefusal, policyState} from '../base/modules/agent-door/policy-store.ts'
import {decide} from '../base/modules/agent-door/policy/decide.ts'
import {revoked} from '../base/modules/agent-door/execution.ts'
import {createAgentDoor, type AgentDoorOptions, type ClassId, type ToolContext, type ToolDefinition} from '../base/modules/agent-door/index.ts'
import {importsClosed, importSwitch} from '../base/modules/owner-claim/import-switch.mjs'
import {ToolRefusal, isRefusal} from './refusal.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {agentActorRef} from '../domain/agent-actor.ts'
import type {Bindings} from '../domain/control.server.ts'
import {moveStageOwner, stagedPingdomMove, stagePingdomMove, STAGE_BYTES, type MoveInput} from '../domain/pingdom-move/stage.server.ts'
import {moveReceipt, pingdomMove} from '../domain/pingdom-move/move.server.ts'
import {editedSinceMove, undoPingdomMove} from '../domain/pingdom-move/undo.server.ts'
import {authority} from './authority.server.ts'
import {boundedRequest} from './bounded-body.server.ts'
import {delegation} from './work.server.ts'
import {DOOR_KEY} from '../domain/business-import/context.server.ts'

export const PINGDOM_MOVE_PATH = '/api/rer/pingdom-move/'
const businessRunning = 'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0)'
// A Pingdom move is an import: it needs its own scope and the import switch open, rechecked at every write.
// Undo brings nothing in (it pauses imported checks), so it keeps the scope but not the switch.
// Operating Uptime (uptime:operate) never reaches it, so a Business may issue that with imports off.
const IMPORT_SCOPE = 'uptime:import'
const switchOf = (env: Bindings) => ({key: DOOR_KEY, setting: env.RER_IMPORT_DOOR})
/** The predicate every write of a move holds: a running Business and, for what brings records in, the switch. */
async function writable(env: Bindings, imports: boolean) {
 if (!imports) return {sql: businessRunning, params: []}
 const {open} = await importSwitch(env.DB, switchOf(env))
 return {sql: `${businessRunning} AND (${open.sql})`, params: open.params ?? []}
}

// The move admits the same Business identity and evaluates the same
// policy as the other agent operations. Source bytes stay out of approval and replay storage.
export async function pingdomMoveResponse(env: Bindings, request: Request, options: AgentDoorOptions) {
 const respond = (data: object, status = 200) => Response.json(data, {status, headers: {'cache-control': 'no-store'}})
 const url = new URL(request.url), step = url.pathname.slice(PINGDOM_MOVE_PATH.length)
 if (!['stage','preview','apply','undo'].includes(step) || url.search) return respond({error: 'not_found'}, 404)
 if (request.method !== 'POST') return respond({error: 'method_not_allowed'}, 405)
 const origin = request.headers.get('origin')
 if ((origin && origin !== options.origin) || request.headers.get('sec-fetch-site') === 'cross-site') return respond({error: 'origin_refused'}, 403)
 if (request.headers.get('content-type') !== 'application/json') return respond({error: 'json_required'}, 415)
 const rt = {options, tools: options.tools, now: Date.now}
 const state = await policyState(rt), principal = await authenticate(options, request, state.business, state)
 if (!principal || principal.source !== 'business' || revoked(state, principal)) return respond({error: 'business_agent_required'}, 401)
 if (!principal.scopes.includes(IMPORT_SCOPE)) return respond({error: 'insufficient_scope'}, 403)
 const closed = step === 'undo' ? null : await importsClosed(env.DB, {...switchOf(env), app: options.name, origin: options.origin})
 if (closed) return respond({error: closed.code, message: closed.message, next: closed.next}, 403)
 if(step==='stage')env=await fenceCaptureWrites(env)
 const bounded = await boundedRequest(request, step === 'stage' ? STAGE_BYTES : 4096)
 if (!bounded) return respond({error: 'payload_too_large'}, 413)
 let body
 try { body = await bounded.json() } catch { return respond({error: 'invalid_json'}, 400) }
 if (!body || Array.isArray(body) || typeof body !== 'object') return respond({error: 'invalid_upload'}, 400)
 if (step !== 'stage') {
  const accepted = step === 'preview' ? ['stage_id'] : ['stage_id','digest','idempotency_key']
  if (Object.keys(body).some(key => !accepted.includes(key))) return respond({error: 'invalid_arguments'}, 400)
  const result = await createAgentDoor(options).invoke('uptime.pingdom.'+step, body as Record<string, unknown>, principal)
  if (result.outcome === 'done') return respond(result.result as object)
  return respond({error: result.code ?? 'approval_required', ...result.fields, ...(result.approval ? {approval: result.approval} : {})}, 409)
 }
 const refusal = policyRefusal(rt, state, ['standard'])
 if (refusal) return respond({error: refusal.code}, 403)
 const sums = await usage(rt, state.document!, principal)
 const decision = decide({document: state.document!, revision: state.revision,
  call: {seed: options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id, classes: [{class: 'standard', facts: {measure: 1}}]}, usageToday: usageToday(sums)})
 if (decision.result !== 'autonomous' && decision.result !== 'review') return respond({error: decision.result === 'approval' ? 'approval_required' : 'policy_blocked'}, 403)
 const access = await authority(env, principal, 'import', [], undefined, true).catch(() => null)
 if (!access || access.kind !== 'agent') return respond({error: 'native_permission_required'}, 403)
 const capacity = await admit(rt, principal)
 if (capacity !== null) return respond({error: capacity === 'revoked' ? 'business_agent_required' : 'rate_limited'}, capacity === 'revoked' ? 401 : 429)
 if (!Object.hasOwn(body, 'capture') || Object.keys(body).some(key => !['capture', 'locations', 'replace'].includes(key))) {
  return respond({error: 'invalid_upload'}, 400)
 }
 const open = await writable(env, true)
 const db = authorizedDatabase(env, access, () => [mutationGuard(env, `${open.sql}
  AND EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND local_paused=0 AND json_extract(envelope,'$.seq')=? AND json_extract(envelope,'$.exp')*1000>?)
  AND EXISTS(SELECT 1 FROM agent_door_agents WHERE id=? AND sponsor=? AND revoked=0)`, [...open.params, state.seq, Date.now(), principal.agent.id, principal.person.id])])
 try { return respond(await stagePingdomMove({...env, DB: db}, body as MoveInput, await moveStageOwner(principal))) }
 catch (error) {
  return error instanceof Error && 'status' in error && error.status === 400 ? respond({error: error.message}, 400) : respond({error: 'stage_conflict'}, 409)
 }
}

const operations = [
 {name: 'preview', title: 'Preview a staged Pingdom company move', classes: ['standard']},
 {name: 'apply', title: 'Apply a staged Pingdom company move with alerts held', classes: ['live', 'external']},
 {name: 'undo', title: 'Pause every check the Pingdom move brought in, also those edited in Uptime since. Edits, alert lists and history stay', classes: ['live']},
] satisfies {name: string; title: string; classes: ClassId[]}[]

export function pingdomMoveTools(env: Bindings): ToolDefinition[] {
 return operations.map(({name, title, classes}) => {
  const readOnly = name === 'preview', hex = {type: 'string', pattern: '^[a-f0-9]{64}$'}
  const args = {stage_id: hex, ...(readOnly ? {} : {digest: hex})}
  return {
   name: `uptime.pingdom.${name}`, title, description: title, scope: IMPORT_SCOPE, readOnly, exposure: 'invoke',
   inputSchema: {type: 'object', properties: args, required: Object.keys(args), additionalProperties: false},
   outputSchema: {type: 'object'}, classes, clauses: ['MIGRATE-002'], untrusted: true, ...(name === 'apply' ? {imports: true as const} : {}),
   summary: async () => {
    const edited = name === 'undo' ? await editedSinceMove(env) : []
    return {target: {name: 'Pingdom company move'}, items: [title, ...(edited.length ? [`Edited in Uptime since the move, and stopped too (${edited.length}):`, ...edited.slice(0, 20)] : [])]}
   },
   async classify(input, context, completed) {
    await authority(env, context, 'import', [], undefined, true)
    if (completed) return [...completed]
    const stage = await stageFor(input, context)
    const plan = await previewOrReplay(env, stage, readOnly ? undefined : String(input.digest))
    return classes.map(value => ({class: value, facts: {...(value === 'external' ? {counterparty: 'public'} : value === 'live' ? {service: 'monitoring'} : {}),
     measure: value === 'standard' ? 1 : plan.counts.activeChecks}}))
   },
   async run(input, context) {
    // A held native invocation can resume through the approval endpoint.
    // Recheck the external Business admission there and at the write itself.
    if (!await env.DB.prepare(`SELECT ${businessRunning} AS running`).first<number>('running')) throw new ToolRefusal('sponsor_unavailable')
    const access = await authority(env, context, 'import', [], undefined, true)
    const stage = await stageFor(input, context), fence = await writable(env, name !== 'undo')
    const live = {...env, DB: authorizedDatabase(env, access, () => [mutationGuard(env, fence.sql, fence.params)])}
    const actor = {kind: 'feature' as const, ref: agentActorRef(context.agent.id), delegation: delegation(context)}
    const digest = readOnly ? undefined : String(input.digest)
    try {
     if (name === 'undo') return {result: await undoPingdomMove(live, stage, digest!, actor)}
     const {receipt, prior, source} = await standing(live, stage)
     if (prior) return {result: await previewOrReplay(live, stage, digest)}
     if (!source) throw new ToolRefusal('stage_not_found')
     return {result: await pingdomMove(live, {...source, digest}, actor, !readOnly, stage, receipt)}
    } catch (error) { return moveRefusal(error) }
   },
  }
 })
}

async function stageFor(input: Record<string, unknown>, context: ToolContext) {
 return {id: String(input.stage_id), agentRef: await moveStageOwner(context)}
}
// The move this stage stands for: the applied one, or, once that is undone, the capture staged since. Without a new
// stage an undone move keeps answering as undone, so a late replay brings nothing back.
async function standing(env: Bindings, stage: {id: string; agentRef: string}) {
 const reads = {...env, DB: joinedReads(env.DB)}
 const [receipt, staged] = await Promise.all([moveReceipt(reads), stagedPingdomMove(reads, stage.id, stage.agentRef)])
 const source = receipt && !receipt.undo_receipt ? null : staged
 return {receipt, prior: source ? null : receipt, source}
}
async function previewOrReplay(env: Bindings, stage: {id: string; agentRef: string}, digest?: string) {
 try {
  const {receipt: last, prior, source} = await standing(env, stage)
  if (prior) {
   if (prior.stage_id !== stage.id || prior.agent_ref !== stage.agentRef) throw new ToolRefusal('stage_not_found')
   const receipt = JSON.parse(prior.receipt)
   if (digest !== undefined && digest !== receipt.digest) throw new ToolRefusal('stale_preview')
   return {...receipt, unchanged: true, undone: Boolean(prior.undo_receipt)}
  }
  if (!source) throw new ToolRefusal('stage_not_found')
  const plan = await pingdomMove(env, source, {kind: 'feature', ref: 'pingdom-preview'}, false, stage, last)
  if (digest !== undefined && digest !== plan.digest) throw new ToolRefusal('stale_preview')
  return plan
 } catch (error) { return moveRefusal(error) }
}
function moveRefusal(error: unknown): never {
 if (isRefusal(error)) throw error
 if (error instanceof Error && 'status' in error && error.status === 400) {
  throw new ToolRefusal('pingdom_move_refused', error.message, {reason: error.message})
 }
 throw new ToolRefusal('pingdom_move_conflict')
}
