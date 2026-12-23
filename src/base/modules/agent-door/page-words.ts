import { classDefinition, isClass, type ClassId } from './policy/catalogue.ts'
import { monetary, scopeFields, type Disposition, type PolicyDocument, type Rule } from './policy/document.ts'
import { savedTool } from './resource-tool.ts'
import type { ApprovalDisplaySummary, ApprovalSummary, ClassAndFacts, Runtime, ToolDefinition } from './types.ts'

/** Owner wording for the person pages: names and sentences in place of ids, codes and JSON. */
const classLabels: Record<ClassId, string> = {
  standard: 'Everyday work', external: 'Sending outside the company', money: 'Financial actions', commitment: 'Commitments',
  accounts: 'Provider accounts', gated: 'Steps a person completes', access: 'Access changes', security: 'Security settings',
  destructive: 'Deleting information', sensitive: 'Sensitive information', live: 'Running services',
}
export const answers: Record<Disposition, string> = { autonomous: 'Allow', review: 'Allow, then review', approval: 'Ask first', blocked: 'Block' }
const decisions: Record<string, string> = { autonomous: 'Allowed', review: 'Allowed, to review', approval: 'Asked first', blocked: 'Blocked', unset: 'No policy yet', none: 'Not decided', owner: 'Done by the owner' }
const reasons: Record<string, string> = {
  agents_paused: 'agents were paused', policy_unset: 'no policy answer yet', policy_unavailable: 'the Business policy expired',
  policy_blocked: 'the policy blocks it', insufficient_scope: 'outside its permissions', approval_required: 'it needs approval',
  approval_unbound: 'the original Business authorization is missing', approval_authority_lost: 'the original Business authorization ended',
  approval_rejected: 'it was declined', approval_expired: 'the request expired', approval_evidence_changed: 'the facts or policy changed first',
  consent_revoked: 'its access was withdrawn', sponsor_unavailable: 'the person it works for is unavailable', self_escalation: 'it would widen its own access',
  narrowing_contract_violation: 'it would widen access', revision_conflict: 'the record, or another one that shares its revision, changed first', rate_limited: 'too many requests',
  tool_not_found: 'the action no longer exists', capability_not_declared: 'this app does not offer it', resource_unavailable: 'the record is unavailable',
  execution_failed: 'it failed', decision_busy: 'another decision was running', budget_exhausted: 'the spend cap is used up', unauthenticated: 'it was not signed in',
  standing_approval_withdrawn: 'the lasting yes was taken back first',
  summary_invalid: 'the app could not describe it',
}
export const classHelp = (cls: ClassId) => cls === 'money'
  ? 'Includes payments and any other actions this app classifies as money.'
  : classDefinition(cls).when

const measures: Record<string, [string, string]> = {
  items: ['item', 'items'], recipients: ['recipient', 'recipients'], calls: ['call', 'calls'], people: ['person', 'people'], records: ['record', 'records'],
}
const counterparties: Record<string, string> = { internal: 'inside the company', known: 'a known counterparty', new: 'a new counterparty', public: 'the public' }

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** "idempotency_key" -> "Idempotency key"; "recordId" -> "Record ID". */
export const words = (key: string) => sentence(key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').trim().toLowerCase()).replace(/\b(id|url|uri|api|ai)\b/gi, match => match.toUpperCase())
export const isIdentifier = (key: string) => /(^|[_\s.-])(id|key|uri|url)$/i.test(key) || /[a-z](Id|Key|Uri|Url)$/.test(key)
export const className = (cls: string) => isClass(cls) ? classLabels[cls] : words(cls)
export const decisionName = (decision: string) => decisions[decision] ?? words(decision)
export const reason = (code: string) => reasons[code] ?? words(code).toLowerCase()

/** The action's own title (the tool's or the resource's), never its id. */
export function actionName(rt: Runtime, tool: string, resource?: unknown): string {
  const found = savedTool(rt, tool, tool === 'resources/read' ? { uri: typeof resource === 'string' ? resource : '' } : {})
  return found?.title || words(tool.replace(/^[^./]+[./]/, ''))
}

// A policy measure and a summary amount can use different units. Only declare
// a unit when it holds for the tool's entire history, including pending work.
type Units = Record<string, 'minor' | 'major'>
export type MoneyDisplay = { money?: Units; commitment?: Units; summary?: Units }
type DisplayTool = ToolDefinition & { moneyDisplay?: MoneyDisplay }
export function withMoneyDisplay<T extends Pick<ToolDefinition, 'name'>>(tool: T, moneyDisplay: MoneyDisplay) {
  return { ...tool, moneyDisplay }
}
export function moneyDisplay(rt: Runtime, name: string): MoneyDisplay | undefined {
  const tool: DisplayTool | undefined = rt.tools.find(tool => tool.name === name)
  return tool?.moneyDisplay
}

// A three-letter policy code alone proves neither the currency nor the scale.
// NumberFormat silently assumes two places for an unknown currency.
const currencies = new Set(Intl.supportedValuesOf?.('currency'))
export function amountText(value: number, currency?: string, units?: Units): string {
  const code = typeof currency === 'string' && currency ? currency : 'currency unknown'
  if (!Number.isFinite(value)) return `Amount unavailable (${code})`
  const unit = currencies.has(code) && units?.[code]
  if ((unit !== 'minor' && unit !== 'major') || Math.abs(value) > Number.MAX_SAFE_INTEGER || (unit === 'minor' && !Number.isInteger(value))) {
    return `Recorded value ${value} (${code}, unit unknown)`
  }
  const format = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'code' })
  const digits = format.resolvedOptions().maximumFractionDigits!
  // Pass the exact decimal to Intl. Floating-point division loses cents near MAX_SAFE_INTEGER.
  if (unit === 'minor') return format.format(`${value}e-${digits}` as Intl.StringNumericLiteral)
  if (Number(value.toFixed(digits)) !== value) return `${code} ${value}`
  return format.format(value)
}

