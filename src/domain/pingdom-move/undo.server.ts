import {auditStatement, mutationGuard, type AuditActor} from '../audit.server.ts'
import {get, revisionStatements, type Bindings} from '../control.server.ts'
import {fail} from './capture.ts'
import {moveReceipt} from './move.server.ts'
import type {MoveStage} from './stage.server.ts'

// Undo stops the whole move: every check it brought in is paused, also one that was edited here since. Opening the alert
// route is such an edit, so by then most used checks are edited. Their settings, routes and evidence stay as they are, and
// the answer names them, so that whoever wants to keep one can resume it.
export async function undoPingdomMove(env: Bindings, stage: MoveStage, digest: string, actor: AuditActor) {
 const prior = await moveReceipt(env)
 if (!prior || prior.stage_id !== stage.id || prior.agent_ref !== stage.agentRef) return fail('Pingdom move not found')
 if (JSON.parse(prior.receipt).digest !== digest) return fail('Undo requires the applied digest')
 if (prior.undo_receipt) return {...JSON.parse(prior.undo_receipt), unchanged: true}
 const {revisions} = JSON.parse(prior.undo_state) as {revisions: {id: string; revision: number; route?: number}[]}
 const now = Date.now()
 const statements = [mutationGuard(env, 'EXISTS(SELECT 1 FROM pingdom_move_receipts WHERE stage_id=? AND agent_ref=? AND undo_receipt IS NULL)', [stage.id, stage.agentRef])]
 const outcomes: {monitorId: string; outcome: 'paused' | 'missing'; edited?: true}[] = []
 for (const {id, revision, route: moved = 1} of revisions) {
  const monitor = await get(env, id)
  if (!monitor) {
   outcomes.push({monitorId: id, outcome: 'missing'})
   continue
  }
  const route = await env.DB.prepare(`SELECT revision FROM alert_routes WHERE scope_kind='monitor' AND scope_value=?`).bind(id).first<number>('revision')
  if (monitor.definition.enabled) {
   statements.push(...(await revisionStatements(env, {...monitor.definition, enabled: false}, monitor, id, now, actor, {keepHeartbeatToken: true})).statements)
  } else {
   statements.push(mutationGuard(env, 'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?)', [id, monitor.revision]))
  }
  outcomes.push({monitorId: id, outcome: 'paused', ...(monitor.revision !== revision || route !== moved ? {edited: true as const} : {})})
 }
 const result = {digest, undoneAt: now, outcomes}
 statements.push(env.DB.prepare('UPDATE pingdom_move_receipts SET undo_receipt=? WHERE singleton=1').bind(JSON.stringify(result)),
  auditStatement(env, actor, 'pingdom_move_undo', 'import'))
 await env.DB.batch(statements)
 return result
}
