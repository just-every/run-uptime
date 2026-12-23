import { refused } from './answers.ts'
import type { ApprovalMark, SavedApproval } from './approvals.ts'
import type { AuditRow, Evidence } from './audit.ts'
import { companyDecision } from './company-policy.ts'
import { digest, readBinding } from './execution.ts'
import { matchesRef } from './people.ts'
import type { Decision } from './policy/decide.ts'
import { canonical, type PolicyDocument } from './policy/document.ts'
import { validateSchema } from './json-schema.ts'
import type { CallNotice, CallResult, ClassAndFacts, NativeTarget, Runtime, ToolContext, ToolDefinition } from './types.ts'

const changed = () => refused('approval_evidence_changed')
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b)

export async function fixedRead(tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext, target: NativeTarget | null) {
  if (!tool.fixedRead) return
  const proof = await tool.fixedRead(args, ctx)
  if (proof !== null) return readBinding(tool, ctx, target, proof)
}

/** Keep the execution's commitment in its private audit evidence. Bind the
 * entire persisted answer (including its receipt) to this run and approval. */
export function readResult(saved: SavedApproval, marks: ApprovalMark[], result: CallResult, row: AuditRow, evidence: Evidence) {
  const { readResult: _hash, ...decision } = evidence
  return digest(JSON.parse(JSON.stringify([saved, marks, result, row, decision])))
}

/** A matching requestState is only a locator, and the pipeline has matched the
 * saved digest to these arguments. Require both decisions, this
 * execution's charge and current native evidence even when there is room
 * for another call. Nothing here reserves or removes usage. */
export async function paidRead(rt: Runtime, tool: ToolDefinition, args: Record<string, unknown>, ctx: ToolContext,
  target: NativeTarget | null, classes: ClassAndFacts[], document: PolicyDocument, poll: AuditRow, saved: SavedApproval, result: CallResult) {
  const key = await fixedRead(tool, args, ctx, target)
  if (key !== saved.evidence.fixedRead) throw changed()
  if (!key) return
  const id = result.execution_id, approval = saved.result.approval?.id, hold = saved.decision_id
  if (!id || !approval || id === hold || saved.principal.source !== 'business' || saved.principal.operationId !== hold ||
      result.outcome !== 'done' || result.result === undefined || result.approval?.id !== approval ||
      result.receipt?.approval_id !== approval || result.receipt.decision_id !== hold || !result.receipt.id ||
      result.decision?.id !== hold || result.decision.disposition !== 'approval' || !same(result.decision, saved.result.decision) ||
      saved.revision !== poll.revision || !same(saved.evidence.document, document) || !same(saved.classes, classes) ||
      !same(saved.summary.nativeTarget, target)) throw changed()

  const day = new Date(rt.now()).toISOString().slice(0, 10)
  const query = rt.options.db.prepare(`SELECT h.row AS held,h.evidence AS original,e.row AS executed,e.evidence,
      a.approvals,u.at,u.classes FROM agent_door_approvals a
      JOIN agent_door_audit h ON h.id=? AND h.evidence IS NOT NULL
      JOIN agent_door_audit e ON e.id=? AND e.evidence IS NOT NULL
      JOIN agent_door_usage u ON u.decision_id=e.id AND u.agent=e.agent AND u.agent=h.agent
      WHERE a.id=? AND a.state='executed' AND a.saved=? AND a.result=?
        AND u.seed=? AND u.agent=? AND u.specialist IS ?`)
    .bind(hold, id, approval, JSON.stringify(saved), JSON.stringify(result), ctx.seed, ctx.agent.id, ctx.agent.specialist ?? null)
  const record = await query.first<{ held: string; original: string; executed: string; evidence: string; approvals: string; at: number; classes: string }>()
  if (!record || new Date(record.at).toISOString().slice(0, 10) !== day || !same(JSON.parse(record.classes), classes) ||
      !same(JSON.parse(record.original), saved.evidence)) throw changed()
  const pending: AuditRow = JSON.parse(record.held), execution: AuditRow = JSON.parse(record.executed)
  const evidence: Evidence = JSON.parse(record.evidence), marks: ApprovalMark[] = JSON.parse(record.approvals)
  if (pending.id !== hold || pending.outcome !== 'pending' || execution.id !== id || execution.outcome !== 'done' ||
      execution.decision_id !== hold || execution.at.slice(0, 10) !== day || evidence.fixedRead !== key ||
      evidence.readResult !== await readResult(saved, marks, result, execution, evidence)) throw changed()
  for (const row of [pending, execution]) {
    if (row.tombstone || row.operation_id !== hold || row.approval?.id !== approval || row.decision !== 'approval' ||
        row.revision !== poll.revision || row.tool !== tool.name || row.door !== ctx.door || !same(row.resource, target) ||
        row.sponsor.id !== ctx.person.id || row.role !== ctx.person.role || row.agent.id !== ctx.agent.id ||
        row.agent.specialist !== ctx.agent.specialist || row.client_id !== (ctx.clientId ?? null) || row.consent !== ctx.consent ||
        !same(row.scopes, ctx.scopes) || !same(row.classes, classes) || !same(row.rules, saved.evidence.rules)) throw changed()
  }
  for (const ref of saved.approvers) {
    const mark = marks.find(item => item.ref === ref)
    const person = mark && await rt.options.people.person(mark.person)
    if (!person || !await matchesRef(rt, person, ctx.person.id, ref)) throw changed()
  }
  return {
    fixedRead: id,
    async confirm(policy: Decision, authorize: () => Promise<void>) {
      if (await fixedRead(tool, args, ctx, target) !== key ||
          !same(await companyDecision(rt, tool.name, args, classes, target, policy, ctx), evidence.company_policy) ||
          !same(await query.first(), record)) throw changed()
      await authorize()
      if (new Date(rt.now()).toISOString().slice(0, 10) !== day) throw changed()
    },
  }
}

