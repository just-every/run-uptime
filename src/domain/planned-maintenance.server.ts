import {get,revisionStatements,type Bindings} from './control.server.ts'
import {sha} from './runner-crypto.ts'
import {auditStatement,type AuditActor} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {endMoveReference,windowChanges} from './planned-maintenance/history.server.ts'
// @ts-ignore Shared deterministic calendar and validation.
import {validateMaintenanceWindows,maintenanceOccurrences,previewRange,timestamp} from './planned-maintenance.mjs'

/** The calendar's own words about what the caller sent, never a storage or access failure. */
export class MaintenanceInputError extends Error {status=400}
/** The window is no longer what the caller read. */
export class MaintenanceChangedError extends MaintenanceInputError {status=409}
function checked<T>(validate:()=>T):T {
  try { return validate() } catch(error) { throw new MaintenanceInputError((error as Error).message) }
}
const conflict = () => Object.assign(Error('A selected monitor or the maintenance window changed since preview. Nothing was applied; preview again.'),{status:409})
function monitorIds(input:any):string[] {
  const ids = input?.monitorIds
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length || ids.some(id=>typeof id!=='string'||!id||id.length>100)) throw Error('Select 1 to 100 distinct monitor IDs')
  return [...ids].sort()
}
async function selected(env:Bindings,input:any) {
  const monitors = await Promise.all(monitorIds(input).map(id=>get(env,id)))
  if (monitors.some(monitor=>!monitor)) throw Object.assign(Error('A selected monitor no longer exists'),{status:404})
  return monitors as NonNullable<Awaited<ReturnType<typeof get>>>[]
}
async function plan(env:Bindings,input:any,checkCapacity=true) {
  const window = checked(()=>validateMaintenanceWindows([input?.window])[0]), monitors = await selected(env,input)
  for (const monitor of checkCapacity?monitors:[]) {
    if ((monitor.definition.maintenanceWindows??[]).some((existing:any)=>existing.id===window.id)) throw new MaintenanceInputError(`Maintenance window ${window.id} already exists on a selected monitor; cancel it before applying a replacement`)
    checked(()=>validateMaintenanceWindows([...(monitor.definition.maintenanceWindows??[]),window]))
  }
  const defaultRange = previewRange(window)
  const from = input.from===undefined?defaultRange.from:timestamp(input.from,'preview from')
  const to = input.to===undefined?defaultRange.to:timestamp(input.to,'preview to')
  if (to<=from || to-from>370*86400000) throw Error('Maintenance preview range must be positive and at most 370 days')
  const selection = monitors.map(monitor=>({id:monitor.id,name:monitor.definition.name,revision:monitor.revision}))
  const review = {window,scope:{kind:'selected-monitors' as const,monitorIds:selection.map(monitor=>monitor.id)},monitors:selection,from,to,
    occurrences:maintenanceOccurrences(window,from,to),dstPolicy:window.weekly?'skip-gap-first-repeat':null,durationPolicy:'fixed-elapsed-minutes' as const}
  return {monitors,review,digest:await sha(JSON.stringify(review))}
}

/** A group selection is resolved by the caller to explicit IDs. The preview
 * names that fixed selection; later group edits never expand its authority. */
export async function previewMaintenance(env:Bindings,input:any) {
  const {review,digest} = await plan(env,input)
  return {...review,digest}
}
async function commit(env:Bindings,statements:D1PreparedStatement[]) {
  try { await env.DB.batch(statements) }
  catch(error) { if (classifyStorage(error)?.class==='guard_conflict') throw conflict(); throw error }
}
export async function applyMaintenance(env:Bindings,input:any,digest:string,actor:AuditActor) {
  const planned = await plan(env,input,false)
  if (typeof digest!=='string' || planned.digest!==digest) throw conflict()
  const now = Date.now(), statements:D1PreparedStatement[] = [], changed = []
  for (const monitor of planned.monitors) {
    const definition = {...monitor.definition,maintenanceWindows:validateMaintenanceWindows([...(monitor.definition.maintenanceWindows??[]),planned.review.window])}
    const revision = await revisionStatements(env,definition,monitor,monitor.id,now,actor,{keepHeartbeatToken:true})
    statements.push(...revision.statements,auditStatement(env,actor,'maintenance_apply','monitor',crypto.randomUUID(),'1',[],now))
    changed.push({id:monitor.id,revision:revision.revision})
  }
  await commit(env,statements)
  return {appliedAt:now,digest,windowId:planned.review.window.id,monitors:changed,preview:{...planned.review,digest}}
}
/** Refuses unless this agent, for this person, planned the window as it now stands on every selected monitor: each revision that
 * planned or changed it since it was last absent must be its own, so a window somebody else planned or moved stays theirs. Returns
 * the revisions it read, so that the change applies to those only. */
