import {auditStatement, mutationGuard, type AuditActor} from '../audit.server.ts'
import {revisionStatements, type Bindings} from '../control.server.ts'
import {joinedReads} from '../joined-reads.ts'
import {fail} from './capture.ts'
import {moveReceipt, savedChecks} from './move.server.ts'
import type {MoveStage} from './stage.server.ts'

/** What an undo means for the owner, in words. */
function undoNotice(edited: string[]) {
 const named = edited.slice(0, 20).map(name => `"${name}"`).join(', ') + (edited.length > 20 ? ` and ${edited.length - 20} more` : '')
 return `Every check the Pingdom move brought in is paused, so none of them runs or alerts. ${edited.length
  ? `That includes ${edited.length === 1 ? 'one check' : edited.length + ' checks'} you changed in Uptime since the move: ${named}. ${edited.length === 1 ? 'It keeps' : 'They keep'} your changes.`
  : 'None was changed in Uptime since the move.'} Contacts, alert lists and history stay. Resume a check to keep it running.`
}

/** For whoever approves an undo: the checks changed since the move, which stop too. */
export async function editedSinceMove(env: Bindings) {
 const {results} = await env.DB.prepare(`SELECT json_extract(m.definition,'$.name') AS name FROM pingdom_move_receipts p JOIN json_each(p.undo_state,'$.revisions') moved
  JOIN monitors m ON m.id=json_extract(moved.value,'$.id') LEFT JOIN alert_routes r ON r.scope_kind='monitor' AND r.scope_value=m.id
  WHERE p.undo_receipt IS NULL AND (m.revision<>json_extract(moved.value,'$.revision') OR r.revision IS NOT COALESCE(json_extract(moved.value,'$.route'),1)) ORDER BY moved.key`).all<{name: string}>()
 return results.map(row => row.name)
}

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
 const reads = {...env, DB: joinedReads(env.DB)}
 const [saved, routes] = await Promise.all([savedChecks(reads, revisions.map(r => r.id)),
  reads.DB.prepare(`SELECT scope_value AS id,revision FROM alert_routes WHERE scope_kind='monitor'`).all<{id: string; revision: number}>()])
 const routeOf = new Map(routes.results.map(row => [row.id, row.revision]))
 for (const {id, revision, route: moved = 1} of revisions) {
  const {old: monitor, started} = saved.get(id) ?? {}
  if (!monitor) {
   outcomes.push({monitorId: id, outcome: 'missing'})
   continue
  }
  if (monitor.definition.enabled) {
   statements.push(...(await revisionStatements(env, {...monitor.definition, enabled: false}, monitor, id, now, actor, {keepHeartbeatToken: true, started})).statements)
  } else {
   statements.push(mutationGuard(env, 'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?)', [id, monitor.revision]))
  }
  outcomes.push({monitorId: id, outcome: 'paused', ...(monitor.revision !== revision || routeOf.get(id) !== moved ? {edited: true as const} : {})})
 }
 const result = {digest, undoneAt: now, outcomes, notice: undoNotice(outcomes.flatMap(({monitorId, edited}) => edited ? [String(saved.get(monitorId)!.old.definition.name)] : []))}
 statements.push(env.DB.prepare('UPDATE pingdom_move_receipts SET undo_receipt=? WHERE singleton=1').bind(JSON.stringify(result)),
  auditStatement(env, actor, 'pingdom_move_undo', 'import'))
 await env.DB.batch(statements)
 return result
}
