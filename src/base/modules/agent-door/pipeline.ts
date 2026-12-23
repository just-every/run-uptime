import {committedResult} from '../../../agent-door/committed-result.server.ts'
import { captureFence, erasedReplay, erasedResult, expireReplayCalls } from './erasure.ts'
import { offers } from './capabilities.mjs'
import type { CallNotice, CallResult, DecisionMeta, Principal, Runtime, ToolContext } from './types.ts'
import { audit, briefly, cappedRules, countsTowardDailyLimit, keptNames, newAudit, recordDecision, outcomeRow, recoverAudit, rulesFor, usage, usageToday, type Evidence, type AuditRow } from './audit.ts'
import { policyRefusal, policyState, setupUrl } from './policy-store.ts'
import { classify, context, digest, runTool, saveCall, selfEscalation, summary, revoked, livePrincipal } from './execution.ts'
import { decide } from './policy/decide.ts'
import { companyDecision, holdDecision, restrictDecision, STANDING_RULE } from './company-policy.ts'
import { canonical } from './policy/document.ts'
import { durationSeconds } from './policy/document.ts'
import { validateSchema } from './json-schema.ts'
import { ignoredArguments, invalidArguments, undeclaredArguments } from './arguments.ts'
import { againFrom, ToolRefusal } from './errors.ts'
import { businessHold, checkApproval } from './saved-authority.ts'
import { openApproval, approvalReplay, type SavedApproval } from './approvals.ts'
import { argumentBytes, HELD_ARGUMENT_BYTES, waitingLimit } from './held-payload.ts'
import { requestReads } from './request-reads.ts'
import { openReview } from './reviews.ts'
import { appendEvents } from './events.ts'
import { acquireDecision, releaseDecision, startExecution, startPending } from './counting.ts'
import { preparedBy } from './people.ts'
import type { ToolDefinition } from './types.ts'
import { nativeTarget } from './target.ts'
import { nativeProof } from './native-proof.ts'
import { hasToolScope, narrowPrincipal } from './principal.ts'
import { continuationItem, operationKey, resumeOperation, UnfinishedOperation } from './operation.ts'
import { auditUnfinishedContinuation } from './continuation-audit.ts'
import { fixedRead, namedAnswer, paidRead, verifiedPage } from './fixed-read.ts'
import { activeStanding, asGuard, callKind, heldDigest, kindOf, standingApplies, standingGuard, standingOwner, STANDING_WITHDRAWN, type StandingKind, type StandingRow } from './standing.ts'

