import {canonical} from '../definitions/format.ts'
import {routePolicy, type RoutePolicy} from '../alert-routes-policy.ts'

// A later move meets checks an earlier one brought in. Three versions of each are compared: as that move set it up, as it
// is here now, and as the new capture has it. What was edited here stays, and everything else follows Pingdom.

export type Change = {field: string; applied: boolean; from?: string | number | boolean; to?: string | number | boolean}
/** What a move remembers of one check. The settings themselves stay in the check's own revisions and its route's changes. */
export type Moved = {
 id: string; revision: number; route?: number
 /** The revision and route revision that hold Pingdom's own settings, where edits kept from here were laid over them. */
 base?: number; routeBase?: number
 /** Its owner paused it here, and the move left it paused. */
 paused?: true
 /** For a check that a later move left alone: when the move that brought it in was undone. */
 undoneAt?: number
}

// Fields that only make sense together are kept, or replaced, together.
const LOCATIONS = ['probes', 'regions', 'assignments', 'externalCheck', 'failureQuorum']
const INTERVAL = ['intervalMs', 'freshnessMs']
const TARGET = ['type', 'network', 'privateGrantRef', 'url', 'method', 'request', 'tlsTrust', 'assertions', 'timeoutMs', 'slow',
 'heartbeat', 'api', 'mail', 'flow', 'pagespeed', 'tcp', 'udp', 'dns', 'tls', 'domain', 'ping', 'catalog']
const text = (value: unknown) => JSON.stringify(canonical(value)) ?? ''

function comparable(definition: any, field: string) {
 const own = definition.externalCheck === 'own'
 if (field === 'externalCheck') return own
 // A location's label and its copy of the installation's external check follow Settings. Neither is an edit of the check.
 if (field === 'assignments') return Object.fromEntries(Object.entries<any>(definition.assignments ?? {}).map(([probe, a]) =>
  [probe, {runnerId: a.runnerId, ...(a.region ? {region: a.region} : {}), ...(own ? {canaryUrl: a.canaryUrl ?? null} : {})}]))
 return definition[field]
}

export function mergeCheck(moved: any, here: any, pingdom: any) {
 const all = [moved, here, pingdom], oneType = all.every(d => d.type === pingdom.type)
 const groups = new Map<string, string[]>()
 for (const field of new Set(all.flatMap(d => Object.keys(d)))) {
  if (field === 'enabled') continue
  const name = LOCATIONS.includes(field) ? 'locations' : INTERVAL.includes(field) ? 'intervalMs' : !oneType && TARGET.includes(field) ? 'type' : field
  groups.set(name, [...groups.get(name) ?? [], field])
 }
 const definition: any = {}, kept: string[] = [], changes: Change[] = []
 for (const [name, fields] of groups) {
  const value = (d: any, only = fields) => text(only.map(field => [field, comparable(d, field) ?? null]))
  const edited = value(here) !== value(moved) && value(here) !== value(pingdom)
  // How long a result counts follows from the interval, so it is no change of its own.
  const named = fields.filter(field => field !== 'freshnessMs')
  if (value(pingdom, named) !== value(moved, named)) changes.push({field: name, applied: !edited, ...plain(moved[name], pingdom[name])})
  if (edited) kept.push(name)
  for (const field of fields) {
   const source = edited ? here : pingdom
   if (Object.hasOwn(source, field)) definition[field] = source[field]
  }
 }
 return {definition, kept, changes}
}

const scalar = (value: unknown): value is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof value)
export const plain = (from: unknown, to: unknown) => scalar(from) && scalar(to) ? {from, to} : {}

/** Who is alerted, and when, without the revision and without the hold a move puts on every alert. */
const list = ({mode, destinationIds, teamIds, contactSettings, fallback, quietHours, filters: {origins: _, ...filters}}: RoutePolicy) =>
 text({mode, destinationIds: [...destinationIds].sort(), teamIds, contactSettings, fallback, quietHours, filters})

export function mergeRoute(moved: RoutePolicy | undefined, here: RoutePolicy, pingdom: RoutePolicy) {
 const edited = list(here) !== list(pingdom) && (!moved || list(here) !== list(moved))
 // Without the list as it was moved in, the one here is taken for an edit and Pingdom's for a change.
 const changed = moved ? list(pingdom) !== list(moved) : edited
 return {edited, changed}
}

/** The alert list a move writes: Pingdom's recipients, with every alert held. */
export const heldRoute = (id: string, destinationIds: string[], contactSettings: unknown, revision: number, now: number) => routePolicy({
 scope_kind: 'monitor', scope_value: id, mode: 'selected', destination_ids: JSON.stringify(destinationIds),
 contact_settings: JSON.stringify(contactSettings), filters: '{"origins":[]}', revision, updated_at: now,
})
