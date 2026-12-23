import { workStatus } from './activity.ts'
import type { AuditRow } from './audit.ts'
import { onlyThisComputer } from './own-key-connection.ts'
import { ownKeyScript } from './own-key-script.ts'
import { confirmed, KEY_DAYS, KEY_NAME_LENGTH, offeredScopes, OWN_KEYS_API, ownKeys, type KeyAccess, type KeyState } from './own-keys.ts'
import { action, escape, openFromBusiness, shell, time, zone } from './page-frame.ts'
import { actionName, policyAnswer, withAsks } from './page-words.ts'
import { businessRole } from './people.ts'
import { personProven } from './person-proof.ts'
import { policyRefusal, policyState } from './policy-store.ts'
import { stillAsks } from './standing.ts'
import type { Person, PolicyState, Runtime, ToolDefinition } from './types.ts'

type OwnKey = Awaited<ReturnType<typeof ownKeys>>[number]
const TITLE = 'Your own agent'
const accessWords: Record<KeyAccess, string> = { look: 'Look only', work: 'Look and work' }
const stateWords: Record<KeyState, string> = {
  active: 'Can call', stopped: 'Stopped', expired: 'Ended: its end date passed',
  access_ended: 'Ended: the access of the person who made it changed', not_offered: 'Ended: this app no longer offers this access',
}

/** What each choice opens, and what the agent policy says today about every action that changes something. */
async function opens(rt: Runtime, state: PolicyState, access: KeyAccess): Promise<string> {
  const scopes = offeredScopes(rt.options.ownKeys!, access)
  const tools = rt.tools.filter(tool => tool.exposure !== 'invoke' && scopes.includes(tool.scope))
  // A key is a new agent, so a rule for one agent says nothing about it.
  const document = state.document && { ...state.document, rules: state.document.rules.filter(rule => rule.agent === undefined) }
  const said = (tool: ToolDefinition) => [...new Set(tool.classes.map(cls => document ? policyAnswer(document, cls, rt.options.seed, new Map()) : 'Not answered'))]
  const lines = await Promise.all(tools.map(async tool => tool.readOnly ? { title: tool.title }
    : { title: tool.title, texts: said(tool), asks: await stillAsks(rt, state, [tool]) }))
  const unasked = lines.flatMap(({ title, texts, asks }) => !texts || asks.first || asks.each || !texts.every(text => text.startsWith('Allow')) ? []
    : title + (texts.some(text => text.endsWith('.')) ? ' (not in every case)' : ''))
  return `${unasked.length ? `<p class="meta" data-own-key-unasked>Your policy now allows these without asking you: ${escape(unasked.join(', '))}.</p>` : ''}<details><summary>What this opens</summary><ul class="items">${lines.map(({ title, texts, asks }) => `<li>${escape(title)}${texts ? `: ${escape(withAsks(texts.join(' or '), asks))}` : ''}</li>`).join('')}</ul></details>`
}

async function makeForm(rt: Runtime, state: PolicyState): Promise<string> {
  const [look, work] = await Promise.all([opens(rt, state, 'look'), opens(rt, state, 'work')])
  const choice = (access: KeyAccess, help: string) => `<label class="choice"><input type="radio" name="access" value="${access}"${access === 'look' ? ' checked' : ''} aria-describedby="access-${access}"> ${accessWords[access]}</label><div id="access-${access}"><p class="meta">${help}</p></div>${access === 'look' ? look : work}`
  return `<section aria-labelledby="make-title" data-own-key-make><h2 id="make-title">Make a key</h2><form action="${OWN_KEYS_API}" method="post" data-own-key-form>
<div class="field"><label for="key-name">Name of the agent</label><p id="key-name-help" class="meta">You see this name beside everything it does.</p><input id="key-name" name="name" required maxlength="${KEY_NAME_LENGTH}" autocomplete="off" aria-describedby="key-name-help"></div>
<fieldset class="field"><legend>What may it do?</legend>${choice('look', 'It reads. It cannot change anything.')}${offeredScopes(rt.options.ownKeys!, 'work').length ? choice('work', 'It also makes changes. Your <a href="/agents#policy-title">agent policy</a> decides which of them wait for your yes. A key never gives that yes.') : ''}</fieldset>
<div class="field"><label for="key-days">How long does it work?</label><select id="key-days" name="days">${KEY_DAYS.map(days => `<option value="${days}"${days === 30 ? ' selected' : ''}>${days} days</option>`).join('')}</select></div>
<p class="field"><button type="submit">Make key</button></p></form></section>`
}