export interface PipelineAnswer { result: CallResult; status?: number; scope?: string }
export async function callTool(rt: Runtime, name: string, input: unknown, principal: Principal, door: ToolContext['door'], trace?: unknown, resourceTool?: ToolDefinition, requestState?: unknown, proofReference?: unknown, operationId?: string): Promise<PipelineAnswer> {
  await expireReplayCalls(rt)
  const row = newAudit(rt, principal, name, door, trace)
  if (operationId !== undefined) row.operation_id = operationId
  if (name === 'resources/read') row.resource = briefly(String((input as { uri: string }).uri), 2048)
  let claimKey: string | null = null
  let confirmRead: (() => Promise<void>) | undefined
  // The tool this call reached, for what the catch below says about its words.
  let reached: ToolDefinition | undefined
  let notice: CallNotice | undefined, waits: CallResult | undefined
  let evidence: Evidence | undefined, owned = false, effected = false, locked = false, privateRefusal = false
  let result: CallResult = { outcome: 'refused', decision: null }, status: number | undefined, scope: string | undefined
  // A return inside the try already holds this object when the final checks run.
  const replaceResult = (replacement: CallResult) => {
    for (const key of Object.keys(result)) delete (result as unknown as Record<string, unknown>)[key]
    Object.assign(result, replacement)
  }
  const refuse = (code: string, fields?: Record<string, unknown>, message?: string) => { result = { ...result, outcome: 'refused', code, fields, message }; return { result, status, scope } }
  try {
    const optional = name === `${rt.options.seed}.events.list` ? 'events' : name === 'resources/read' ? 'resources' : null
    if (optional && !offers(rt.options.capabilities, optional)) return refuse('capability_not_declared', { capability: optional })
    const tool = resourceTool ?? rt.tools.find(tool => tool.name === name && (door !== 'mcp' || tool.exposure !== 'invoke'))
    if (!tool) { status = 400; return refuse('tool_not_found', { name: briefly(name) }) }
    reached = tool
    if (tool.authority === 'none') row.authority = 'none'
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : null
    const properties = tool.inputSchema.properties ?? {}
    const declared = Object.fromEntries(Object.entries(raw ?? {}).filter(([key]) => Object.hasOwn(properties, key)))
    const ignored = Object.keys(raw ?? {}).filter(key => !Object.hasOwn(properties, key)).sort()
    row.ignored_arguments = keptNames(ignored)
    const key = !tool.readOnly && typeof raw?.idempotency_key === 'string' && raw.idempotency_key.length > 0 && raw.idempotency_key.length <= 200 && !raw.idempotency_key.includes('\0') ? raw.idempotency_key : null
    if (key !== null) {
      const erased = await erasedReplay(rt, principal.agent.id, key, operationId)
      if (erased) {
        privateRefusal = true
        const current = await narrowPrincipal(rt, principal), state = await policyState(rt)
        if (!hasToolScope(current, tool)) { status = 403; scope = tool.scope; return refuse('insufficient_scope', { scope: tool.scope }) }
        const agent = await rt.options.db.prepare('SELECT revoked,sponsor FROM agent_door_agents WHERE id=?').bind(principal.agent.id).first<{ revoked: number; sponsor: string }>()
        if (revoked(state, principal) || agent?.revoked || agent && agent.sponsor !== current.person.id) { status = 401; return refuse('unauthenticated') }
        const refusal = policyRefusal(rt, state, tool.classes)
        if (refusal) return refuse(refusal.code, refusal.fields)
        return { result: erased }
      }
    }
    try { await captureFence(rt, name, declared, context(rt, principal, door, [])) }
    catch (cause) {
      if (cause instanceof ToolRefusal && cause.code === 'subject_erasure_in_progress') {
        privateRefusal = true; status = 409; return refuse(cause.code, cause.details, cause.message)
      }
      throw cause
    }
    row.idempotency_key = key
    let operation: Awaited<ReturnType<typeof resumeOperation>> | undefined
    try { operation = operationId === undefined ? undefined : await resumeOperation(rt, operationId, principal, key) }
    catch (cause) {
      if (cause instanceof UnfinishedOperation) evidence = await auditUnfinishedContinuation(rt, row, tool, declared, principal, door)
      throw cause
    }
    const approvers = operation?.approvers ?? []
    principal = operation?.principal ?? principal
    const current = await narrowPrincipal(rt, principal)
    if (operationId !== undefined && principal.scopes.some(scope => !current.scopes.includes(scope))) return refuse('insufficient_scope', { scope: principal.scopes.filter(scope => !current.scopes.includes(scope)).join(' ') })
    principal = { ...current, operationId: row.operation_id, idempotencyKey: key }
    row.scopes = [...principal.scopes]
    if (!hasToolScope(principal, tool)) { status = 403; scope = tool.scope; return refuse('insufficient_scope', { scope: tool.scope }) }
    let state = await policyState(rt)
    row.revision = state.revision
    if (principal.consent && state.revoked.consents.includes(principal.consent)) { if (door === 'mcp') { status = 401; return refuse('unauthenticated') }; return refuse('consent_revoked') }
    const agent = await rt.options.db.prepare('SELECT revoked,sponsor FROM agent_door_agents WHERE id=?').bind(principal.agent.id).first<{ revoked: number; sponsor: string }>()
    if (revoked(state, principal) || agent?.revoked || agent && agent.sponsor !== principal.person.id) { status = 401; return refuse('unauthenticated') }
    const { idempotency_key: _key, expected_revision: expected, ...args } = declared
    const validInput = raw && validateSchema(tool.inputSchema, declared)
    const refusal = policyRefusal(rt, state, tool.classes)
    if (refusal) {
      const ctx = context(rt, principal, door, [], approvers)
      const disposition = { agents_paused: 'paused', policy_unset: 'unset', policy_unavailable: 'unavailable' }[refusal.code] ?? 'none'
      let classes: Awaited<ReturnType<typeof classify>> = []
      // Under Pause no tool code runs. The record names the tool, its agent and person, and no computed facts.
      if (validInput && refusal.code !== 'agents_paused') try {
        const target = await nativeTarget(tool, args, ctx)
        if (name !== 'resources/read') row.resource = target
        classes = await classify(tool, args, ctx)
      } catch (cause) {
        if (!(cause instanceof ToolRefusal)) throw cause
        row.classification_refusal = cause.code
      }
      result.decision = { id: row.id, disposition, revision: state.revision, classes: classes.map(item => ({ ...item, rule: null, do: disposition })) }
      return refuse(refusal.code, refusal.fields)
    }
    // Argument detail starts here, after access, Pause, Stop and an unavailable policy have had their answer.
    // An embedded caller's undefined value was never sent.
    const undeclared = ignored.filter(key => raw![key] !== undefined)
    if (undeclared.length) notice = ignoredArguments(tool, undeclared)
    const refuseUndeclared = (code: string, names: string[]) => { notice = undefined; return refuse(code, undeclaredArguments(tool, names)) }
    if (tool.continuationItem && !validInput) return refuse('invalid_arguments', invalidArguments(tool, input, declared))
    const item = await continuationItem(tool, args, context(rt, principal, door, [], approvers), operationId)
    principal = { ...principal, continuationItemId: item }
    if (item !== undefined) row.continuation_item_id = item
    claimKey = key === null ? null : operationId === undefined ? key : operationKey(operationId, name, key, item)
    let ctx = context(rt, principal, door, [], approvers)
    if (!tool.readOnly && !key) return refuse('idempotency_key_required', validInput ? undefined : invalidArguments(tool, input, declared))
    if (tool.widens === false && ignored.length) return refuseUndeclared('invalid_arguments', ignored)
    if (tool.authority === 'none' && ignored.length) return refuseUndeclared('undeclared_arguments', ignored)
    let recovered:Awaited<ReturnType<typeof committedResult>>=null
    let previous: { outcome: string | null; decision_id: string } | undefined
    const requestDigest = await digest({ name, arguments: declared, ...(principal.clientId === undefined ? {} : { client_id: principal.clientId }) })
    let approvedRead: SavedApproval | undefined
    if (tool.readOnly && requestState !== undefined) {
      if (typeof requestState !== 'string') return refuse('invalid_arguments', { field: 'requestState', reason: 'invalid' })
      const pending = await rt.options.db.prepare("SELECT saved FROM agent_door_approvals WHERE json_extract(saved,'$.result.requestState')=?").bind(requestState).first<{ saved: string }>()
      const saved = pending ? JSON.parse(pending.saved) : null
      if (!saved || saved.principal.person.id !== principal.person.id || saved.principal.agent.id !== principal.agent.id || saved.tool !== name || saved.digest !== requestDigest) return refuse('invalid_arguments', { field: 'requestState', reason: 'not this call\'s' })
      approvedRead = saved
      previous = { outcome: JSON.stringify(saved.result), decision_id: saved.decision_id }
    }
    if (key !== null) {
      const saved = await rt.options.db.prepare('SELECT digest,outcome,decision_id,created_at,expires_at FROM agent_door_calls WHERE agent=? AND key=?').bind(principal.agent.id, claimKey).first<{ digest: string; outcome: string | null; decision_id: string; created_at:number; expires_at: number | null }>()
      // Clean-up goes in bounded steps, so this key's own call can be past its horizon and still here.
      if (saved && saved.expires_at !== null && saved.expires_at <= rt.now())
        await rt.options.db.prepare('DELETE FROM agent_door_calls WHERE agent=? AND key=? AND expires_at<=?').bind(principal.agent.id, claimKey, rt.now()).run()
      else if (saved) {
        if (saved.digest !== requestDigest) return refuse('idempotency_conflict')
        if(tool.committedResult && validInput)recovered=await committedResult(rt,tool,args,ctx,saved)
        if (!saved.outcome&&!recovered) return refuse('call_in_progress')
        previous = recovered?{...saved,outcome:JSON.stringify(recovered.result)}:saved
      }
    }
    if (!validInput) return refuse('invalid_arguments', invalidArguments(tool, input, declared))
    const cached = recovered?.result ?? (previous?.outcome ? await approvalReplay(rt, JSON.parse(previous.outcome)) : undefined)
    if (cached?.code === 'subject_erased') { row.replay_of = previous!.decision_id; return refuse('subject_erased') }
    if (cached?.outcome === 'pending') waits = cached
    // A successful read replay performs a new native read. The polling
    // credential cannot supply authority missing from the original hold.
    const reread = approvedRead && cached?.outcome === 'done'
      ? { id: approvedRead.result.approval!.id, saved: approvedRead, seq: state.seq, revision: state.revision, reread: true } : undefined
    if (reread && businessHold(reread.saved)) {
      await checkApproval(rt, reread)
      const original = reread.saved.principal
      if (principal.source !== 'business') return refuse('approval_authority_lost')
      const lost = original.scopes.filter(scope => !principal.scopes.includes(scope))
      if (lost.length) return refuse('insufficient_scope', { scope: lost.join(' ') })
      // The bearer that asked is usually gone by now and the next one has its own consent. The read stays bound to the original's.
      principal = { ...principal, scopes: [...original.scopes], consent: original.consent }
      row.scopes = [...principal.scopes]
      ctx = context(rt, principal, door, [], approvers)
    }
    // Completed mutations retain their effect evidence after preparation is
    // consumed. Native classification must still admit the current sponsor.
    const completed = !tool.readOnly && cached?.outcome === 'done'
    let original: AuditRow | undefined
    if (completed) {
      const saved = await rt.options.db.prepare('SELECT row FROM agent_door_audit WHERE id=?').bind(previous!.decision_id).first<{ row: string }>()
      if (!saved) throw new Error('audit_missing')
      original = JSON.parse(saved.row)
      if (original?.id !== previous!.decision_id) throw new Error('audit_mismatch')
    }
    const target = completed ? null : await nativeTarget(tool, args, ctx)
    if (name !== 'resources/read') row.resource = original?.resource ?? target
    if (!previous && tool.revision && expected !== undefined) {
      const current = await tool.revision(args, ctx)
      if (expected !== current) return refuse('revision_conflict', { current_revision: current })
    }
    const authority = !completed && typeof tool.authority === 'function' ? await tool.authority(args, ctx) : null
    if (tool.widens === false && authority?.widens) return refuse('narrowing_contract_violation')
    if (selfEscalation(authority, principal)) {
      result.decision = { id: row.id, disposition: 'self_escalation', revision: state.revision, classes: [] }
      return refuse('self_escalation')
    }
    const currentClasses = await classify(tool, args, ctx, original?.classes)
    let classes = original?.classes ?? currentClasses
    const policyDecision = (sums: Record<string, number>) => decide({ document: state.document, revision: state.revision,
      call: { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id, classes }, usageToday: usageToday(sums) })
    // A native item identity and the operation-scoped key protect this one effect.
    // Any daily total it could contribute to, or a held/replayed call, still takes the lease.
    const itemDecision = door === 'embedded' && item !== undefined && claimKey !== null && !previous && !rt.options.companyPolicy && !tool.standing
      && !countsTowardDailyLimit(rt, state.document!, principal, classes)
      ? policyDecision({}) : undefined
    const admission = itemDecision?.result === 'autonomous' ? 'independent' : await acquireDecision(rt, row.id)
    if (!admission) return refuse('decision_busy')
    locked = admission !== 'independent'
    if (admission === 'waited') {
      // Keep the early refusal/target order above. Waiting has acquired nothing
      // until now: refresh admission evidence, without replaying native targets,
      // continuation resolvers, or an action that may already have committed.
      const current = await livePrincipal(rt, principal)
      state = await policyState(rt)
      row.revision = state.revision
      if (principal.consent && state.revoked.consents.includes(principal.consent)) {
        if (door === 'mcp') { status = 401; return refuse('unauthenticated') }
        return refuse('consent_revoked')
      }
      const agent = await rt.options.db.prepare('SELECT revoked,sponsor FROM agent_door_agents WHERE id=?').bind(principal.agent.id).first<{ revoked: number; sponsor: string }>()
      if (revoked(state, principal) || agent?.revoked || agent && agent.sponsor !== principal.person.id) { status = 401; return refuse('unauthenticated') }
      if (!current) return refuse('sponsor_unavailable')
      if (operationId !== undefined && principal.scopes.some(scope => !current.scopes.includes(scope))) return refuse('insufficient_scope', { scope: principal.scopes.filter(scope => !current.scopes.includes(scope)).join(' ') })
      principal = current
      row.scopes = [...principal.scopes]
      if (!hasToolScope(principal, tool)) { status = 403; scope = tool.scope; return refuse('insufficient_scope', { scope: tool.scope }) }
      const refusal = policyRefusal(rt, state, tool.classes)
      if (refusal) return refuse(refusal.code, refusal.fields)
      ctx = context(rt, principal, door, [], approvers)
      if (!previous && tool.revision && expected !== undefined) {
        const current = await tool.revision(args, ctx)
        if (expected !== current) return refuse('revision_conflict', { current_revision: current })
      }
      const authority = !completed && typeof tool.authority === 'function' ? await tool.authority(args, ctx) : null
      if (tool.widens === false && authority?.widens) return refuse('narrowing_contract_violation')
      if (selfEscalation(authority, principal)) return refuse('self_escalation')
      const currentClasses = await classify(tool, args, ctx, original?.classes)
      classes = original?.classes ?? currentClasses
      if (key !== null && !previous) {
        const claimed = await rt.options.db.prepare('SELECT digest FROM agent_door_calls WHERE agent=? AND key=?').bind(principal.agent.id, claimKey).first<{ digest: string }>()
        if (claimed) return refuse(claimed.digest === requestDigest ? 'call_in_progress' : 'idempotency_conflict')
      }
    }
    const paid = reread && cached && (tool.fixedRead || reread.saved.evidence.fixedRead)
      ? await paidRead(rt, tool, args, ctx, target, classes, state.document!, row, reread.saved, cached) : undefined
    // Reads and work already admitted come by the thousand each day: they count only what a daily limit needs.
    const routine = tool.readOnly || operationId !== undefined
    const sums = await usage(rt, routine ? cappedRules(state.document!) : state.document!, principal, original && cached ? { request: row, original, result: cached } : paid)
    const policy = admission === 'independent' ? itemDecision! : policyDecision(sums)
    let decision = policy
    const meta: DecisionMeta = { id: row.id, disposition: decision.result, revision: state.revision,
      classes: decision.classes.map(item => ({ ...item, facts: classes.find(value => value.class === item.class)!.facts })) }
    result.decision = meta
    evidence = { document: state.document!, usage: sums, classes, result: decision.result, rules: decision.classes }
    if (decision.result === 'unset') return refuse('policy_unset', { unanswered: decision.unset, setup_url: setupUrl(rt, state) })
    if (decision.result === 'blocked') return refuse('policy_blocked', { class: decision.deciding!.class, rule: decision.deciding!.rule, revision: state.revision, setup_url: setupUrl(rt, state) })
    const company = await companyDecision(rt, name, args, classes, typeof row.resource === 'object' ? row.resource : null, decision, ctx)
    if (company) {
      decision = restrictDecision(decision, company)
      meta.company_policy = company; meta.disposition = decision.result
      evidence.company_policy = company; evidence.result = decision.result
      if (company.decision === 'deny') return refuse('company_policy_denied', { rule: company.rule, revision: company.revision })
    }
    // A new write must not go ahead, or reach an approver, without something its
    // caller thought it had said. A saved outcome and queued work already admitted
    // cannot be corrected, and a read has no effect: those answer with the notice.
    if (!tool.readOnly && !previous && operationId === undefined && undeclared.length) return refuseUndeclared('undeclared_arguments', undeclared)
    // The first call of a new way of writing to customers waits for the owner, also where the policy lets it run. The
    // owner's lasting yes answers for later ones. A repeated call is answered from what was decided for it.
    let kind: StandingKind | undefined, standing: StandingRow | null = null
    const hold = (ref?: Parameters<typeof holdDecision>[1]) => {
      decision = holdDecision(decision, ref)
      meta.disposition = decision.result
      meta.classes = decision.classes.map(item => ({ ...item, facts: classes.find(value => value.class === item.class)!.facts }))
      evidence!.result = decision.result; evidence!.rules = decision.classes
    }
    if (previous) {
      if ((decision.result === 'autonomous' || decision.result === 'review') && cached?.approval && cached.decision?.classes.some(item => item.rule === STANDING_RULE)) { hold(); evidence.firstSend = STANDING_RULE }
    } else if (tool.standing) {
      const surface = await callKind(tool, args, ctx, classes)
      const call = { seed: rt.options.seed, specialist: principal.agent.specialist ?? null, agent: principal.agent.id }
      if (surface && standingApplies(tool, surface, state.document, decision, call, company)) {
        standing = tool.standing.once ? null : await activeStanding(rt, state, surface)
        if (!standing) {
          const { ref, owner } = await standingOwner(rt, principal)
          kind = await kindOf(tool, args, classes, surface, owner)
          hold(ref); evidence.firstSend = surface
        }
      }
    }
    principal = await nativeProof(rt, tool, args, principal, proofReference)
    if (previous?.outcome && cached) {
      if (paid && (decision.result !== 'approval' || canonical({ ...meta, id: previous.decision_id }) !== canonical(cached.decision) ||
          canonical(decision.approvers) !== canonical(reread!.saved.approvers))) return refuse('approval_evidence_changed')
      // A newly required review or approval cannot be satisfied by an older receipt, unless a person decides this very
      // request: its state and the receipt of its one write stay with the key under every later policy.
      const decided = cached.approval && !(tool.readOnly && cached.outcome === 'done')
      if (!decided && decision.result === 'approval' && (cached.decision?.disposition !== 'approval' || cached.decision.revision !== state.revision || canonical(cached.decision.company_policy ?? null) !== canonical(company ?? null))) return refuse('approval_required')
      if (!decided && decision.result === 'review' && cached.decision?.disposition !== 'review') return refuse('review_required')
      if(recovered)await recovered.publish(principal,claimKey!)
      if (cached.outcome === 'done' && cached.receipt) cached.receipt = { ...cached.receipt, decision: cached.decision,
        ...(cached.review ? { review: cached.review } : {}) }
      await recoverAudit(rt, previous.decision_id, JSON.parse(previous.outcome))
      const original = await rt.options.db.prepare('SELECT row FROM agent_door_audit WHERE id=?').bind(previous.decision_id).first<{ row: string }>()
      row.operation_id = original ? JSON.parse(original.row).operation_id ?? previous.decision_id : previous.decision_id
      if (tool.readOnly && cached.outcome === 'done') {
        // Aggregate visibility can live inside the native read rather than its
        // target/classifier. A retained approval cannot authorize old rows.
        // Start without cached content so a native refusal cannot expose it.
        const readApprovers = []
        for (const id of cached.receipt?.approved_by as string[] ?? []) {
          const person = await rt.options.people.person(id)
          if (!person?.active) return refuse('sponsor_unavailable')
          readApprovers.push({ id: person.id, name: person.name })
        }
        await releaseDecision(rt, row.id); locked = false
        const fresh = await runTool(rt, tool, args, { ...principal, operationId: row.operation_id }, { outcome: 'refused', decision: meta }, door, readApprovers, row.id,
          paid ? { ...reread!, readExecutionId: paid.fixedRead } : reread)
        if (fresh.result.outcome !== 'done') { result = fresh.result; return { result } }
        confirmRead = paid ? () => paid.confirm(policy, fresh.confirmRead!) : fresh.confirmRead
        if (paid) result = verifiedPage(fresh.result, cached)
        else {
          const named = namedAnswer(tool, fresh.result, cached)
          result = named.result
          if (named.notice) notice = notice ? { ...notice, message: `${notice.message} ${named.notice.message}` } : named.notice
        }
      } else result = { ...cached, decision: { ...meta, id: row.id } }
      row.replay_of = previous.decision_id; row.outcome = 'replayed'
      return { result }
    }
    const savedSummary = { ...await summary(tool, args, ctx, target), ...(company ? { company_policy: company } : {}) }
    const summary_sha256 = await heldDigest(savedSummary, kind)
    recordDecision(row, meta)
    const claim = claimKey === null ? undefined : { key: claimKey, digest: requestDigest }
    if (principal.consent && (await policyState(rt)).revoked.consents.includes(principal.consent)) return refuse('consent_revoked')
    if (decision.result === 'approval') {
      if (rt.admission?.businessAuthority && rt.admission.seq !== state.seq) return refuse('approval_evidence_changed')
      const carried = argumentBytes(args)
      if (carried > HELD_ARGUMENT_BYTES) return refuse('held_call_too_large', { max_bytes: HELD_ARGUMENT_BYTES, sent_bytes: carried })
      const full = await waitingLimit(rt, principal, !!rt.admission?.businessAuthority, requestDigest, carried)
      // A read has no key of its own: at the limit it still finds the request that waits for these arguments.
      if (full?.same && key === null) { row.outcome = 'replayed'; result = { ...full.waits!, decision: { ...meta, id: row.id } }; return { result } }
      if (full) return refuse('too_many_waiting', full.fields)
      if (tool.fixedRead) evidence.fixedRead = await fixedRead(tool, args, ctx, target)
      const reads = await requestReads(tool, args, ctx)
      if (reads && tool.revision && expected !== undefined) {
        // The records were read under the revision the agent expected, or it is not what the agent saw.
        const current = await tool.revision(args, ctx)
        if (expected !== current) return refuse('revision_conflict', { current_revision: current })
      }
      await startPending(rt, row, principal, state, evidence, claim)
      owned = key !== null
      result = await openApproval(rt, { decision_id: row.id, revision: state.revision, tool: name, args, digest: requestDigest, key, claimKey,
        classes, principal, businessAuthority: rt.admission?.businessAuthority, summary: savedSummary, summary_sha256, approvers: decision.approvers!, expires_at: new Date(rt.now() + durationSeconds(decision.wait)! * 1000).toISOString(), door, evidence,
        ...(kind ? { standing: kind } : {}), ...(reads ? { reads } : {}), result, ...(expected === undefined ? {} : { expected_revision: expected as string | number }) }, state)
      if (result.outcome !== 'pending') return { result }
      effected = true
      await saveCall(rt, principal, claimKey, result)
      await appendEvents(rt, [{ type: 'approval.pending', uri: result.approval!.url, actor: { kind: 'agent', ...preparedBy(principal) }, data: { decision_id: row.id, classes } }], row.id)
    } else {
      // Once execution begins, retain the claim even on an unexpected failure:
      // an action may already have committed and must never be executed twice.
      const guard = standing ? standingGuard(rt, standing) : undefined
      if (standing) evidence.standing = row.standing_approval = standing.id
      if (routine && decision.result === 'autonomous') evidence.document = rulesFor(state.document!, classes)
      await startExecution(rt, row, principal, classes, state, evidence, locked, claim, guard && asGuard(guard))
      owned = key !== null
      locked = false
      effected = true
      const run = await runTool(rt, tool, args, principal, result, door, approvers, row.id, undefined, guard)
      confirmRead = run.confirmRead
      result = run.result
      if (standing && result.outcome === 'done') result.receipt = { id: crypto.randomUUID(), decision_id: row.id, standing_approval: standing.id,
        approved_by: [standing.native_owner], prepared_by: preparedBy(principal), yes: 'standing' }
      // A tool that put the guard in its own write refuses there. Say why, so that the agent asks again.
      else if (standing && result.code !== 'output_invalid' && !await activeStanding(rt, state, standing.surface)) result = { ...result, code: STANDING_WITHDRAWN, message: undefined, fields: undefined, untrusted: undefined }
      if (result.outcome === 'done' && decision.result === 'review') result.review = await openReview(rt, name, principal, row.id, evidence, run.undo, door, savedSummary,tool.committedResult?row.id:undefined)
      if (result.code && result.code !== 'output_invalid') effected = false
      if (effected) await saveCall(rt, principal, claimKey, result)
      await appendEvents(rt, [...run.effects, ...(standing && result.outcome === 'done' ? [{ type: 'approval.standing', uri: `${rt.options.origin}/agents/standing/${standing.id}`,
        data: { decision_id: row.id, standing_approval: standing.id, surface: standing.surface } }] : [])].map(effect => ({ ...effect, actor: { kind: 'agent', ...preparedBy(principal) } })), row.id)
    }
    return { result }
  } catch (cause) {
    if (cause instanceof ToolRefusal) {
      // A repeat of a waiting request that the tool refuses for now: the request is still there.
      const refusal = refuse(cause.code, waits && againFrom(cause.details) !== undefined ? { ...cause.details, status: 'pending', approval: waits.approval, ...(waits.business_request ? { business_request: waits.business_request } : {}) } : cause.details, cause.message)
      if (cause.untrusted ?? reached?.untrusted) refusal.result.untrusted = true
      return refusal
    }
    row.outcome = 'failed'; status = 500
    const failed = refuse('execution_failed')
    if (owned && effected) await saveCall(rt, principal, claimKey, result)
    return failed
  } finally {
    if (locked) await releaseDecision(rt, row.id)
    if (owned && !effected) await rt.options.db.prepare('DELETE FROM agent_door_calls WHERE agent=? AND key=? AND decision_id=?').bind(principal.agent.id, claimKey, row.id).run()
    if (rt.options.erasure && !privateRefusal) {
      const erased = await rt.options.db.prepare("SELECT json_extract(row,'$.tombstone') AS tombstone FROM agent_door_audit WHERE id IN (?,?,?) AND json_extract(row,'$.tombstone') IS NOT NULL").bind(row.id, row.operation_id, row.decision_id).first<{ tombstone: string | null }>()
      if (erased?.tombstone) replaceResult(erasedResult(JSON.parse(erased.tombstone)))
    }
    if (row.outcome === 'running') row.outcome = result.outcome
    outcomeRow(row, result)
    if (!privateRefusal) await audit(rt, row, evidence)
    // Review, event and audit writes can wait after a successful native read.
    // Replace the entire outgoing answer, including any receipt and links.
    if (confirmRead && result.outcome === 'done') {
      try { await confirmRead() }
      catch (cause) {
        replaceResult({ outcome: 'refused', decision: result.decision,
          code: cause instanceof ToolRefusal ? cause.code : 'execution_failed' })
        delete row.resources
        delete row.resource_count
        row.outcome = 'refused'
        outcomeRow(row, result)
        await audit(rt, row, evidence)
      }
    }
    // Last, so that no saved outcome keeps a notice about one caller's arguments.
    if (notice && result.code !== 'subject_erased') result.notice = notice
  }
}