export async function assertPlannedBy(env:Bindings,input:any,planner:{agent:string;person:string},verb='cancel') {
  const revisions:Record<string,number> = {}
  for (const monitor of await selected(env,input)) {
    revisions[monitor.id] = monitor.revision
    const window = plannedWindow(monitor,input.windowId)
    let held:string|undefined, authors:any[] = []
    for (const change of await windowChanges(env,monitor.id)) {
      const found = change.windows.find(item=>item.id===window.id), saved = found&&JSON.stringify(found)
      if (!saved) authors = []
      else if (saved!==held) authors.push(change.principal)
      held = saved
    }
    const other = authors.findIndex(principal=>principal?.agent?.id!==planner.agent || principal?.person?.id!==planner.person)
    if (other>=0 || !authors.length)
      throw new MaintenanceInputError(`${authors[other]?'Another agent':'A person'} planned maintenance window ${window.id} on ${monitor.definition.name}, or changed it. An agent can ${verb} only its own. Ask a person to ${verb} it on the monitor's page. Nothing was changed.`)
  }
  return revisions
}
function plannedWindow(monitor:{definition:any},windowId:unknown) {
  const window = (monitor.definition.maintenanceWindows??[]).find((window:any)=>window.id===windowId)
  if (!window) throw new MaintenanceInputError(`${monitor.definition.name} has no maintenance window ${String(windowId).slice(0,80)}. Nothing was changed. Read its windows again.`)
  return window
}
/** Every monitor that holds this same window. */
export async function coveredBy(env:Bindings,window:object):Promise<string[]> {
  return (await env.DB.prepare(`SELECT m.id FROM monitors m WHERE EXISTS(SELECT 1 FROM json_each(m.definition,'$.maintenanceWindows') w WHERE w.value=json(?)) `)
    .bind(JSON.stringify(window)).all<{id:string}>()).results.map(row=>row.id).sort()
}
const iso = (at:number) => new Date(at).toISOString()
/** Moves the end of a planned or running one-time window on every monitor it covers, and changes nothing else about it. The caller
 * names the end it read, so of two people who move it at once the second hears of the first. An agent may set an earlier end only on
 * its own window, because that takes quiet away from whoever planned it, as a cancellation does. */
export async function moveMaintenanceEnd(env:Bindings,input:any,actor:AuditActor,planner?:{agent:string;person:string}) {
  const monitors = await checkedSelection(env,input), now = Date.now(), ids = monitors.map(monitor=>monitor.id)
  const currentEndsAt = checked(()=>timestamp(input.currentEndsAt,'currentEndsAt')), endsAt = checked(()=>timestamp(input.endsAt,'endsAt'))
  const windows = monitors.map(monitor=>plannedWindow(monitor,input.windowId)), [window] = windows
  if (window.weekly) throw new MaintenanceInputError(`${window.name} is a weekly window and has no single end. Nothing was changed. To keep one occurrence quiet for longer, plan a one-time window that starts before the occurrence ends.`)
  for (const window of windows) {
    if (window.endsAt<=now) throw new MaintenanceInputError(`${window.name} ended at ${iso(window.endsAt)}, so its end can no longer move. Nothing was changed. Plan a new window.`)
    if (window.endsAt!==currentEndsAt) throw new MaintenanceChangedError(`The end of ${window.name} is ${iso(window.endsAt)} now, not ${iso(currentEndsAt)}. Nothing was changed. Read the window again and decide from its present end.`)
  }
  if (endsAt<=now) throw new MaintenanceInputError('The new end must be in the future. Nothing was changed. To end the window now, cancel it.')
  if (endsAt===window.endsAt) throw new MaintenanceInputError(`${window.name} already ends at ${iso(endsAt)}. Nothing was changed.`)
  const covered = await coveredBy(env,window)
  if (covered.length>100) throw new MaintenanceInputError(`${window.name} covers more than 100 monitors, too many to change at once. Nothing was changed. Plan another window that starts before this one ends.`)
  if (covered.join()!==ids.join()) throw new MaintenanceChangedError(`${window.name} covers ${covered.length} monitor${covered.length===1?'':'s'} and its end moves for all of them together. Nothing was changed. Name every monitor it covers.`)
  if (planner&&endsAt<window.endsAt) await assertPlannedBy(env,input,planner,'shorten')
  const statements:D1PreparedStatement[] = [], changed = []
  for (const monitor of monitors) {
    const definition = {...monitor.definition,maintenanceWindows:checked(()=>validateMaintenanceWindows(monitor.definition.maintenanceWindows.map((item:any)=>item.id===window.id?{...item,endsAt}:item)))}
    const revision = await revisionStatements(env,definition,monitor,monitor.id,now,actor,{keepHeartbeatToken:true})
    statements.push(...revision.statements,auditStatement(env,actor,'maintenance_apply','monitor',await endMoveReference(monitor.id,revision.revision),'1',[],now))
    changed.push({id:monitor.id,revision:revision.revision})
  }
  try { await env.DB.batch(statements) }
  catch(error) { if (classifyStorage(error)?.class==='guard_conflict') throw new MaintenanceChangedError('A monitor or the maintenance window changed at the same moment. Nothing was changed. Read the window again.'); throw error }
  return {movedAt:now,windowId:window.id,from:window.endsAt,endsAt,monitors:changed}
}
async function checkedSelection(env:Bindings,input:any) {
  checked(()=>monitorIds(input))
  return selected(env,input)
}
export async function cancelMaintenance(env:Bindings,input:any,actor:AuditActor) {
  if (typeof input?.windowId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(input.windowId)) throw Error('A maintenance window ID is required')
  const monitors = await selected(env,input), now = Date.now(), statements:D1PreparedStatement[] = [], changed = []
  for (const monitor of monitors) {
    if (input.revisions!==undefined && input.revisions?.[monitor.id]!==monitor.revision) throw conflict()
    const windows = monitor.definition.maintenanceWindows??[]
    if (!windows.some((window:any)=>window.id===input.windowId)) throw Error('The maintenance window is absent from a selected monitor')
    const definition = {...monitor.definition,maintenanceWindows:windows.filter((window:any)=>window.id!==input.windowId)}
    const revision = await revisionStatements(env,definition,monitor,monitor.id,now,actor,{keepHeartbeatToken:true})
    statements.push(...revision.statements,auditStatement(env,actor,'maintenance_cancel','monitor',crypto.randomUUID(),'1',[],now))
    changed.push({id:monitor.id,revision:revision.revision})
  }
  await commit(env,statements)
  return {cancelledAt:now,windowId:input.windowId,monitors:changed}
}