/** Filled by the page script from the one answer that carries the key. The server never writes it into a page. */
function handOver(rt: Runtime): string {
  const part = (id: string, label: string, help = '') => `<div class="field"><h3 id="${id}-label">${label}</h3>${help ? `<p class="meta">${help}</p>` : ''}<pre id="${id}" class="words" tabindex="0" role="region" aria-labelledby="${id}-label"></pre><button type="button" class="secondary" data-copy="${id}" aria-describedby="${id}-label">Copy</button></div>`
  return `<section aria-labelledby="made-title" data-own-key-made hidden><h2 id="made-title" tabindex="-1">Your key is ready</h2>
<p><strong>This key is shown only this once.</strong> Give it to your agent now. Whoever holds it can do what it opens, so keep it out of chats and shared files.</p><p data-key-ends></p>
${onlyThisComputer(rt.options.origin) ? '<p class="notice" data-this-computer>This address works only on this computer, while the app is running. Your agent must run here too.</p>' : ''}
${part('key-address', 'Address')}${part('key-token', 'Key', 'The agent sends it as a bearer token.')}${part('key-claude-code', 'Claude Code', `Run this in a terminal. If ${escape(rt.options.seed)} already exists there, first run: claude mcp remove --scope user ${escape(rt.options.seed)}`)}${part('key-codex', 'Codex', `Add this to ~/.codex/config.toml, in place of any earlier [mcp_servers.${escape(rt.options.seed)}].`)}
<p class="field"><button type="button" data-own-key-done>I have saved it</button></p></section>`
}

function keyItem(rt: Runtime, key: OwnKey, person: Person): string {
  const row: AuditRow | null = key.last && JSON.parse(key.last.row)
  const link = row?.approval ? `<a href="/agents/approvals/${escape(encodeURIComponent(row.approval.id))}">${escape(actionName(rt, row.tool, row.resource))}</a>` : row && escape(actionName(rt, row.tool, row.resource))
  const maker = key.made_by.id === person.id ? '' : ` by ${escape(key.made_by.name ?? 'someone no longer here')}`
  const live = key.state === 'active' || key.state === 'access_ended' || key.state === 'not_offered'
  return `<li data-own-key="${escape(key.id)}" data-own-key-state="${key.state}"><p class="row-title">${escape(key.name)} <span class="tag">${accessWords[key.access]}</span></p>
<p class="meta">${stateWords[key.state]}${key.stopped_at ? ` ${time(key.stopped_at)}` : ''} · made ${time(key.made_at)}${maker}${key.state === 'stopped' ? '' : ` · end date ${time(key.ends_at)}`}</p>
<p class="meta" data-own-key-used>${key.last_used_at ? `Last used ${time(key.last_used_at)}` : 'Not used yet'}</p>
${row && link ? `<p data-own-key-last>Last action: ${link} <span class="meta">${escape(workStatus(rt, key.last!, row))} · ${time(row.at)}</span></p>` : ''}
${live ? action(`/agents/api/agents/${encodeURIComponent(key.agent)}/revoke`, 'Stop', `data-own-key-stop aria-label="Stop ${escape(key.name)}"`) : ''}</li>`
}

function keyList(rt: Runtime, keys: OwnKey[], person: Person): string {
  const items = (list: OwnKey[]) => `<ul class="stack">${list.map(key => keyItem(rt, key, person)).join('')}</ul>`
  const active = keys.filter(key => key.state === 'active'), ended = keys.filter(key => key.state !== 'active')
  return `<section aria-labelledby="keys-title"><h2 id="keys-title">Keys</h2>${active.length ? `<p class="meta">Stop ends a key at once. Its next call is refused, and what it asked for can no longer run.</p>${items(active)}` : '<p class="muted">No key works now.</p>'}${ended.length ? `<details data-own-keys-ended><summary>Ended keys: ${ended.length}</summary>${items(ended)}</details>` : ''}</section>`
}

/** A key outlives the session that makes it, so its owner confirms first. The mailed link brings them back here. */
const confirmFirst = `<section aria-labelledby="confirm-title" data-own-key-confirm><h2 id="confirm-title">To make a key, confirm it is you</h2><p>Open the link we mail you in this browser. It brings you back here, and you can make keys for 10 minutes.</p><form method="post" action="/auth/step-up"><input type="hidden" name="action" value="credentials:mint"><input type="hidden" name="returnTo" value="/agents/keys"><p><button type="submit">Mail me a link</button></p></form></section>`

/** GET /agents/keys: the owner lets an agent in, sees what it did last and stops it. */
export async function ownKeysPage(rt: Runtime, request: Request, person: Person): Promise<Response> {
  if (businessRole(rt.options.people, person) !== 'owner') return shell(rt, TITLE, `<h1>${TITLE}</h1><p>Only an owner can let an agent in.</p><a href="/agents">Open Agents</a>`, 403)
  const [state, keys, shown, now] = await Promise.all([policyState(rt), ownKeys(rt), personProven(rt, request), confirmed(rt, request)])
  const proven = shown && now
  const refusal = policyRefusal(rt, state)
  const waits = refusal && `<p class="notice" data-own-keys-wait="${refusal.code}">${refusal.code === 'agents_paused' ? 'Agents are paused, so no key can call until you resume them.' : 'The agent policy is not complete, so some calls are refused.'} <a href="/agents">Open Agents</a></p>`
  return shell(rt, TITLE, `<h1>${TITLE}</h1><p class="lead">Make a key, give it to an agent you run, such as Claude Code or Codex, and stop it when you like. It works under the same rules as every other agent here.</p>${waits ?? ''}${proven ? handOver(rt) + await makeForm(rt, state) : shown ? confirmFirst : openFromBusiness(rt, 'make a key')}${keyList(rt, keys, person)}<p><a href="/agents">Open Agents</a></p>${zone}`, 200, false, proven ? ownKeyScript : '')
}
