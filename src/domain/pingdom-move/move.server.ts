import {type Bindings, get, lastScheduledStart, revisionStatements} from '../control.server.ts'
import {joinedReads} from '../joined-reads.ts'
import {type AuditActor, auditStatement, mutationGuard} from '../audit.server.ts'
import {canonical, sha256} from '../definitions/format.ts'
import {planState} from '../definitions/plan.server.ts'
import {assignRunners} from '../runner-registration.server.ts'
import {HOSTED_RUNNER_ID,hostedHttp,hostedInstallation} from '../hosted-runner.ts'
import {setupReason,unstartedRunner} from '../check-setup.server.ts'
import {normalizeContactSettings} from '../contact-schedule.ts'
import {emailDestinationStatements} from '../notification-destinations.server.ts'
import {archiveInserts} from '../archive-inserts.server.ts'
// @ts-expect-error The native monitor editor shares this JavaScript validator.
import {validateDefinition} from '../policy.mjs'
import {fail,readMove} from './capture.ts'
// @ts-ignore Shared managed-region vocabulary (PROBE-001).
import {REGION_IDS} from '../region.mjs'
import type {MoveInput, MoveStage} from './stage.server.ts'
import {heldRoute,mergeCheck,mergeRoute,plain,type Change,type Moved} from './merge.ts'
import {routePolicy,type RoutePolicy} from '../alert-routes-policy.ts'
import {watchedMonitors,watchedTarget} from './watched.ts'

export async function moveReceipt(env:Bindings){
 return env.DB.prepare('SELECT digest,receipt,stage_id,agent_ref,undo_state,undo_receipt FROM pingdom_move_receipts WHERE singleton=1')
  .first<{digest:string;receipt:string;stage_id:string|null;agent_ref:string|null;undo_state:string;undo_receipt:string|null}>()
}

