import {type Bindings, MONITOR_LIMIT, revisionStatements} from '../control.server.ts'
import {type AuditActor, auditStatement, mutationGuard} from '../audit.server.ts'
import {canonical, sha256} from '../definitions/format.ts'
import {planState} from '../definitions/plan.server.ts'
import {assignRunners} from '../runner-registration.server.ts'
import {CHECKER_FRESH_MS} from '../checker-status.ts'
import {HOSTED_RUNNER_ID,hostedHttp,hostedInstallation} from '../hosted-runner.ts'
import {normalizeContactSettings} from '../contact-schedule.ts'
import {emailDestinationStatements} from '../notification-destinations.server.ts'
import {archiveInserts} from '../archive-inserts.server.ts'
// @ts-expect-error The native monitor editor shares this JavaScript validator.
import {validateDefinition} from '../policy.mjs'
import {fail,readMove} from './capture.ts'
// @ts-ignore Shared managed-region vocabulary (PROBE-001).
import {REGION_IDS} from '../region.mjs'
import type {MoveInput, MoveStage} from './stage.server.ts'
import {watchedMonitors,watchedTarget} from './watched.ts'

export async function moveReceipt(env:Bindings){
 return env.DB.prepare('SELECT digest,receipt,stage_id,agent_ref,undo_state,undo_receipt FROM pingdom_move_receipts WHERE singleton=1')
  .first<{digest:string;receipt:string;stage_id:string|null;agent_ref:string|null;undo_state:string;undo_receipt:string|null}>()
}

