export class ToolRefusal extends Error {
  code: string
  details: Record<string, unknown>
  untrusted?: boolean
  /** `message` says what happened, naming the record; `details.next` (or the code's entry in the answers table) says what the agent can do next.
   * `untrusted` says whether the message or details repeat words from outside the company; left out, the tool's own mark holds. */
  constructor(code: string, message: string, details: Record<string, unknown> = {}, { untrusted }: { untrusted?: boolean } = {}) {
    super(message); this.name = 'ToolRefusal'; this.code = code; this.details = details; this.untrusted = untrusted
  }
}
/** When a call the tool refused can work again: `again_from` in the refusal's details, an ISO time, or null where the tool knows only
 * that the reason ends by itself. Undefined: the refusal is final. */
export function againFrom(details?: Record<string, unknown>): string | null | undefined {
  const at = details?.again_from
  if (at !== null && typeof at !== 'string') return undefined
  const time = Date.parse(at ?? '')
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}
export const json = (value: unknown, status = 200, headers: HeadersInit = {}) => Response.json(value, { status, headers: { 'cache-control': 'no-store', ...headers } })
export const error = (code: string, status = 400, fields: Record<string, unknown> = {}) => json({ code, ...fields }, status)