// Preview binds the source bytes and destination placement together. One D1 transaction publishes
// configuration, routing, sourced history and the replay receipt before any schedule can see them.
// A running installation can receive the move: imported contacts are reached only by their own
// imported routes (never by an 'all' route), and a check a local monitor already watches arrives paused.
// After an undo a new move may come in. What the undone one left is used again: a paused check follows the new capture except
// for what was edited here (merge.ts), with its alerts held, a contact keeps its state here, and history only grows by what comes
// after the part already here. The preview names every change at Pingdom and every kept edit. `replace` is the yes to give up the
// edits of the checks it names. An imported check that somebody resumed since is theirs: it stays as it is and counts as
// already watched.
export async function pingdomMove(env:Bindings,input:MoveInput,actor:AuditActor,apply:boolean,stage?:MoveStage,prior?:Awaited<ReturnType<typeof moveReceipt>>){
 const placement=input.locations??{}
 if(typeof placement!=='object'||Array.isArray(placement)||Object.values(placement).some(id=>typeof id!=='string'))fail('locations must map source region filters to installed runner IDs or to managed regions')
 const fileDigest=await sha256(JSON.stringify(canonical(input.capture)))
 const replace=new Set(input.replace??[])
 const sourceDigest=await sha256(JSON.stringify([fileDigest,canonical(placement),...(replace.size?[[...replace].sort((a,b)=>a-b)]:[])]))
 if(prior===undefined)prior=await moveReceipt(env)
 if(prior&&!prior.undo_receipt){
  if(prior.digest!==sourceDigest)fail('This installation already completed a different Pingdom move. No source or local edit was overwritten')
  const receipt=JSON.parse(prior.receipt)
  if(apply&&input.digest!==receipt.digest)fail('Apply needs the reviewed digest')
  return {...receipt,unchanged:true,undone:false}
 }
 const move=readMove(input.capture)
 const reads=joinedReads(env.DB),state=await planState({...env,DB:reads})
 if(!state.first)fail('Wait for the installation runner, then preview the move again')
 const statements:D1PreparedStatement[]=[], now=Date.now(), ids:{source:number,target:string}[]=[], people:{source:number,target:string,enabled:boolean}[]=[]
 const revisions:Moved[]=[], broughtBack:{source:number;name:string;monitorId:string;pingdomChanges:Change[];keptEdits:string[];replacedEdits?:string[]}[]=[]
 const own=new Map(await Promise.all(move.checks.map(async check=>[check.id,await stableId(['check',check.id])] as const)))
 const before=earlierMove(prior,state.monitors,[...own.values()]), left=await leftovers({...env,DB:reads},prior?state.monitors:[],before,new Set(own.values()))
 const watched=watchedMonitors(state.monitors.filter(m=>!left.paused.has(m.id))), alreadyWatched:{source:number;name:string;localMonitor:{id:string;name:string};pingdomChanges?:Change[]}[]=[]
 for(const source of replace){
  const id=own.get(source)??fail('replace names check '+source+', which is not in these files')
  if(!left.paused.has(id))fail('replace names check '+source+(left.running.has(id)?', which runs here. Pause it first to let Pingdom\'s settings replace yours':', which has no earlier settings here to replace'))
 }
 const targets=new Map<number,{id:string,mailbox:string,severities:Set<string>,enabled:boolean}[]>()
 const counts={checks:move.checks.length,activeChecks:0,contacts:move.contacts.length,teams:move.teams.size,emailDestinations:0,enabledDestinations:0,routes:0,windowDefinitions:move.maintenanceRefused?null:move.windows.length,windowAssignments:0,historyIntervals:0,unknownIntervals:0,outages:0}
 for(const c of move.contacts){
  const emails=[]
  for(const [mailbox,{address,severities}] of c.emails){
   let id='',here:{enabled:number;deleted_at:number|null}|undefined
   // A contact removed here since keeps its closed record. The person comes in as a new contact.
   for(let again=0;!id||here?.deleted_at;again++){id='pingdom-contact-'+await stableId(['contact',c.id,address,...(again?[again]:[])]);here=left.contacts.get(id)}
   const enabled=here?Boolean(here.enabled):c.enabled
   if(!here)statements.push(...await emailDestinationStatements(env,id,c.name,address,c.enabled,now))
   else if(enabled!==c.enabled)move.losses.push({kind:'contact',id:c.id,field:'paused',reason:`This contact is already here and stays switched ${enabled?'on':'off'}, unlike in Pingdom`})
   emails.push({id,mailbox,severities,enabled})
   people.push({source:c.id,target:id,enabled})
   counts.emailDestinations++
   if(enabled)counts.enabledDestinations++
  }
  targets.set(c.id,emails)
 }
 const batches:any[]=[],rows:any[]=[],continued:D1PreparedStatement[]=[]
 for(const check of move.checks){
  const id=own.get(check.id)!, filters=[...new Set<string>(check.filters)]
  if(filters.length>3)fail('Check '+check.id+' exceeds three installed locations')
  const runnerIds=new Set<string>(), unplaced:string[]=[], regionIds:string[]=[]
  const definition=validateDefinition(check.definition,[]), hosted=hostedInstallation(env)&&hostedHttp(definition)
  // Nobody runs the private location a hosted installation starts with, so a check the Worker cannot run gets one that joined, or
  // none: it then arrives paused with the reason (check-setup.server.ts).
  const unstarted=hosted?undefined:unstartedRunner(state.runners), joined=state.runners.find(r=>r.runner_id!==HOSTED_RUNNER_ID&&r.last_contact_at!==null&&!r.revoked_at)
  for(const filter of filters){
   if(!Object.hasOwn(placement,filter)){unplaced.push(filter);continue}
   // A filter mapped to a managed region (us-east, europe, ...) is checked from whichever location Uptime has observed there.
   if(REGION_IDS.includes(placement[filter])){if(regionIds.includes(placement[filter]))fail('Distinct regions require distinct managed regions on '+check.id);regionIds.push(placement[filter]);continue}
   const runner=state.runners.find(r=>r.runner_id===placement[filter]&&!r.revoked_at)
   if(!runner)fail('Check '+check.id+' needs an installed runner mapping for '+filter)
   if(runnerIds.has(runner!.runner_id))fail('Distinct regions require distinct installed runners on '+check.id)
   runnerIds.add(runner!.runner_id)
  }
  if(regionIds.length&&(runnerIds.size||unplaced.length))fail('Check '+check.id+' maps some region filters to managed regions and others to runners or nothing; map all of its filters the same way')
  if(!regionIds.length&&(!filters.length||unplaced.length)){
   const preferred=unstarted?joined
    :state.runners.find(r=>r.runner_id===(hosted?HOSTED_RUNNER_ID:state.first)&&!r.revoked_at)??fail('Check '+check.id+' needs an active installation location')
   if(preferred)runnerIds.add(preferred.runner_id)
   for(const filter of unplaced)move.losses.push({kind:'check',id:check.id,field:'probe_filters',reason:filter+' has no configured equivalent. '+(preferred?'Assigned to '+preferred.network_label:'No location was assigned')})
  }
  const waiting=!regionIds.length&&[...runnerIds].every(runnerId=>runnerId===unstarted)
  if(waiting){runnerIds.clear();move.losses.push({kind:'check',id:check.id,field:'location',reason:setupReason({...definition,enabled:false})})}
  const assignments=Object.fromEntries([...runnerIds].map((runnerId,index)=>[['local-a','local-b','local-c'][index],runnerId]))
  const probes=regionIds.length?['local-a','local-b','local-c'].slice(0,regionIds.length):waiting?['local-a']:Object.keys(assignments)
  const resumed=left.running.get(id),active=definition.enabled&&!waiting
  const assign=(raw:any,given:any,previous?:any)=>assignRunners(state.runners,state.first!,validateDefinition(raw,[]),{assignments:given},state.external,!state.demo,state.origin,{now:Date.now(),staleMs:state.staleMs,hosted:state.hosted},previous)
  const enabledFor=(target:any)=>active&&!resumed&&!watched.get(watchedTarget(target)??'')
  const pingdom=assign({...check.definition,probes,...(regionIds.length?{regions:regionIds}:{}),enabled:enabledFor(check.definition)},regionIds.length?undefined:assignments)
  const {old,started}=left.saved.get(id)??{old:null,started:null},base=left.moved.get(id)
  // What this check became here since the earlier move, laid over what Pingdom says now.
  let def=pingdom,kept:string[]=[],changes:Change[]=[],stays=false
  const yes=replace.has(check.id),replaced:string[]=[],merged=old&&base?mergeCheck(base.definition,old.definition,pingdom):null
  if(old&&base&&merged&&yes){
   replaced.push(...merged.kept,...(base.paused&&pingdom.enabled?['enabled']:[]));changes=merged.changes.map(change=>({...change,applied:true}))
  }else if(old&&base&&merged){
   kept=merged.kept;changes=merged.changes;stays=base.paused
   const on=enabledFor(merged.definition)
   if(on!==base.definition.enabled)changes.push({field:'enabled',applied:!stays,from:base.definition.enabled,to:on})
   if(kept.length){
    const located=kept.includes('locations')||kept.includes('type')
    const {assignments:_,externalCheck:__,...raw}=merged.definition
    try{def=assign(located?{...merged.definition,enabled:on&&!stays}:{...raw,enabled:on&&!stays},located?merged.definition.assignments:regionIds.length?undefined:assignments,old.definition)}
    catch(error){fail(`Check ${check.id} (${old.definition.name}) keeps your edits to ${kept.join(', ')}, and they do not fit what changed at Pingdom: ${(error as Error).message.replace(/\.?$/,'.')} Change the check in Uptime, or let Pingdom's settings replace it by naming it in replace`)}
   }else def={...pingdom,enabled:on&&!stays}
   if(stays&&on)kept=[...kept,'enabled']
  }
  const localMonitor=resumed??watched.get(watchedTarget(def)??'')
  const missed=resumed&&base?mergeCheck(base.definition,base.definition,{...pingdom,enabled:active}).changes.concat(active===base.definition.enabled?[]:[{field:'enabled',applied:false,...plain(base.definition.enabled,active)}]).map(change=>({...change,applied:false})):[]
  if(localMonitor)alreadyWatched.push({source:check.id,name:check.definition.name,localMonitor,...(missed.length?{pingdomChanges:missed}:{})})
  const selected=new Map<string,{id:string,enabled:boolean}>()
  for(const source of check.recipients){
   const items=targets.get(source)
   if(!items){move.losses.push({kind:'rule',id:check.id,field:'userids.'+source,reason:'Contact missing from saved list (for example a deleted contact). No recipient created'});continue}
   for(const item of items.filter(t=>t.severities.has(check.severity))){
    const prev=selected.get(item.mailbox)
    if(prev)move.losses.push({kind:'rule',id:check.id,field:'userids.'+source,reason:'Shared email target selected once on this route'})
    if(!prev||item.enabled&&!prev.enabled)selected.set(item.mailbox,item)
   }
  }
  const destinationIds=[...selected.values()].map(t=>t.id).sort()
  if(destinationIds.length>100)fail('Check '+check.id+' exceeds 100 route recipients')
  const settings=normalizeContactSettings(Object.fromEntries(destinationIds.map(key=>[key,{delayMinutes:0,repeatMinutes:check.repeatMinutes,maxRepeats:null,recovery:check.recovery}])),destinationIds)
  ids.push({source:check.id,target:id})
  if(!resumed){
   const entry:Moved={id,revision:0,...(stays?{paused:true as const}:{})}
   // Pingdom's own settings go into the check's history before the edits kept over them, so that the next move can tell the two
   // apart again, and the owner can too.
   let last=old
   if(old&&kept.some(field=>field!=='enabled')){
    const asMoved={...pingdom,enabled:def.enabled},first=await revisionStatements(env,asMoved,old,id,now,actor,{started})
    statements.push(...first.statements);entry.base=first.revision;last={...old,revision:first.revision,definition:asMoved}
   }
   const revision=await revisionStatements(env,def,last,id,now,actor,{started})
   entry.revision=revision.revision
   statements.push(...revision.statements)
   const here=left.routes.get(id),held=heldRoute(id,destinationIds,settings,(here?.revision??0)+1,now)
   let route=held
   if(here){
    const list=mergeRoute(left.lists.get(id),here,held)
    if(yes&&list.edited)replaced.push('alertList')
    // A route that hands its alerts on cannot hold them. It would alert at once, so Pingdom's contacts take its place until it is opened.
    const keeps=!yes&&list.edited&&here.mode!=='inherit'
    if(!yes&&list.edited&&!keeps)move.losses.push({kind:'rule',id:check.id,field:'alertList',reason:'Here this check followed the alerts of its service, group or installation. Such alerts cannot be held, so it has Pingdom\'s contacts, held. Set it back when you open its alerts'})
    if(list.changed)changes.push({field:'alertList',applied:!keeps})
    if(keeps){
     kept=[...kept,'alertList'];entry.routeBase=held.revision
     route={...here,filters:{...here.filters,origins:[]},namedRouteId:null,revision:held.revision+1,updatedAt:now}
     statements.push(env.DB.prepare('INSERT INTO alert_route_changes VALUES(?,?,?,?,?,?,?)').bind(crypto.randomUUID(),'monitor',id,JSON.stringify(held),JSON.stringify(route),now,actor.ref))
    }
   }
   entry.route=route.revision
   if(old)broughtBack.push({source:check.id,name:check.definition.name,monitorId:id,pingdomChanges:changes,keptEdits:kept,...(yes?{replacedEdits:replaced}:{})})
   revisions.push(entry)
   // No matching alert origin means neither an imported outage nor a new check can queue a delivery.
   statements.push(...(here?[env.DB.prepare("DELETE FROM alert_routes WHERE scope_kind='monitor' AND scope_value=?").bind(id)]:[]),
    env.DB.prepare(`INSERT INTO alert_routes(scope_kind,scope_value,mode,destination_ids,contact_settings,fallback,team_ids,filters,quiet_hours,revision,updated_at)
     VALUES('monitor',?,?,?,?,?,?,?,?,?,?)`).bind(id,route.mode,JSON.stringify(route.destinationIds),JSON.stringify(route.contactSettings),JSON.stringify(route.fallback),
      JSON.stringify(route.teamIds),JSON.stringify(route.filters),route.quietHours?JSON.stringify(route.quietHours):null,route.revision,now))
   counts.activeChecks+=Number(def.enabled);counts.routes++;counts.windowAssignments+=def.maintenanceWindows.length
  }
  // Each known contiguous run has its own coverage. Gaps and unknown periods cannot inflate uptime.
  let batch:any=null
  const {covered,outage}=left.history.get(id)??{covered:0,outage:null}
  // An outage that reached the end of the earlier capture goes on, or ended, in this one. It stays one outage.
  const goesOn=outage&&check.history.find(s=>s.status==='down'&&s.from<=covered&&s.to>outage.from)
  for(const s of check.history.filter(s=>s.to>covered).map(s=>({...s,from:Math.max(s.from,covered)}))){
   counts.historyIntervals++
   // The rest of that outage stays with the part already here, whose batch then covers it all.
   if(goesOn&&s.status==='down'&&s.from===covered){batch=null;continue}
   if(s.status==='unknown')batch=null
   if(!batch||batch.coverage_to!==s.from){
    batch={id:crypto.randomUUID(),monitor_id:id,source:'Pingdom',source_monitor_id:String(check.id),file_digest:fileDigest,extracted_at:move.capturedAt,coverage_from:s.from,coverage_to:s.to,imported_at:now,restored_at:null}
    batches.push(batch)
   }
   batch.coverage_to=s.to
   // A coverage-only Pingdom batch records the exact unknown interval. It has no observed rows.
   if(s.status==='unknown'){counts.unknownIntervals++;batch=null;continue}
   const stillDown=s.status==='down'&&check.status==='down'&&s.to===move.capturedAt
   rows.push({monitor_id:id,source:'Pingdom',source_row_id:String(s.from/1000),batch_id:batch.id,kind:s.status,started_at:s.from,ended_at:stillDown?null:s.to,response_ms:null,source_duration_seconds:(s.to-s.from)/1000,author:'',comments:'',root_cause:'',included:1})
   if(s.status==='down')counts.outages++
  }
  if(outage){
   const end=goesOn?.to??covered,stillDown=goesOn&&check.status==='down'&&end===move.capturedAt
   continued.push(env.DB.prepare(`UPDATE source_history_batches SET coverage_to=MAX(coverage_to,?1) WHERE monitor_id=?2
     AND id=(SELECT batch_id FROM source_history_rows WHERE monitor_id=?2 AND source='Pingdom' AND source_row_id=?3)`).bind(end,id,outage.row),
    env.DB.prepare("UPDATE source_history_rows SET ended_at=?,source_duration_seconds=? WHERE monitor_id=? AND source='Pingdom' AND source_row_id=?")
     .bind(stillDown?null:end,(end-outage.from)/1000,id,outage.row))
  }
 }
 // Hash the actual assignments and independent canary settings too; their authority stays installation-local.
 const runnerSnapshot=state.runners.map(r=>[r.runner_id,r.network_label,r.revoked_at,r.capabilities,r.runner_id!==HOSTED_RUNNER_ID&&r.last_contact_at!==null])
 // Checks of the earlier move that these files do not touch stay as they are. Those Pingdom no longer has are named, and so
 // are those erased here, which come in anew.
 const set=new Set(revisions.map(entry=>entry.id)),wanted=new Set(own.values()),here=new Map(state.monitors.map(m=>[m.id,m.definition]))
 const untouched=before.filter(entry=>!set.has(entry.id)&&here.has(entry.id))
 const goneAtPingdom=untouched.filter(entry=>!wanted.has(entry.id)).map(({id})=>({monitorId:id,name:String(here.get(id).name),paused:!here.get(id).enabled}))
 const erased=new Set(before.filter(entry=>!here.has(entry.id)).map(entry=>entry.id))
 const comesInAnew=move.checks.filter(check=>erased.has(own.get(check.id)!)).map(check=>({source:check.id,name:String(check.definition.name)}))
 const since={...(goneAtPingdom.length?{goneAtPingdom}:{}),...(comesInAnew.length?{comesInAnew}:{})}
 const digest=await sha256(JSON.stringify(canonical({sourceDigest,runnerSnapshot,external:state.external,alreadyWatched,broughtBack,people,...since})))
 const receipt={digest,counts,checks:ids,people,duplicates:move.duplicates,alreadyWatched,broughtBack,...since,unknown:move.unknown,losses:move.losses,heldTargets:move.heldTargets,alertsHeld:true}
 if(apply){
  if(input.digest!==digest)fail('File, placement or installation changed. Preview again before applying')
  const once=mutationGuard(env,'NOT EXISTS(SELECT 1 FROM pingdom_move_receipts WHERE undo_receipt IS NULL)',[])
  // The paused duplicates were chosen against these local monitors; a change in between refuses the write.
  const localGuard=mutationGuard(env,"(SELECT COALESCE(json_group_array(id||':'||revision),'[]') FROM (SELECT id,revision FROM monitors ORDER BY id))=?",
   [JSON.stringify([...state.monitors].sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0).map(m=>m.id+':'+m.revision))])
  const checkGuard=mutationGuard(env,'(SELECT url FROM external_check WHERE id=1) IS ? AND (SELECT legacy_url FROM external_check WHERE id=1) IS ?',[state.external.url,state.external.legacyUrl])
  const runnerGuards=state.runners.map(r=>mutationGuard(env,'EXISTS(SELECT 1 FROM runners WHERE runner_id=? AND network_label=? AND revoked_at IS ? AND capabilities IS ?) ',[r.runner_id,r.network_label,r.revoked_at,r.capabilities]))
  const stageGuard=stage?[mutationGuard(env,'EXISTS(SELECT 1 FROM pingdom_move_stage WHERE id=? AND agent_ref=? AND expires_at>?)',[stage.id,stage.agentRef,Date.now()])]:[]
  await env.DB.batch([once,localGuard,checkGuard,...runnerGuards,...stageGuard,...statements,...archiveInserts(env,new Map([['source_history_batches',batches],['source_history_rows',rows]])),...continued,
   env.DB.prepare('DELETE FROM pingdom_move_receipts WHERE undo_receipt IS NOT NULL'),
   env.DB.prepare('INSERT INTO pingdom_move_receipts(singleton,digest,receipt,stage_id,agent_ref,undo_state) VALUES(1,?,?,?,?,?)')
    .bind(sourceDigest,JSON.stringify(receipt),stage?.id??null,stage?.agentRef??null,JSON.stringify({revisions,...(untouched.length?{earlier:untouched}:{})})),
   env.DB.prepare('DELETE FROM pingdom_move_stage WHERE singleton=1'),auditStatement(env,actor,'pingdom_move_apply','import')])
 }
 return {...receipt,unchanged:false}
}
type SavedCheck={old:NonNullable<Awaited<ReturnType<typeof get>>>;started:number|null}
/** The saved checks a move is about to change, with what a new revision of each needs. A deleted one is left out. */
export async function savedChecks(env:Bindings,ids:string[]){
 const rows=await Promise.all(ids.map(async id=>[id,...await Promise.all([get(env,id),lastScheduledStart(env,id)])] as const))
 return new Map(rows.flatMap(([id,old,started]):[string,SavedCheck][]=>old?[[id,{old,started}]]:[]))
}
/** The checks the undone move and those before it brought in. One without an entry was left alone by a later move of an earlier
 * version: its first revision is what its move set up. */
