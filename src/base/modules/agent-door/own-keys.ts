import { auditInsert, newAudit } from './audit.ts'
import type { Work } from './activity.ts'
import { BodyTooLarge, REQUEST_BYTES, boundedText } from './body.ts'
import { error, json } from './errors.ts'
import { ownKeyConnection } from './own-key-connection.ts'
import { businessRole } from './people.ts'
import { unproven } from './person-proof.ts'
import type { AgentDoorOptions, Person, Principal, Runtime } from './types.ts'

/** The scopes an owner's own agent gets: `look` for "Look only", and `work` on top of it for "Look and work". */
export interface OwnKeyOptions { look: string[]; work?: string[] }

// Keep these with the door. The CLI also consumes types.ts on its own.
declare module './types.ts' {
  interface AgentDoorOptions {
    /** Lets the signed-in owner make keys for agents they run themselves, on /agents/keys. */
    ownKeys?: OwnKeyOptions
  }
  interface PeopleAdapter {
    /** A value that changes whenever this person's role or status changes, so that access given back is new access. */
    accessVersion?(id: string): Promise<string | null>
    /** Whether this session may make a key, which outlives it: it holds a fresh proof of the person, or no mail reaches them to give one with. */
    provenNow?(request: Request): Promise<boolean>
  }
}

export const OWN_KEYS_PAGE = '/agents/keys'
export const OWN_KEYS_API = '/agents/api/keys'
export const KEY_DAYS = [7, 30, 90] as const
export const KEY_NAME_LENGTH = 60
const MAX_DAYS = 90, DAY = 86400000, TOKEN = /^rerk_[0-9a-f]{64}$/, MADE = 'agent-door.agent-key.made'
// Own keys share agent_door_installer_grants. Each is an agent of its own, `own:<id>`, where an installer's is `installer:<id>`;
// `job` holds the choice and `kid` the maker's access version. A door that predates own keys finds no such kid and admits none.
const OWN = "g.agent GLOB 'own:*'"
export type KeyAccess = 'look' | 'work'
export type KeyState = 'active' | 'stopped' | 'expired' | 'access_ended' | 'not_offered'
interface KeyRow { id: string; kid: string; agent: string; agent_name: string; job: KeyAccess; scopes: string; sponsor: string; issued_at: number; expires_at: number; revoked_at: number | null; agent_revoked: number }