const LATER = 'This answer leaves out what was added after the approval it was given under. To see it, make the call again without requestState.'
type Fields = Record<string, unknown>
const object = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value)
const structured = (value: unknown) => value !== null && typeof value === 'object'
const identity = (value: unknown) => object(value) ? canonical(['id', 'uri', 'email'].map(key => value[key]).find(key => typeof key === 'string' || typeof key === 'number') ?? value) : canonical(value)
/** The structure a resource serves as JSON text. */
const embedded = (value: unknown) => {
  if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) return
  try { return JSON.parse(value) as unknown } catch { return undefined }
}

/** The approval named the records of the answer it was given for. An unfixed read is still made anew, so a record
 * that is gone stays gone and a field shows its present value, but a record that was not in that answer needs
 * its own approval. `known` is true inside a record that was there: its own words may have changed since.
 * Changed prose outside a record cannot be told apart from a new record, so it ends the approval. */
export function namedAnswer(tool: ToolDefinition, fresh: CallResult, original: CallResult): { result: CallResult; notice?: CallNotice } {
  let later = false
  const hold = (now: unknown, then: unknown, known: boolean): unknown => {
    if (Array.isArray(now)) {
      const before = new Map((Array.isArray(then) ? then : []).map(item => [identity(item), item]))
      const kept = now.filter(item => before.has(identity(item)))
      if (kept.length < now.length) later = true
      return kept.map(item => hold(item, before.get(identity(item)), known))
    }
    if (object(now)) {
      if (!object(then)) { later = true; return then ?? null }
      const named = (value: Fields) => value.id ?? value.email
      if (named(now) !== undefined || named(then) !== undefined) {
        if (identity(now) !== identity(then)) throw changed()
        known = true
      }
      return Object.fromEntries(Object.entries(now).flatMap(([key, value]) => {
        if (Object.hasOwn(then, key) || known && !structured(value)) return [[key, hold(value, then[key], known)]]
        later = true
        return []
      }))
    }
    if (known || typeof now !== 'string' || now === then) return now
    const text = embedded(now), before = embedded(then)
    if (text !== undefined && before !== undefined) return JSON.stringify(hold(text, before, false))
    // A cursor, date or state is one word and names nobody.
    if (/[\s@]/.test(now)) throw changed()
    return now
  }
  const wire = (value: unknown) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  const page = wire(fresh.result), before = wire(original.result)
  if (before === undefined) throw changed()
  const result = same(page, before) ? page : hold(page, before, false)
  if (!validateSchema(tool.outputSchema, result)) throw changed()
  const links = new Set(original.resources?.map(item => item.uri)), resources = fresh.resources?.filter(item => links.has(item.uri))
  if (resources && resources.length < fresh.resources!.length) later = true
  return { result: { ...original, ...fresh, result, resources }, ...(later ? { notice: { message: LATER, arguments: [] } } : {}) }
}

/** Compare exactly what will go on the wire, independently of the stored
 * answer. Keep only the fresh projection, even if it has no optional fields. */
export function verifiedPage(fresh: CallResult, original: CallResult): CallResult {
  const projection = ({ result, resources, untrusted }: CallResult) => JSON.parse(JSON.stringify({ result, resources, untrusted }))
  const page = projection(fresh)
  if (!same(page, projection(original))) throw changed()
  return { outcome: 'done', decision: fresh.decision, ...page, receipt: original.receipt, approval: original.approval }
}