function earlierMove(prior:Awaited<ReturnType<typeof moveReceipt>>,monitors:{id:string}[],own:string[]):Moved[]{
 if(!prior?.undo_receipt)return []
 const {revisions=[],earlier=[]}=JSON.parse(prior.undo_state) as {revisions?:Moved[];earlier?:Moved[]},{undoneAt}=JSON.parse(prior.undo_receipt)
 const known=[...earlier,...revisions.map(entry=>({...entry,undoneAt}))],ids=new Set(known.map(entry=>entry.id)),here=new Set(monitors.map(m=>m.id))
 return [...known,...own.filter(id=>here.has(id)&&!ids.has(id)).map(id=>({id,revision:1,undoneAt}))]
}
/** What an earlier move left here: its checks, by whether they run, how it had set them up, and the contacts, routes and history
 * a new move meets. */
async function leftovers(env:Bindings,monitors:{id:string;definition:any}[],before:Moved[],wanted:Set<string>){
 const entries=new Map(before.map(entry=>[entry.id,entry])),mine=monitors.filter(m=>entries.has(m.id)),paused=new Set(mine.filter(m=>!m.definition.enabled).map(m=>m.id))
 const asked=before.filter(entry=>wanted.has(entry.id)),versions=(of:(entry:Moved)=>number)=>JSON.stringify(asked.map(entry=>[entry.id,of(entry)]))
 const [contact,route,covered,saved,bases,pauses,lists]=mine.length?await Promise.all([env.DB.prepare("SELECT id,enabled,deleted_at FROM notification_destinations WHERE id GLOB 'pingdom-contact-*'").all<any>(),
  env.DB.prepare("SELECT * FROM alert_routes WHERE scope_kind='monitor'").all<any>(),
  env.DB.prepare(`SELECT b.monitor_id id,b.covered,r.source_row_id,r.started_at FROM (SELECT monitor_id,MAX(coverage_to) covered FROM source_history_batches WHERE source='Pingdom' GROUP BY monitor_id) b
   LEFT JOIN source_history_rows r ON r.monitor_id=b.monitor_id AND r.source='Pingdom' AND r.kind='down' AND (r.ended_at IS NULL OR r.ended_at=b.covered) ORDER BY r.started_at`).all<any>(),
  savedChecks(env,[...paused].filter(id=>wanted.has(id))),
  env.DB.prepare("SELECT r.monitor_id id,r.definition FROM json_each(?) w JOIN revisions r ON r.monitor_id=json_extract(w.value,'$[0]') AND r.revision=json_extract(w.value,'$[1]')").bind(versions(entry=>entry.base??entry.revision)).all<any>(),
  // The revision that paused each paused check, and stayed.
  env.DB.prepare(`SELECT r.monitor_id id,MIN(r.revision) revision,r.created_at FROM json_each(?) w JOIN revisions r ON r.monitor_id=json_extract(w.value,'$[0]')
   WHERE r.revision>COALESCE((SELECT MAX(o.revision) FROM revisions o WHERE o.monitor_id=r.monitor_id AND json_extract(o.definition,'$.enabled')=1),0) GROUP BY r.monitor_id`).bind(versions(entry=>entry.revision)).all<any>(),
  // The alert list as it was moved in, where it was changed since.
  env.DB.prepare(`SELECT c.scope_value id,c.previous_policy policy FROM json_each(?) w JOIN alert_route_changes c ON c.scope_kind='monitor' AND c.scope_value=json_extract(w.value,'$[0]')
   AND json_extract(c.previous_policy,'$.revision')=json_extract(w.value,'$[1]') ORDER BY c.changed_at`).bind(versions(entry=>entry.routeBase??entry.route??1)).all<any>()]):[]
 const routes=new Map<string,RoutePolicy>(route?.results.map(row=>[row.scope_value,routePolicy(row)])),pausedBy=new Map(pauses?.results.map(row=>[row.id,row]))
 const ownerPaused=({id,revision,paused,undoneAt}:Moved)=>{const by=pausedBy.get(id);return by!==undefined&&(by.revision>revision?by.created_at!==undoneAt:paused===true)}
 return {moved:new Map<string,{definition:any;paused:boolean}>(bases?.results.map(row=>[row.id,{definition:JSON.parse(row.definition),paused:ownerPaused(entries.get(row.id)!)}])),
  lists:new Map<string,RoutePolicy>([...asked.flatMap(({id,route=1,routeBase=route}):[string,RoutePolicy][]=>routes.get(id)?.revision===routeBase?[[id,routes.get(id)!]]:[]),...(lists?.results??[]).map((row):[string,RoutePolicy]=>[row.id,JSON.parse(row.policy)])]),
  saved:saved??new Map<string,SavedCheck>(),contacts:new Map<string,{enabled:number;deleted_at:number|null}>(contact?.results.map(row=>[row.id,row])),
  routes,
  history:new Map<string,{covered:number;outage:{row:string;from:number}|null}>(covered?.results.map(row=>[row.id,{covered:row.covered,outage:row.source_row_id===null?null:{row:row.source_row_id,from:row.started_at}}])),
  paused,running:new Map(mine.filter(m=>m.definition.enabled).map(m=>[m.id,{id:m.id,name:String(m.definition.name)}]))}
}
async function stableId(identity:(string|number)[]){
 const hash=await sha256(JSON.stringify(['Pingdom',...identity]))
 return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-')
}
