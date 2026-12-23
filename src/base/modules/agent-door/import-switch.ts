import { importRefusal, importState, turnImports, type ImportState } from '../owner-claim/import-switch.mjs'
import { error, json, ToolRefusal } from './errors.ts'
import { asksForOpen } from './person-proof.ts'
import type { Runtime, ToolDefinition } from './types.ts'

// The switch for records that agents bring into a paired app. The signed Business link opens it and the owner can close
// it on Agents (modules/owner-claim/import-switch.mjs holds the rule). Company policy still decides each import.
const state = (rt: Runtime): Promise<ImportState | null> => rt.options.trust
  ? importState(rt.options.db, { setting: rt.options.imports?.setting }) : Promise.resolve(null)

/** A call marked `imports` is refused while the switch is closed, for every agent and key: before anybody is asked, and
 * again before an approved call runs. A finished call still answers its retry. */
export function guardImports(rt: Runtime, tool: ToolDefinition): ToolDefinition {
  const mark = tool.imports
  if (!mark) return tool
  return { ...tool, async classify(args, ctx, completed) {
    if (!completed && (mark === true || mark(args))) {
      const now = await state(rt)
      if (now !== null && now !== 'open') {
        const { code, message, next } = importRefusal(now, { app: rt.options.name, origin: rt.options.origin })
        throw new ToolRefusal(code, message, { next })
      }
    }
    return tool.classify(args, ctx, completed)
  } }
}

/** POST /agents/api/imports/on and /off. The caller has checked that this person is the owner. Letting records in again is a
 * decision, as resuming agents is, and shows who takes it while the Business can open the app. Turning it off needs nothing. */
export async function importsDoor(rt: Runtime, request: Request, choice: string): Promise<Response> {
  if (await state(rt) === null || !['on', 'off'].includes(choice)) return error('not_found', 404)
  if (request.method !== 'POST') return error('method_not_allowed', 405)
  if (choice === 'on' && await asksForOpen(rt, request)) return error('person_proof_required', 403)
  await turnImports(rt.options.db, choice === 'on')
  return json({ imports: await state(rt) })
}

const says: Record<ImportState, string> = {
  open: 'Agents can bring your company’s records in from files or another service. Each import still asks first where your company’s rules say so.',
  off: 'You turned this off. Agents cannot bring records in. An earlier import can still be undone.',
  paused: 'Agents are paused, so no records come in. They can come in again when you resume agents.',
  ended: 'The link to your Business ended, so no records come in. You can turn this on again for this app’s own agents.',
  deployment: 'Turned off where this app is deployed.',
}
/** The switch on the owner's Agents page. An app without a Business link shows none. */
export async function importSection(rt: Runtime): Promise<string> {
  const now = await state(rt)
  if (now === null) return ''
  const to = now === 'off' || now === 'ended' ? 'on' : 'off'
  const button = now === 'deployment' ? '' : `<form action="/agents/api/imports/${to}" method="post" data-json-action><button type="submit" class="secondary" data-imports-action="${to}">Turn ${to}</button></form>`
  return `<section aria-labelledby="imports-title" data-imports="${now}"><h2 id="imports-title">Records coming in</h2><p>${says[now]}</p>${button}</section>`
}
