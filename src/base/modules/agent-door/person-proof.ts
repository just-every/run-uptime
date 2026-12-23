import { businessRunning } from './business-state.ts'
import { error } from './errors.ts'
import type { Runtime } from './types.ts'

/** A decision needs a session that shows the person is there, not only that somebody holds the deployment. An app
 * whose people adapter has no `provesPerson` lets every session of its people decide. */
export const personProven = async (rt: Runtime, request: Request) =>
  !rt.options.people.provesPerson || await rt.options.people.provesPerson(request) === true

/** The refusal of a decision from a session that only reads, or null. */
export const unproven = async (rt: Runtime, request: Request): Promise<Response | null> =>
  await personProven(rt, request) ? null : error('person_proof_required', 403)

/** Whether a page asks for an Open in place of its buttons. A Business that stopped has none to give. */
export const asksForOpen = async (rt: Runtime, request: Request) =>
  !await personProven(rt, request) && (!rt.options.trust || await businessRunning(rt.options.people))
