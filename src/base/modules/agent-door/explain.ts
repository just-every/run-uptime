import { answerFor, type DoorCode } from './answers.ts'
import { againFrom } from './errors.ts'
import { actionName, approverNames } from './page-words.ts'
import type { CallResult, Runtime } from './types.ts'

/** The words every refused or held answer carries: `{code, message, next}`. */
export type Said = { code: string; message?: string; next?: string }

/** A door refusal raised outside a tool run (transport, read guard): its words and fields. */
export function said(rt: Runtime, code: DoorCode, fields: Record<string, unknown> = {}): Said & Record<string, unknown> {
  return { code, ...answerFor(code, { ...fields, origin: rt.options.origin }, rt.options.answers), ...fields }
}

/** What a refused or held call result tells the agent, from the seed's table, then the door's. */
export async function explain(rt: Runtime, result: CallResult): Promise<Said | null> {
  if (result.outcome === 'done') return null
  if (result.outcome === 'pending') {
    const row = await rt.options.db.prepare('SELECT saved FROM agent_door_approvals WHERE id=?').bind(result.approval!.id).first<{ saved: string }>()
    const saved = JSON.parse(row!.saved) as { tool: string; approvers: string[]; standing?: object; returned?: object }
    const answer = answerFor('approval_required', { url: result.approval!.url, expires_at: result.approval!.expires_at, requestState: result.requestState,
      approvers: await approverNames(rt, saved.approvers), action: actionName(rt, saved.tool),
      ...(result.business_request ? { business_tool: result.business_request.tool } : {}),
      ...(saved.returned ? { returned: saved.returned } : {}),
      ...(saved.standing && !rt.tools.find(tool => tool.name === saved.tool)?.standing?.once ? { first: true } : {}) }, rt.options.answers)!
    return { code: 'approval_required', ...answer }
  }
  const code = result.code!
  const answer = answerFor(code, { ...result.fields, origin: rt.options.origin, decision_id: result.decision?.id }, rt.options.answers)
  const message = result.message ?? answer?.message, next = typeof result.fields?.next === 'string' ? result.fields.next : answer?.next ?? refusedNext(result)
  return { code, ...(message === undefined ? {} : { message }), ...(next === undefined ? {} : { next }) }
}
/** What comes next after a tool's own refusal that does not say it. */
function refusedNext(result: CallResult): string | undefined {
  if (result.approval) return 'This request is closed. If the reason no longer holds and the work is still wanted, call again with a new idempotency_key: a person is asked again.'
  const again = againFrom(result.fields)
  const waits = result.fields?.approval as CallResult['approval']
  if (again !== undefined && waits) return `Your request still waits for a person at ${waits.url}. This ends by itself: a yes can work ${again ? `from ${again}` : 'later'}. Tell the person you work for why, keep the idempotency_key and do not start another action.`
  if (again !== undefined) return `This ends by itself. Make the same call again ${again ? `from ${again}` : 'later'}, with the same arguments and idempotency_key.`
}