// Preview binds the source bytes and destination placement together. One D1 transaction publishes
// configuration, routing, sourced history and the replay receipt before any schedule can see them.
// A running installation can receive the move: imported contacts are reached only by their own
// imported routes (never by an 'all' route), and a check a local monitor already watches arrives paused.
export async function pingdomMove(env:Bindings,input:MoveInput,actor:AuditActor,apply:boolean,stage?:MoveStage){
 const placement=input.locations??{}
 if(typeof placement!=='object'||Array.isArray(placement)||Object.values(placement).some(id=>typeof id!=='string'))fail('locations must map source region filters to installed runner IDs or to managed regions')
 const fileDigest=await sha256(JSON.stringify(canonical(input.capture)))
 const sourceDigest=await sha256(JSON.stringify([fileDigest,canonical(placement)]))
 const prior=await moveReceipt(env)
 if(prior){
  if(prior.digest!==sourceDigest)fail('This installation already completed a different Pingdom move. No source or local edit was overwritten')
  const receipt=JSON.parse(prior.receipt)
  if(apply&&input.digest!==receipt.digest)fail('Apply needs the reviewed digest')
  return {...receipt,unchanged:true,undone:Boolean(prior.undo_receipt)}
 }
 const move=readMove(input.capture)
 const state=await planState(env)
 if(!state.first)fail('Wait for the installation runner, then preview the move again')
 const statements:D1PreparedStatement[]=[], now=Date.now(), ids:{source:number,target:string}[]=[], people:{source:number,target:string,enabled:boolean}[]=[]
 const revisions:{id:string;revision:number}[]=[]
 const watched=watchedMonitors(state.monitors), alreadyWatched:{source:number;name:string;localMonitor:{id:string;name:string}}[]=[]
 const targets=new Map<number,{id:string,mailbox:string,severities:Set<string>,enabled:boolean}[]>()
 const counts={checks:move.checks.length,activeChecks:0,contacts:move.contacts.length,teams:move.teams.size,emailDestinations:0,enabledDestinations:0,routes:0,windowDefinitions:move.maintenanceRefused?null:move.windows.length,windowAssignments:0,historyIntervals:0,unknownIntervals:0,outages:0}
 for(const c of move.contacts){
  const emails=[]
  for(const [mailbox,{address,severities}] of c.emails){
   const id='pingdom-contact-'+await stableId(['contact',c.id,address])
   statements.push(...await emailDestinationStatements(env,id,c.name,address,c.enabled,now))
   emails.push({id,mailbox,severities,enabled:c.enabled})
   people.push({source:c.id,target:id,enabled:c.enabled})
   counts.emailDestinations++
   if(c.enabled)counts.enabledDestinations++
  }
  targets.set(c.id,emails)
 }
 const batches:any[]=[],rows:any[]=[]
 for(const check of move.checks){
  const id=await stableId(['check',check.id]), filters=[...new Set<string>(check.filters)]
  if(filters.length>3)fail('Check '+check.id+' exceeds three installed locations')
  const runnerIds=new Set<string>(), unplaced:string[]=[], regionIds:string[]=[]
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
   const hosted=hostedInstallation(env)&&!check.requestHeld&&hostedHttp(validateDefinition(check.definition,[]))
   const preferred=state.runners.find(r=>r.runner_id===(hosted?HOSTED_RUNNER_ID:state.first)&&!r.revoked_at)
    ??fail('Check '+check.id+' needs an active installation location')
   runnerIds.add(preferred.runner_id)
   for(const filter of unplaced)move.losses.push({kind:'check',id:check.id,field:'probe_filters',reason:filter+' has no configured equivalent. Assigned to '+preferred.network_label})
  }
  const assignments=Object.fromEntries([...runnerIds].map((runnerId,index)=>[['local-a','local-b','local-c'][index],runnerId]))
  const probes=regionIds.length?['local-a','local-b','local-c'].slice(0,regionIds.length):Object.keys(assignments)
  const localMonitor=watched.get(watchedTarget(check.definition)??'')
  if(localMonitor)alreadyWatched.push({source:check.id,name:check.definition.name,localMonitor})
  const raw={...check.definition,probes,...(regionIds.length?{regions:regionIds}:{}),...(localMonitor?{enabled:false}:{})}
  const def=assignRunners(state.runners,state.first!,validateDefinition(raw,[]),{assignments:regionIds.length?undefined:assignments},state.external,!state.demo,state.origin,{now:Date.now(),staleMs:CHECKER_FRESH_MS,hosted:state.hosted})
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
  const revision=await revisionStatements(env,def,null,id,now,actor)
  revisions.push({id,revision:revision.revision})
  // No matching alert origin means neither an imported outage nor a new check can queue a delivery.
  statements.push(...revision.statements,env.DB.prepare(`INSERT INTO alert_routes(scope_kind,scope_value,mode,destination_ids,contact_settings,filters,revision,updated_at)
   VALUES('monitor',?,'selected',?,?,?,1,?)`).bind(id,JSON.stringify(destinationIds),JSON.stringify(settings),JSON.stringify({origins:[]}),now))
  ids.push({source:check.id,target:id});counts.activeChecks+=Number(def.enabled);counts.routes++;counts.windowAssignments+=def.maintenanceWindows.length
  // Each known contiguous run has its own coverage. Gaps and unknown periods cannot inflate uptime.
  let batch:any=null
  for(const s of check.history){
   counts.historyIntervals++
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
 }
 if(state.monitors.length+ids.length>MONITOR_LIMIT)fail('Monitor limit exceeded')
 // Hash the actual assignments and independent canary settings too; their authority stays installation-local.
 const runnerSnapshot=state.runners.map(r=>[r.runner_id,r.network_label,r.revoked_at,r.capabilities])
 const digest=await sha256(JSON.stringify(canonical({sourceDigest,runnerSnapshot,external:state.external,alreadyWatched})))
 const receipt={digest,counts,checks:ids,people,duplicates:move.duplicates,alreadyWatched,unknown:move.unknown,losses:move.losses,heldTargets:move.heldTargets,alertsHeld:true}
 if(apply){
  if(input.digest!==digest)fail('File, placement or installation changed. Preview again before applying')
  const once=mutationGuard(env,'NOT EXISTS(SELECT 1 FROM pingdom_move_receipts)',[])
  // The paused duplicates were chosen against these local monitors; a change in between refuses the write.
  const localGuard=mutationGuard(env,"(SELECT COALESCE(json_group_array(id||':'||revision),'[]') FROM (SELECT id,revision FROM monitors ORDER BY id))=?",
   [JSON.stringify([...state.monitors].sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0).map(m=>m.id+':'+m.revision))])
  const checkGuard=mutationGuard(env,'(SELECT url FROM external_check WHERE id=1) IS ? AND (SELECT legacy_url FROM external_check WHERE id=1) IS ?',[state.external.url,state.external.legacyUrl])
  const runnerGuards=state.runners.map(r=>mutationGuard(env,'EXISTS(SELECT 1 FROM runners WHERE runner_id=? AND network_label=? AND revoked_at IS ? AND capabilities IS ?) ',[r.runner_id,r.network_label,r.revoked_at,r.capabilities]))
  const stageGuard=stage?[mutationGuard(env,'EXISTS(SELECT 1 FROM pingdom_move_stage WHERE id=? AND agent_ref=? AND expires_at>?)',[stage.id,stage.agentRef,Date.now()])]:[]
  await env.DB.batch([once,localGuard,checkGuard,...runnerGuards,...stageGuard,...statements,...archiveInserts(env,new Map([['source_history_batches',batches],['source_history_rows',rows]])),
   env.DB.prepare('INSERT INTO pingdom_move_receipts(singleton,digest,receipt,stage_id,agent_ref,undo_state) VALUES(1,?,?,?,?,?)')
    .bind(sourceDigest,JSON.stringify(receipt),stage?.id??null,stage?.agentRef??null,JSON.stringify({revisions})),
   env.DB.prepare('DELETE FROM pingdom_move_stage WHERE singleton=1'),auditStatement(env,actor,'pingdom_move_apply','import')])
 }
 return {...receipt,unchanged:false}
}
async function stableId(identity:(string|number)[]){
 const hash=await sha256(JSON.stringify(['Pingdom',...identity]))
 return [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-')
}