/** The measure and facts of one class: "1 item, a new counterparty". */
export function measureText({ class: cls, facts }: ClassAndFacts, display?: MoneyDisplay): string {
  if (!facts) return 'No details recorded'
  const parts: string[] = []
  const unit = isClass(cls) ? classDefinition(cls).measure : undefined
  if (cls === 'money' || cls === 'commitment') {
    const valid = Number.isSafeInteger(facts.measure) && facts.measure >= 0
    const units = valid ? display?.[cls] : undefined
    const amount = amountText(facts.measure, facts.currency, units)
    // Limits compare the recorded integer, which can differ from the rounded summary.
    const scale = facts.currency && currencies.has(facts.currency) && units?.[facts.currency]
    parts.push(scale === 'minor' || scale === 'major'
      ? `Policy amount ${amount} (${facts.measure.toLocaleString('en')} ${scale} ${facts.measure === 1 ? 'unit' : 'units'})`
      : amount)
  } else if (unit) parts.push(`${facts.measure.toLocaleString('en')} ${measures[unit][facts.measure === 1 ? 0 : 1]}`)
  if (facts.counterparty) parts.push(counterparties[facts.counterparty] ?? facts.counterparty)
  if (facts.direction) parts.push(facts.direction === 'widens' ? 'gives access' : 'removes access')
  for (const key of ['provider', 'step', 'setting', 'kind', 'service'] as const) if (facts[key]) parts.push(`${key} ${facts[key]}`)
  return parts.join(', ')
}
/** "Everyday work: 1 item". */
export const factsSentence = (entry: ClassAndFacts, display?: MoneyDisplay) => [className(entry.class), measureText(entry, display)].filter(Boolean).join(': ')

/** Who may decide: "The owner", "An editor", a named person, or the agent's sponsor. */
export async function approverNames(rt: Runtime, refs: readonly string[]): Promise<string> {
  const names = await Promise.all(refs.map(async ref => ref === 'role:owner' ? 'The owner' : ref === 'role:editor' ? 'An editor' : ref === 'sponsor' ? 'The person the agent works for'
    : ref.startsWith('person:') ? (await rt.options.people.person(ref.slice(7)))?.name ?? 'A named person' : words(ref)))
  return [...new Set(names)].join(', ')
}