const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
const digest = async (token: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
export const isOwnKeyAgent = (agent: string) => agent.startsWith('own:')

/** The scopes a choice opens now, or none when the seed no longer offers it. */
export function offeredScopes({ look, work = [] }: OwnKeyOptions, access: KeyAccess): string[] {
  return access === 'look' ? look : work.length ? [...look, ...work] : []
}

/** Construction-time checks: every scope opens something, and "Look only" opens nothing that writes. */
export function validateOwnKeys({ options, tools }: Runtime) {
  if (options.ownKeys === undefined) return
  const { look, work = [] } = options.ownKeys ?? {}
  if (!Array.isArray(look) || !look.length || !Array.isArray(work) || new Set([...look, ...work]).size !== look.length + work.length) throw new TypeError('Invalid own key options')
  if (typeof options.people.accessVersion !== 'function') throw new TypeError('Own keys need people.accessVersion')
  const open = tools.filter(tool => tool.exposure !== 'invoke')
  const served = new Set([...open.map(tool => tool.scope), ...options.resources?.map(resource => resource.scope) ?? []])
  for (const scope of [...look, ...work]) if (typeof scope !== 'string' || !scope || !served.has(scope)) throw new TypeError(`Own key scope opens nothing: ${scope}`)
  const writer = open.find(tool => !tool.readOnly && look.includes(tool.scope))
  if (writer) throw new TypeError(`Own key scope ${writer.scope} is not only for looking: ${writer.name}`)
}

/** The version of an active owner's access. Read it before the person: a change in between then ends the key, never extends it. */
async function ownerAccess({ people }: AgentDoorOptions, id: string): Promise<{ person: Person | null; version: string | null }> {
  const version = await people.accessVersion!(id), person = await people.person(id)
  return { person, version: person?.active && person.id === id && businessRole(people, person) === 'owner' ? version : null }
}

/** One rule for admission and for the owner's list. */
function keyState(options: AgentDoorOptions, row: KeyRow, version: string | null): KeyState {
  if (row.agent_revoked || row.revoked_at !== null) return 'stopped'
  if (row.expires_at <= (options.now ?? Date.now)()) return 'expired'
  if (version === null || version !== row.kid) return 'access_ended'
  return liveScopes(options, row).length ? 'active' : 'not_offered'
}
function liveScopes(options: AgentDoorOptions, row: KeyRow): string[] {
  const offered = offeredScopes(options.ownKeys!, row.job)
  return (JSON.parse(row.scopes) as string[]).filter(scope => offered.includes(scope))
}

/** Adds own keys to the seed's local credentials, so that a call with one takes the same path as any other local agent's. */
export function withOwnKeys(options: AgentDoorOptions): AgentDoorOptions {
  if (options.ownKeys === undefined) return options
  return { ...options, async localCredentials(request) {
    const token = request.headers.get('authorization')?.match(/^Bearer[ \t]+(rerk_\S*)$/i)?.[1]
    if (token === undefined) return await options.localCredentials?.(request) ?? null
    if (!TOKEN.test(token)) return null
    const row = await options.db.prepare(`SELECT g.*,COALESCE(a.revoked,0) AS agent_revoked FROM agent_door_installer_grants g
      LEFT JOIN agent_door_agents a ON a.id=g.agent WHERE g.token_hash=? AND ${OWN}`).bind(await digest(token)).first<KeyRow>()
    if (!row || keyState(options, row, (await ownerAccess(options, row.sponsor)).version) !== 'active') return null
    return { sponsor: { id: row.sponsor }, agent: { id: row.agent, name: row.agent_name }, scopes: liveScopes(options, row), clientId: `own-key:${row.id}` }
  } }
}

/** Every key an owner made, live ones first, with when it was last used and what it did last. Never the key itself. */
export async function ownKeys(rt: Runtime) {
  const now = rt.now()
  const { results } = await rt.options.db.prepare(`SELECT g.*,COALESCE(a.revoked,0) AS agent_revoked,CASE WHEN a.requests>0 THEN a.window*60000 END AS used,
      l.row,p.state,json_extract(p.saved,'$.expires_at') AS expires,json_extract(p.result,'$.code') AS code,json_extract(p.result,'$.did') AS did,NULL AS item
    FROM agent_door_installer_grants g LEFT JOIN agent_door_agents a ON a.id=g.agent
      LEFT JOIN agent_door_audit l ON l.sequence=(SELECT sequence FROM agent_door_audit WHERE agent=g.agent AND json_extract(row,'$.tool')<>? ORDER BY sequence DESC LIMIT 1)
      LEFT JOIN agent_door_approvals p ON p.id=json_extract(l.row,'$.approval.id')
    WHERE ${OWN} ORDER BY g.revoked_at IS NULL AND g.expires_at>? DESC,g.issued_at DESC,g.rowid DESC LIMIT 200`)
    .bind(MADE, now).all<KeyRow & Omit<Work, 'row'> & { used: number | null; row: string | null }>()
  const makers = new Map(await Promise.all([...new Set(results.map(row => row.sponsor))].map(async id => [id, await ownerAccess(rt.options, id)] as const)))
  const iso = (value: number | null) => value === null ? null : new Date(value).toISOString()
  return results.map(row => ({
    id: row.id, agent: row.agent, name: row.agent_name, access: row.job, scopes: JSON.parse(row.scopes) as string[],
    state: keyState(rt.options, row, makers.get(row.sponsor)!.version), made_by: { id: row.sponsor, name: makers.get(row.sponsor)!.person?.name ?? null },
    made_at: iso(row.issued_at)!, ends_at: iso(row.expires_at)!, stopped_at: iso(row.revoked_at), last_used_at: iso(row.used),
    last: row.row === null ? null : { row: row.row, state: row.state, expires: row.expires, code: row.code, did: row.did, item: row.item } satisfies Work,
  }))
}

/** Whether a key can be made in this session now. An app whose people adapter has no `provenNow` asks for no fresh proof. */
export const confirmed = async (rt: Runtime, request: Request) => !rt.options.people.provenNow || await rt.options.people.provenNow(request) === true

async function makeOwnKey(rt: Runtime, request: Request, maker: Person): Promise<Response> {
  let body: { name?: unknown; access?: unknown; days?: unknown }
  try { body = JSON.parse(await boundedText(request, REQUEST_BYTES)) }
  catch (cause) { return cause instanceof BodyTooLarge ? cause.response : error('invalid_arguments') }
  if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['name', 'access', 'days'].includes(key))) return error('invalid_arguments')
  const name = typeof body.name === 'string' ? body.name.trim() : '', { access, days } = body
  if (!name || name.length > KEY_NAME_LENGTH || /\p{C}/u.test(name)) return error('invalid_arguments', 400, { field: 'name' })
  if (access !== 'look' && access !== 'work' || !offeredScopes(rt.options.ownKeys!, access).length) return error('invalid_arguments', 400, { field: 'access' })
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) return error('invalid_arguments', 400, { field: 'days' })
  const { person, version } = await ownerAccess(rt.options, maker.id)
  if (!person || version === null) return error('forbidden', 403)
  const id = crypto.randomUUID(), agent = `own:${id}`, token = `rerk_${hex(crypto.getRandomValues(new Uint8Array(32)))}`
  const scopes = offeredScopes(rt.options.ownKeys!, access), madeAt = Math.floor(rt.now()), endsAt = madeAt + days * DAY
  const principal: Principal = { person, source: 'local', agent: { id: agent, name }, scopes, clientId: `own-key:${id}` }
  const row = newAudit(rt, principal, MADE, 'mcp', null)
  row.resource = { kind: 'agent-key', id }
  row.classes = [{ class: 'access', facts: { measure: 1, direction: 'widens' } }]
  row.decision = 'owner'; row.outcome = 'done'
  await rt.options.db.batch([
    rt.options.db.prepare(`INSERT INTO agent_door_installer_grants(id,token_hash,request_jti,kid,agent,agent_name,job,scopes,sponsor,issued_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, await digest(token), agent, version, agent, name, access, JSON.stringify(scopes), person.id, madeAt, endsAt),
    await auditInsert(rt, row),
  ])
  return json({ key: { id, agent, name, access, scopes, ends_at: new Date(endsAt).toISOString(), token }, connect: ownKeyConnection(rt.options, token) }, 201)
}

/** GET lists the keys, POST {name, access, days} makes one. The caller already holds a person's session on this origin.
 * `POST /agents/api/agents/<agent>/revoke` stops one, as it does any agent. */
export async function ownKeyDoor(rt: Runtime, request: Request, person: Person): Promise<Response> {
  if (rt.options.ownKeys === undefined) return error('not_found', 404)
  if (businessRole(rt.options.people, person) !== 'owner') return error('forbidden', 403)
  // Letting an agent in is a decision, as it is to let paused ones go on. Stopping one only takes away.
  if (request.method === 'POST') return await unproven(rt, request)
    ?? (await confirmed(rt, request) ? makeOwnKey(rt, request, person) : error('step_up_required', 403))
  if (request.method !== 'GET') return error('method_not_allowed', 405)
  const keys = await ownKeys(rt)
  return json({ keys: keys.map(({ last, ...key }) => ({ ...key, last_action: last && lastAction(last) })) })
}
function lastAction(last: Work) {
  const { tool, at, outcome, code, approval } = JSON.parse(last.row) as import('./audit.ts').AuditRow
  return { tool, at, outcome, code, approval: approval && { id: approval.id, state: last.state } }
}
