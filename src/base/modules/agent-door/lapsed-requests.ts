import type { SavedApproval } from './approvals.ts'
import { appendEvents } from './events.ts'
import { classify, context, livePrincipal, sameFacts, summary } from './execution.ts'
import { dropFinishedPayloads } from './held-payload.ts'
import { preparedBy } from './people.ts'
import { savedPrincipal } from './principal.ts'
import { shownChanges, sinceAsked } from './request-reads.ts'
import { savedTool } from './resource-tool.ts'
import { retire } from './retired-refs.ts'
import { heldDigest } from './standing.ts'
import type { CallResult, Runtime } from './types.ts'

type Waiting = { id: string; saved: string; version: number }

/** Why a yes could no longer carry this request out, judged as the yes itself judges it (approval-execution.ts). Null: it still can,
 * or nothing can be said now, and it keeps waiting. A first send of a kind also depends on the owner, so only its records are compared. */
async function whyLapsed(rt: Runtime, saved: SavedApproval): Promise<{ code: 'revision_conflict' | 'approval_evidence_changed'; fields: Record<string, unknown> } | null> {
  const args = saved.args, tool = args && savedTool(rt, saved.tool, args)
  const principal = await livePrincipal(rt, savedPrincipal({ ...saved.principal, operationId: saved.principal.operationId ?? saved.decision_id, idempotencyKey: saved.key }, saved.door))
  if (!args || !tool || !principal) return null
  try {
    const ctx = context(rt, principal, saved.door, []), { lapsed } = await sinceAsked(tool, saved, args, ctx)
    if (lapsed) return { code: 'revision_conflict', fields: lapsed }
    if (saved.standing) return null
    const classes = await classify(tool, args, ctx), shown = { ...await summary(tool, args, ctx), ...(saved.evidence.company_policy ? { company_policy: saved.evidence.company_policy } : {}) }
    return sameFacts(saved.classes, classes) && await heldDigest(shown) === saved.summary_sha256 ? null : { code: 'approval_evidence_changed', fields: { ...shownChanges(saved, shown, classes) } }
  } catch {
    // The tool cannot say now. Reading a request, or asking for something else, does not depend on that: the yes itself will find out.
    return null
  }
}

/** Close a waiting request that a yes could no longer carry out, so that the owner and the agent both read why. A decision made at the
 * same moment wins. The answer is what the request ended with, or null while it still waits or is being decided. */
export async function closeLapsed(rt: Runtime, row: Waiting): Promise<CallResult | null> {
  const { db, origin } = rt.options, saved: SavedApproval = JSON.parse(row.saved), why = await whyLapsed(rt, saved)
  if (!why) return null
  // The trigger agent_door_approval_withdrawn ends the request and the saved call with this code and these fields.
  const fields = await retire(db, why.fields)
  const closed = await db.prepare(`UPDATE agent_door_approvals SET saved=json_set(saved,'$.result.fields',json(${fields.sql}),'$.withdrawn',?) WHERE id=? AND version=? AND state='pending'`)
    .bind(fields.value, why.code, row.id, row.version).run()
  const ended = await db.prepare("SELECT result FROM agent_door_approvals WHERE id=? AND version=? AND state='refused' AND json_extract(saved,'$.withdrawn')=?")
    .bind(row.id, row.version + 1, why.code).first<string>('result')
  if (!ended) return null
  // The same request read twice at once closes once, and is told once.
  if (!closed.meta.changes) return JSON.parse(ended)
  await dropFinishedPayloads(rt)
  await appendEvents(rt, [{ type: 'approval.decided', uri: `${origin}/agents/approvals/${row.id}`, actor: { kind: 'agent', ...preparedBy(saved.principal) },
    data: { decision_id: saved.decision_id, classes: saved.classes, decision: 'approval', state: 'refused', code: why.code } }], saved.decision_id)
  return JSON.parse(ended)
}

/** The agent asks again: its earlier requests for the same call, or for the same action on the same record, end first when they have
 * lapsed. One that a yes can still carry out is left for the owner, who alone knows whether the later one replaces it. */
export async function closeReplaced(rt: Runtime, next: SavedApproval): Promise<void> {
  const { nativeTarget: target } = next.summary, named = 'target' in next.summary ? next.summary.target?.id : undefined
  const { results } = await rt.options.db.prepare(`SELECT id,saved,version FROM agent_door_approvals WHERE state='pending' AND json_extract(saved,'$.tool')=?1
    AND json_extract(saved,'$.principal.agent.id')=?2 AND json_extract(saved,'$.principal.person.id')=?3
    AND (json_extract(saved,'$.args')=json(?4) OR (json_extract(saved,'$.summary.nativeTarget.kind')=?5 AND json_extract(saved,'$.summary.nativeTarget.id')=?6)
      OR (json_type(saved,'$.summary.nativeTarget') IS NULL AND json_extract(saved,'$.summary.target.id')=?7)) ORDER BY rowid DESC LIMIT 20`)
    .bind(next.tool, next.principal.agent.id, next.principal.person.id, JSON.stringify(next.args), target?.kind ?? null, target?.id ?? null, target ? null : named ?? null).all<Waiting>()
  for (const row of results) await closeLapsed(rt, row)
}