/** From the loosest answer to the strictest, as policy/decide.ts orders them. */
const strict = Object.keys(answers)
const towards: Record<string, string> = { internal: 'inside the company', known: 'to a known counterparty', new: 'to a new counterparty', public: 'to the public' }
/** When a rule applies: "to a new counterparty, up to 3 recipients a day". */
function ruleScope(rule: Rule, cls: ClassId, agents: ReadonlyMap<string, string>): string {
  const [one, many] = measures[classDefinition(cls).measure] ?? []
  const limit = (max: NonNullable<Rule['max']>) => typeof max === 'number' ? `up to ${max.toLocaleString('en')} ${max === 1 ? one : many}` : `up to ${max.amount.toLocaleString('en')} ${max.currency} as this app counts it`
  return [...(rule.specialist === undefined ? [] : [`for the ${rule.specialist} specialist`]), ...(rule.agent === undefined ? [] : [`for ${agents.get(rule.agent) ?? 'an agent not seen here'}`]),
    ...(rule.counterparty === undefined ? [] : [towards[rule.counterparty]!]), ...(rule.direction === undefined ? [] : [rule.direction === 'widens' ? 'when it gives access' : 'when it removes access']),
    ...(rule.max === undefined ? [] : [`${limit(rule.max)} at once`]), ...(rule.max_per_day === undefined ? [] : [`${limit(rule.max_per_day)} a day`])].join(', ')
}
/** One answer per declared class, then each case in this app where the policy answers otherwise (policy/decide.ts picks the winner). */
export function policyAnswer(document: PolicyDocument, cls: ClassId, seed: string, agents: ReadonlyMap<string, string>): string {
  const counts = (max: Rule['max']) => max === undefined || (typeof max === 'number') !== monetary(cls)
  const facts: readonly string[] = classDefinition(cls).facts, known = (rule: Rule) => (['counterparty', 'direction'] as const).every(field => rule[field] === undefined || facts.includes(field))
  const rules = document.rules.filter(rule => (rule.class === cls || rule.class === '*') && (rule.seed === undefined || rule.seed === seed) && counts(rule.max) && counts(rule.max_per_day) && known(rule))
  const score = (rule: Rule) => scopeFields.filter(field => rule[field] !== undefined).length
  const beats = (a: Rule, b: Rule) => score(a) > score(b) || score(a) === score(b) && strict.indexOf(a.do) > strict.indexOf(b.do)
  const everywhere = rules.filter(rule => scopeFields.every(field => field === 'seed' || rule[field] === undefined))
  const named = everywhere.filter(rule => rule.class === cls)
  const plain = (named.length ? named : everywhere).reduce<Rule | undefined>((best, rule) => !best || beats(rule, best) ? rule : best, undefined)
  if (!plain) return rules.length ? 'Custom rules' : 'Not answered'
  const others = rules.filter(rule => beats(rule, plain) && (!named.length || rule.class === cls))
  const differ = others.filter(rule => rule.do !== plain.do)
  const cases = others.filter(rule => differ.includes(rule) || differ.some(other => score(other) < score(rule)))
  return [answers[plain.do], ...cases.map(rule => `${sentence(ruleScope(rule, cls, agents))}: ${answers[rule.do]}`)].join('. ') + (cases.length ? '.' : '')
}
/** Said in the same line where the door itself still asks before a customer send that the policy lets go. */
const asksFirst = { first: 'The first of each kind of message to a customer waits for the owner, until they give that kind a lasting yes.', each: 'Some kinds of message to a customer wait for the owner every time.' }
export const withAsks = (answer: string, asks: { first: boolean; each: boolean }) => !asks.first && !asks.each ? answer
  : [answer.replace(/\.$/, ''), ...(asks.first ? [asksFirst.first] : []), ...(asks.each ? [asksFirst.each] : [])].join('. ').replace(/\.\. /g, '. ')

// A completed call can return an unresolved outcome. Only the tool knows
// what its result means for a payment, delivery or other external effect.
// So these say that the action ran, never that something was sent or paid.
const approved = 'Approved. The action ran'
/** Where the tool does say it, in its own sentence. */
export const approvedDid = (did: string) => `Approved. ${did}`
const running = 'Approved. The action is running'
const uncertain = 'Approved. The action may have taken effect even without a receipt. Do not repeat it. Keep the original request, including its key and arguments. Check the app’s records and audit log.'
const failed = 'Tool call failed. Check the record before retrying.'
const neverStarted = 'The app failed before this started. Nothing ran.'

/** Owner status for an approval: what happened, in a few words. */
export function approvalStatus(state: string, code: string | null, waiting: boolean, eligible: boolean, { started = true, did, changed }: { started?: boolean; did?: string | null; changed?: string[] } = {}): string {
  if (state === 'pending') return waiting ? 'Waiting for your decision' : eligible ? 'Waiting for other approvers' : 'Waiting for an approver'
  if (state === 'executing') return running
  if (state === 'uncertain') return uncertain
  if (state === 'executed') return did ? approvedDid(did) : approved
  if (state === 'rejected') return 'Declined'
  if (state === 'expired') return 'Expired'
  if (state === 'refused') return !started ? neverStarted : code === 'execution_failed' || code === 'output_invalid' ? failed : changed ? `Refused. Changed after this was asked: ${changed.join(', ')}` : code ? `Refused: ${reason(code)}` : 'Refused'
  return words(state)
}

