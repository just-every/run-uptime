import { canonical } from './policy/document.ts'
import { digest, sameFacts } from './execution.ts'
import type { SavedApproval } from './approvals.ts'
import type { ApprovalDisplaySummary, ClassAndFacts, ToolContext, ToolDefinition } from './types.ts'

type Args = Record<string, unknown>
/** At most this many records can hold up one request. */
const MOST = 100

/** Only plain data has a digest that follows its content: a Map, a Set, bytes or a class instance would always look the same. */
function plain(_key: string, value: unknown) {
  if (typeof value === 'function' || typeof value === 'symbol') throw new Error('reads_invalid')
  if (value && typeof value === 'object' && !Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new Error('reads_invalid')
  return value
}
/** The records this call rests on, as the tool names them, each as a digest of what it says now. Undefined: the tool names none. */
export async function requestReads(tool: ToolDefinition, args: Args, ctx: ToolContext): Promise<Record<string, string> | undefined> {
  if (!tool.reads) return undefined
  const records = Object.entries(await tool.reads(args, ctx) ?? {})
  if (!records.length || records.length > MOST || records.some(([name, value]) => !name.trim() || name.length > 200 || value === undefined)) throw new Error('reads_invalid')
  return Object.fromEntries(await Promise.all(records.map(async ([name, value]) => [name, await digest(JSON.parse(JSON.stringify(value, plain)))])))
}

/** Whether what a waiting request rests on still says what it said when a person was asked. A tool that names its records is held to
 * those. Any other is held to the revision the agent sent, which can cover more than this request. `lapsed` holds the fields of the
 * refusal. The revision is read before the records, so a write bound to it also binds them. */
export async function sinceAsked(tool: ToolDefinition, saved: SavedApproval, args: Args, ctx: ToolContext): Promise<{ revision?: string | number | null; lapsed?: Record<string, unknown> }> {
  const asked = saved.expected_revision
  const revision = tool.revision && (saved.reads || asked !== undefined) ? await tool.revision(args, ctx) : undefined
  const current = revision === undefined ? {} : { current_revision: revision }
  if (saved.reads) {
    const now = await requestReads(tool, args, ctx) ?? {}, was = saved.reads
    const changed = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(name => was[name] !== now[name])
    return { revision, ...(changed.length ? { lapsed: { changed, ...current } } : {}) }
  }
  return { revision, ...(tool.revision && asked !== undefined && revision !== asked ? { lapsed: { asked_revision: asked, ...current } } : {}) }
}

const parts: Record<string, string> = { text: 'the words', target: 'the record it is about', nativeTarget: 'the record it is about', uri: 'the record it is about', recipients: 'the recipients',
  amount: 'the amount', payee: 'the payee', role: 'the role', items: 'the details', arguments: 'the details', company_policy: 'the company policy that applies' }
/** Which parts of what the person was shown are different now, in words and without their content, as the fields of the refusal. */
export function shownChanges(saved: SavedApproval, shown: ApprovalDisplaySummary, classes: ClassAndFacts[]): { changed?: string[] } {
  const was = saved.summary as Record<string, unknown>, now = JSON.parse(JSON.stringify(shown)) as Record<string, unknown>
  const changed = [...Object.keys({ ...was, ...now }).filter(key => canonical(was[key] ?? null) !== canonical(now[key] ?? null)).map(key => parts[key] ?? key),
    ...(sameFacts(saved.classes, classes) ? [] : ['the facts company policy looks at'])]
  return changed.length ? { changed: [...new Set(changed)] } : {}
}