/** One quiet line for an audit row: decision and outcome, with the refusal reason. */
export function activityOutcome(decision: string, outcome: string, code: string | null): string {
  if (code === 'approval_executing') return running
  if (code === 'approval_uncertain') return uncertain
  if (code === 'approval_rejected') return 'Declined'
  if (outcome === 'failed' || code === 'execution_failed' || code === 'output_invalid') return failed
  if (outcome === 'refused' || outcome === 'replayed' && code) {
    if (code === 'approval_required' || code === 'review_required' || code === 'policy_blocked' || code === 'company_policy_denied') {
      const rule = code === 'approval_required' ? 'Approval rules' : code === 'review_required' ? 'Review rules' : 'Company policy'
      return `${rule} blocked this call. Check any earlier request separately.`
    }
    return `Call refused (${code ? reason(code) : 'no reason recorded'})`
  }
  // A repeat can still be pending. The audit records no delivery acknowledgment.
  if (outcome === 'replayed') return 'Repeated request'
  if (outcome === 'pending') return 'Waiting for approval'
  if (outcome === 'done') return decision === 'owner' ? decisions.owner : decision === 'approval' ? approved : decision === 'review' ? 'Ran, for you to review' : 'Ran without asking, as the policy allows'
  return words(outcome)
}

/** What a yes covers, beside the button that gives it, and what is left of it afterwards. */
export const approvalScope = {
  before: 'Approve covers only this request. The agent gets no lasting permission: the policy decides every later request again.',
  beforeTicked: 'Approve covers this request and any you tick below. The agent gets no lasting permission: the policy decides every later request again.',
  after: 'Nothing. This approval covered one request and is used up, so there is nothing to take back. The policy decides every later request again.',
}
/** The two answers to a first send, what each covers and how it ends. */
export const standingScope = {
  standing: 'Covers this one and later ones of this kind, from any of your agents, without asking. It ends when you take it back on Agents.',
  once: 'Covers only this one. Nothing stands afterwards, and the next one of this kind asks you again.',
  ticked: 'A yes to one you tick below covers only that one.',
  policy: 'Company policy decides each later one, so a yes here covers only this one.',
  each: 'Every one of this kind asks you, so a yes covers only this one.',
  afterOnce: 'Nothing. Your yes covered this one only and is used up. The next one of this kind asks again.',
  afterStanding: 'Later ones of this kind go out without asking.',
  afterTakenBack: 'Nothing. The lasting yes was taken back. The next one of this kind asks again.',
}
export const standingOver: Record<string, string> = {
  policy_blocked: 'Company policy now blocks this action, so it cannot be approved. You can decline it.',
  policy_unset: 'Company policy has no answer for this action yet, so it cannot be approved now.',
  limit_used_up: 'The limit company policy sets is used up for today, so a yes cannot carry this out now. The request keeps waiting.',
  company_policy_unavailable: 'The app could not check company policy just now, so it cannot be approved. The request keeps waiting. Reload to try again.',
  approval_evidence_changed: 'Company policy now asks somebody else for this, so your yes cannot carry it out. You can decline it.',
}

// A whole UUID, or one a tool cut short with an ellipsis. Other numbers in brackets, such as a range of dates, are the owner's to read.
const RECORD_ID = /\s*\([0-9a-f]{8}-(?:(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f-]*(?:…|\.\.\.))\)/gi
/** A label without the record id a tool added in brackets. The ids stay in the request's details. */
export const withoutIds = (label: string) => label.replace(RECORD_ID, '')
/** The words a request sends or publishes, apart from the labels about them. A tool that does not name them as `text`
 * lists them among its items, where line breaks or length tell them from a label. */
export function wordsAndLabels({ text, items = [] }: ApprovalSummary): { texts: string[]; labels: string[] } {
  const isText = (item: string) => text === undefined && (item.trim().includes('\n') || item.length > 160)
  return { texts: [...(text === undefined ? [] : [text]), ...items.filter(isText)], labels: items.filter(item => !isText(item)) }
}

/** Whom a request's words go to: its recipients, or the one address the tool names. */
export const addressees = (summary: ApprovalDisplaySummary): string[] => 'arguments' in summary || 'uri' in summary ? [] : summary.recipients ?? (summary.target?.email ? [summary.target.email] : [])
/** Refusals with words of their own above. For any other code the page shows what the tool said. */
export const knownReason = (code: string) => Object.hasOwn(reasons, code)

export const retirementNotice = 'The policy still names an erased person. Choose a replacement before their approvals can proceed.'
