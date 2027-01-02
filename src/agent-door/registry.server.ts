import {isOwnKeyAgent} from '../base/modules/agent-door/own-keys.ts'
import type {CronTrace} from '../domain/cron-telemetry.server.ts'
import type {RunnerClaim} from '../domain/attempt-claims.server.ts'
import {disposableActivity,disposableCreatorBinding} from '../domain/disposable-activity.server.ts'
import {drillConsent,drillScheduleView,scheduleDrills} from '../domain/alert-drill-schedules.server.ts'
import {executeScheduledDrill,remindDrillOwner,scheduledDrillRecord} from '../domain/alert-drill-scheduler.server.ts'
import {destinationNameFence,outsideDestinationRoutes,destinationRouteValues} from './destination-name-effects.server.ts'
import type {DestinationUpdateFence} from '../domain/notification-destinations.server.ts'
import {manualCheckEffects,manualDebtSummary} from './manual-check-effects.server.ts'
import {assertCiFile} from '../domain/ci/scope.server.ts'
import {createDiscovery,claimAdmittedDiscovery} from '../domain/discovery.server.ts'
import {assignment,mayAssign,assignments} from '../domain/access-members.server.ts'
// @ts-ignore Shared native role ceiling.
import {baseRole} from '../domain/role-permissions.mjs'
// @ts-ignore Shared beacon rules.
import {RUM_LIMITS} from '../domain/rum/privacy.mjs'
import {updateDestination,destinations} from '../domain/notification-destinations.server.ts'
import {testDestination} from '../domain/notifications.server.ts'
import {startDrill} from '../domain/alert-drills.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import {delegation} from './work.server.ts'
import {agentActorRef} from '../domain/agent-actor.ts'
import {monitorDatabase} from './monitor-authority.server.ts'
import {FlowCapacityError} from '../domain/flow-capacity.server.ts'
import {checkerStatus} from '../domain/checker-status.ts'
import {listRunners,staleMs} from '../domain/runner-registration.server.ts'
import {claimAdmittedAttempt} from '../domain/attempt-claims.server.ts'
import {monitorProof} from './proof.server.ts'
import {operatorAuth} from '../domain/operator-auth.server.ts'
import {erase} from '../domain/erasure.server.ts'
import {recogniseFile,exportDefinitions} from '../domain/definitions/index.server.ts'
import type {ToolDefinition,ToolContext,ClassAndFacts,ClassId,JsonSchemaObject} from '../base/modules/agent-door/index.ts'
import {ToolRefusal,isRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {getCheck} from '../domain/monitor-row.server.ts'
import {save,get,grants,renameRunningMonitor} from '../domain/control.server.ts'
// @ts-ignore Native monitor validation is JavaScript shared with the runner.
import {validateMonitorName} from '../domain/policy.mjs'
import {sha} from '../domain/runner-crypto.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {incidentAction} from '../domain/incident-work/actions.server.ts'
import {incidentNotes,incidentNoteSchema} from './incident-notes.server.ts'
import {findIncident} from '../domain/incident-work/common.server.ts'
import {applyMaintenance,assertPlannedBy,cancelMaintenance,MaintenanceInputError,moveMaintenanceEnd,previewMaintenance} from '../domain/planned-maintenance.server.ts'
import {applyAlertRoute,previewAlertRoute,prepareAlertRouteAssignment} from '../domain/alert-routes.server.ts'
import {routeResult} from './alert-results.server.ts'
import {routeSummary} from './route-summary.server.ts'
import {ownerField,ownerTitle} from './owner-words.ts'
import {saveEvidenceAccess} from '../domain/failure-evidence-access.server.ts'
import {authority,dispatchMonitor,isLocalCredentialClient,unavailable} from './authority.server.ts'
import {historyWindow} from './history-window.server.ts'
import {listIncidents} from './incident-list.server.ts'
import * as reads from './reads.server.ts'
import {preparedRead} from '../base/modules/agent-door/prepared-read.ts'
import {D1_OVERLOAD_RETRY_SECONDS,D1_OVERLOADED_MESSAGE,isD1Overloaded} from '../domain/d1-overload.ts'
import {monitorUpdateEffects,runningNameEdit} from './monitor-update-effects.server.ts'
import {bindDrill,drillEffects,inspectDrill,prepareDrill} from './drills.server.ts'
import {retainedDrill,committedDisposal,createDisposable,disposableSelection,disposalSelection,dispose} from './disposable-monitors.server.ts'
import {monitorCreateEffects} from './monitor-create-effects.server.ts'
import {checkedDefinition,nativeReason,refusal} from './monitor-definition.server.ts'
import {changedDefinition,externalCheck} from '../domain/external-check.server.ts'
import {previewFile} from './definition-plan.server.ts'
import {dryRun} from '../domain/dry-run/run.server.ts'
import {EVENT_LIMIT} from '../domain/dry-run/history.server.ts'
import {DefinitionFileError} from '../domain/definitions/format.ts'
import {ReportInputError} from '../domain/reports/period.ts'
import {acceptShownIds} from './incident-id.server.ts'
import {rootCauseAccess,rootCauseVersion,setRootCause} from './root-cause.server.ts'
import {slowWarning} from './slow-warning.server.ts'
import {createdMonitor,quorumWarnings} from './created-monitor.server.ts'
import {confirmedDestination,proposeAddress,proposeInput,proposeSummary} from './propose-address.server.ts'
import {visitsRead} from './visits.server.ts'
import {storageSize} from '../domain/storage-size.server.ts'
import {proposeWatcherInput,watcherAuthority,watcherPropose,watcherProposeSummary,watcherRead} from './outside-watcher.server.ts'
import {connectLamp,connectLampClasses,connectLampInput,connectLampSummary} from './lamp-join.server.ts'
import {connectOwner,connectOwnerClasses,connectOwnerInput,connectOwnerSummary} from './owner-inbox.server.ts'
const string={type:'string',minLength:1,maxLength:512},integer={type:'integer',minimum:0}
const schema=(properties:Record<string,any>,required=Object.keys(properties)):JsonSchemaObject=>({type:'object',properties,required,additionalProperties:false})
const idSchema=schema({id:string})
// The native calendar validates the window and answers with its reason, so nothing here is marked required.
const windowTime={type:['string','integer'],description:'ISO time with a UTC offset, or epoch milliseconds.'}
const maintenanceWindow={type:'object',description:'One planned window: id, name, timeZone and mode, with either startsAt and endsAt or weekly. Send the same window to preview and update. To give a saved window a later or earlier end, call uptime.maintenance.move_end. To cancel it or end it now, call uptime.maintenance.cancel. To move its start, cancel it and apply a new one.',properties:{
 id:{type:'string',description:'Your own new ID: letters, numbers, underscore or hyphen.'},name:{type:'string'},
 timeZone:{type:'string',description:'IANA time zone, such as UTC or Europe/London.'},
 mode:{type:'string',description:'suppress keeps checking and recording without opening new incidents; one already open goes on and can recover. pause also stops checks.'},
 startsAt:windowTime,endsAt:windowTime,
 weekly:{type:'object',description:'{weekdays:[0-6, Sunday 0],localTime:"HH:mm",durationMinutes,fromDate:"YYYY-MM-DD",untilDate:"YYYY-MM-DD"}, instead of startsAt and endsAt.'}}}
const facts=(cls:ClassId,extra:object={}):ClassAndFacts=>({class:cls,facts:{measure:1,...extra}})
export const notTools=[{clauses:['PRIVATE-001'],reason:'device' as const},{clauses:['IMPORT-001','CODE-001'],reason:'import-door' as const},{clauses:['API-004'],reason:'screen' as const}]
// The audit actor is the agent's own identifier; the sponsoring person lives only in the saved delegation (redacted by erasure).
const actor=(ctx:ToolContext)=>({kind:'feature' as const,ref:agentActorRef(ctx.agent.id),delegation:delegation(ctx)})
// Each run of a check that a Business agent saved asks again whether that agent may still work here. A check saved with a key
// the owner made is the owner's own: it keeps running after the key is stopped or has ended, so nobody loses an alarm by it.
const author=(ctx:ToolContext)=>!ctx.consent&&isOwnKeyAgent(ctx.agent.id)?{kind:'feature' as const,ref:agentActorRef(ctx.agent.id)}:actor(ctx)
async function current(env:Bindings,ctx:ToolContext,id:string){await authority(env,ctx,'read',[id]);const row=await get(env,id);if(!row)throw unavailable();return row}
// Native HTTP responses serialize optional fields away. The tool boundary
// returns that same JSON value before Base validates its output schema.
function nativeRefusal(error:unknown):never{if(isRefusal(error))throw error;
 if(error instanceof DefinitionFileError||error instanceof ReportInputError)throw new ToolRefusal('native_operation_refused',error.message,{reason:error.message.slice(0,1000)})
 if(error instanceof FlowCapacityError)throw new ToolRefusal('active_flow_limit',error.message)
 if(error instanceof MaintenanceInputError)throw new ToolRefusal(error.status===409?'revision_conflict':'native_operation_refused',error.message,{reason:error.message.slice(0,1000)})
 if(isD1Overloaded(error))throw new ToolRefusal('d1_overloaded',D1_OVERLOADED_MESSAGE,{retry_after:D1_OVERLOAD_RETRY_SECONDS});const e=error as Error&{status?:number},code=e.status===409?'revision_conflict':e.status===404?'not_found':e.status===403?'native_permission_required':'native_operation_refused'
 const reason=code==='native_operation_refused'||e.status===409?nativeReason(error):undefined;throw new ToolRefusal(code,reason,reason?{reason}:{})}
function safeCall(run:(a:any,c:ToolContext)=>Promise<any>){return async(a:Record<string,unknown>,c:ToolContext)=>{try{return {result:JSON.parse(JSON.stringify(await run(a,c)))}}catch(error){return nativeRefusal(error)}}}
// The read's own warnings stay beside those of the change.
function withWarnings(view:any,more:any){const warnings=[...view.warnings??[],...more.warnings??[]],{warnings:_none,...rest}={...view,...more};return {...rest,...(warnings.length?{warnings}:{})}}
function summaryItems(value:any,prefix=''):string[]{
 if(Array.isArray(value))return value.flatMap((item,index)=>summaryItems(item,`${prefix} ${index+1}`))
 if(value&&typeof value==='object')return Object.keys(value).sort().filter(key=>!['id','version','proof_reference'].includes(key)).flatMap(key=>{const plain=prefix==='definition'?ownerField(key,value[key]):undefined;return plain===undefined?summaryItems(value[key],[prefix,key.replaceAll('_',' ')].filter(Boolean).join(' / ')):[plain]})
 return [`${prefix}: ${value===null?'none':String(value)}`]
}
async function actionSummary(env:Bindings,verb:string,title:string,a:any){
 let name=title;const items=[title,...summaryItems(a)];let recipients:string[]|undefined
 if(typeof a.id==='string'){
  if(verb.startsWith('destinations.')){const target=await env.DB.prepare('SELECT name,kind,credential_id FROM notification_destinations WHERE id=? AND deleted_at IS NULL').bind(a.id).first<any>();if(target){name=target.name;items.push('Saved destination version: '+target.credential_id);recipients=[target.kind+' destination: '+target.name]}}
  else if(verb.startsWith('access.')){const target=await env.DB.prepare('SELECT display_name FROM oa_operators WHERE id=?').bind(a.id).first<any>();if(target)name=target.display_name}
  else if(verb.startsWith('incidents.')){const incident=await findIncident(env,a.id);name='Incident for '+(await get(env,incident.monitor_id))?.definition.name}
  else {const m=await get(env,a.id);if(m){name=m.definition.name;items.push('Current monitor revision: '+m.revision)}}
 }
 if(verb==='destinations.schedule_drills'&&typeof a.id==='string'){const consent=await drillConsent(env,a.id);if(consent){items.push('Company consent: '+consent.id,...summaryItems(JSON.parse(consent.config)));}}
 if(a.definition?.name&&verb!=='monitors.update')name=a.definition.name
 if(a.monitorIds)for(const id of a.monitorIds){const m=await get(env,id);items.push('Selected monitor: '+(m?.definition.name??id))}
 return {target:{...(typeof a.id==='string'?{id:a.id}:{}),name},items,...(recipients?{recipients}:{}),...(a.role?{role:a.role}:{})}
}
// Resolve audit identity through the same native visibility checks as execution.
async function recordTarget(env:Bindings,name:string,args:Record<string,unknown>,ctx:ToolContext){
 if(name==='drills.inspect'&&typeof args.receipt_id==='string'){
  await retainedDrill(env,ctx,args.receipt_id)
  return {kind:'erasure',id:args.receipt_id}
 }
 if(name==='incidents.list'&&typeof args.monitorId==='string'){
  await authority(env,ctx,'read',[args.monitorId])
  return {kind:'monitor',id:args.monitorId}
 }
 if(typeof args.id!=='string')return null
 const id=args.id
 if(name.startsWith('incidents.')){await reads.incidentRead(env,ctx,id);return {kind:'incident',id}}
 if(name.startsWith('destinations.')){const record=await reads.destinationRead(env,ctx,id);return {kind:'destination',id:record.id}}
 if(name.startsWith('discovery.')){const record=await reads.discoveryRead(env,ctx,id);return {kind:'discovery',id:record.id}}
 if(name.startsWith('access.')){
  await authority(env,ctx,'members',[],undefined,true)
  const record=await env.DB.prepare('SELECT id FROM oa_operators WHERE id=?').bind(id).first<{id:string}>()
  if(!record)throw unavailable()
  return {kind:'operator',id:record.id}
 }
 if(name.startsWith('drills.')){await disposableSelection(env,ctx,id);return {kind:'monitor',id}}
 const record=await current(env,ctx,id)
 return {kind:'monitor',id:record.id}
}
export function tools(env:Bindings,trace?:CronTrace,claim?:RunnerClaim,mcp?:Request,dispatchScope='uptime:operate'):ToolDefinition[]{
 const definitions:ToolDefinition[]=[]
 function read(name:string,title:string,input:JsonSchemaObject,clauses:string[],run:(a:any,c:ToolContext)=>Promise<any>,classes:ClassId[]=['standard'],outputSchema:JsonSchemaObject={type:'object'}){
  // Classifying reads the record, so a call the caller may not see is refused before policy; its run takes that read.
  const shared=preparedRead(safeCall(run))
  const tool:ToolDefinition={name:'uptime.'+name,title,description:title+'. Uses current native role, scope and redacted records.',scope:name==='definitions.preview'?'definitions:preview':classes.includes('sensitive')?'uptime:evidence':'uptime:read',readOnly:true,inputSchema:input,outputSchema,classes,clauses,untrusted:true,target:(a,c)=>recordTarget(env,name,a,c),classify:async(a,c)=>{await shared.prepare(a,c);return classes.map(cls=>facts(cls,cls==='sensitive'?{kind:'failure-evidence'}:{}))},run:shared.take};definitions.push(tool);return tool
 }
 const pageLimit={type:'integer',minimum:1,maximum:100}
 const inventory=schema({limit:{...pageLimit,default:50},cursor:{...string,description:'Pass nextCursor for the next page of visible monitors in ID order.'}},[])
 read('monitors.list','List visible monitors in ID order until nextCursor is null. For an unrestricted owner, storageWarning gives the D1 limit at risk, estimated date and action. schedule says whether Uptime itself is running: its last run, its last complete run, and what is failing since when; outsideWatcher is missing while nobody would be told that Uptime itself stopped (uptime.watcher.read). unheard says in which hours of the week an outage of that check would tell nobody, and is null when somebody always hears; it is left out when this connection may not read alert routes. For flows, flowUsage shows active capacity and recorded attempts and duration for this check over the last 24 hours, including across running renames',inventory,['READAPI-001'],(a,c)=>reads.monitorList(env,c,a))
 read('monitors.read','Read one monitor. check gives the address checked now and the rules it must meet, for an agent that may change them. check.redacted names what is left out or shown as [redacted]: never send such a value back. watchedFrom names each location and the outside page it asks before a failure counts as an outage',idSchema,['READAPI-001'],(a,c)=>reads.monitorRead(env,c,a.id))
 const attemptCursor=schema({dueAt:{...integer,maximum:Number.MAX_SAFE_INTEGER},slotId:string,probe:{type:['string','null']},attempt:{type:['integer','null'],minimum:0}})
 read('monitors.history','Page retained attempts newest first, or read scheduled evidence and incidents for a UTC interval',
  {...schema({id:string,
    from:{...integer,description:'Inclusive UTC epoch milliseconds. Supply both bounds for a window of up to 24 hours.'},
    to:{...integer,description:'Exclusive UTC epoch milliseconds, no later than now.'},
    offset:{...integer,maximum:Number.MAX_SAFE_INTEGER,description:'Repeat the same window with nextOffset for more checks and gaps.'},
    cursor:{...attemptCursor,description:'Without time bounds, pass nextCursor to continue through scheduled and manual attempts until null.'},
    limit:{...pageLimit,maximum:200,description:'Up to 200 attempts (default 200), or 100 checks and gaps per window page (default 50).'}},['id']),
   oneOf:[{not:{anyOf:[{required:['from']},{required:['to']},{required:['offset']}]}},
    {required:['from','to'],not:{required:['cursor']},properties:{limit:pageLimit}}]},
  ['READAPI-001'],(a,c)=>a.from===undefined?reads.historyRead(env,c,a.id,a):historyWindow(env,c,a),['standard'],
  {type:'object',oneOf:[
    schema({id:string,items:{type:'array',maxItems:200},nextCursor:{oneOf:[attemptCursor,{type:'null'}]}}),
    schema({id:string,from:integer,to:integer,timeZone:{const:'UTC'},availability:{type:'object'},exclusions:{type:'array'},
      items:{type:'array',maxItems:100,description:'Scheduled checks with slot, revision, attempts and observed spans outside exclusions.'},
      totalChecks:integer,gaps:{type:'array',maxItems:100,description:'Unknown spans, including expired evidence where available.'},
      totalGaps:integer,nextOffset:{type:['integer','null']},limits:{type:'string'},
      incidents:{type:'object',description:'Overlapping confirmations. Use uptime.incidents.list with the same monitorId, bounds and nextCursor as cursor to continue.'}})
  ]})
 read('monitors.revisions','Read immutable revisions newest first until nextCursor is null',
  schema({id:string,limit:{...pageLimit,default:100},cursor:{type:'integer',minimum:1,maximum:Number.MAX_SAFE_INTEGER,description:'Pass nextCursor to read earlier revisions.'}},['id']),
  ['MONITOR-001'],(a,c)=>reads.revisionRead(env,c,a.id,a))
 read('incidents.list','Call with no arguments for open incidents, monitor states, reasons and any matching Lamp notices and Oncall receipts. withoutIncident lists other monitors that are Unknown, Degraded, Failing or Slow. notices.summary reports delivery state. If notices.reached is no or maybe, say so first. Human receipt and publication are unknown. notices.waiting gives pending notices, reasons and next tries. expiring lists certificates and domains about to end, whose monitors still read Healthy, and in delivery how many contacts were to hear and how many took the warning. recovered holds the incidents that passing checks ended in the last 24 hours, with durationSeconds, startedAt, endedAt and reason. lampRefused records a refusal at the configured Lamp intake. HTTP 400 alone does not identify a missing mapping. Use uptime.incidents.read for individual deliveries. schedule says whether Uptime itself is running, when it last completed a run and what is failing since when. With from or to, list incidents overlapping that range, including restored history. A historical incident has no known ending. Count time only through historyThrough, never as a current incident.',
  schema({monitorId:{...string,description:'Leave out for every monitor you can see.'},
   from:{...integer,description:'UTC epoch milliseconds. With neither from nor to, the answer is what is open now.'},
   to:{...integer,description:'Exclusive UTC epoch milliseconds. Leave out to read up to now.'},
   limit:{type:'integer',minimum:1,maximum:100},cursor:{type:'string',minLength:1,maxLength:1024,description:'Pass nextCursor with the same monitorId, and the from and to in that answer.'}},[]),
  ['READAPI-003'],(a,c)=>listIncidents(env,c,a))
 read('storage.read','Read how large the database is and how many rows each table holds at most, without counting',schema({},[]),['RETENTION-001'],async(_,c)=>{await authority(env,c,'owner',[],undefined,true);return storageSize(env.DB)})
  .description='Read how large the database is, in bytes, beside the 10 GB at which a hosted database ends, and how many rows each table holds at most. It reads two rows for each table, so ask it instead of running COUNT(*), which reads every row and can hold up checks and alerts. rowsAtMost comes from row numbers: a table that lost rows in between holds fewer.'
 const incidentSchema=schema({id:{...string,description:'The id from uptime.incidents.list. Its key and recoveryId work too.'}})
 read('visits.read','Read sampled real-user page views, failed loads, errors and page speed. Leave site out for the total of each measured site, or name one for its hours, routes, devices and countries',
  schema({site:{...string,description:'Site ID or origin, such as https://example.com.'},hours:{type:'integer',minimum:1,maximum:RUM_LIMITS.reportHours,description:'Hours back from now. Default 24.'}},[]),
  ['PERF-001'],(a,c)=>visitsRead(env,c,a))
 read('watcher.read','Read whether a service outside Uptime notices when Uptime itself stops',schema({},[]),['OPS-001'],(_,c)=>watcherRead(env,c)).description='Read whether somebody hears of it when Uptime itself stops. Uptime calls a heartbeat service elsewhere while its checks and alerts work; that service raises the alarm when the calls stop. state is missing, waiting (not called yet), working, failing (the last call was not taken), silent (Uptime stopped calling) or unreadable, and explanation says it in words. Read it before you switch another monitoring service off. Host names only, never an address.'
 read('incidents.read','Read incident coordination, notices, deliveries and root cause',incidentSchema,['FOLLOWUP-001'],(a,c)=>reads.incidentRead(env,c,a.id))
  .description="Read one incident by trigger ID. machineState distinguishes scheduled recovery, closure and historical records with no known ending. historyThrough bounds restored evidence. notices summarizes the outage and what still waits. In transport.jobs, pair triggers and recoveries by destinationRef within this incident. Only an unscoped owner's agent gets the saved destinationName. Check state, code and attemptHistory. trigger_not_accepted means Uptime withheld the recovery. acceptance.at records provider or endpoint acceptance. Human receipt and publication remain unknown. Check transport.truncated and attemptHistoryTruncated. For current routing call uptime.routes.read with monitorId as id."
 read('reports.read','Read monitor availability report. Imported history stays apart from native figures, in sourceHistory. A monitor can be renamed, so match reports by monitor.id. An incident whose endedAt equals period.to ended there, with no passing check inside the period',
  schema({id:string,period:{type:'string',enum:['24h','7d','30d','90d','mtd','qtd','ytd','last-month'],description:'Ends now. 24h unless you give from and to.'},
    from:{...integer,maximum:253402300799999,description:'Inclusive UTC epoch milliseconds for an exact range, such as a working week. Supply both bounds and no period.'},
    to:{...integer,maximum:253402300799999,description:'Exclusive UTC epoch milliseconds, no later than now.'}},['id']),
  ['READAPI-001'],(a,c)=>reads.reportRead(env,c,a.id,a))
 read('evidence.read','Read authorized private failure snapshots',idSchema,['EVIDENCE-001'],(a,c)=>reads.evidenceRead(env,c,a.id),['sensitive'])
 read('maintenance.read','Read a monitor maintenance calendar. monitorIds names the monitors you can see that each window covers, and endMoves says who moved its end, when, and from what to what',idSchema,['MAINT-001'],async(a,c)=>reads.maintenanceRead(env,c,await current(env,c,a.id)))
 read('routes.read','Read monitor alert routing',idSchema,['ROUTING-001'],(a,c)=>reads.routeRead(env,c,a.id)).description='Read the current route for a monitor ID. Check effective, recipients (selected, eligible and reason), readyCount and fallback. unheard gives the hours with no coverage under these rules. A null value means no such hours. For past delivery outcomes use uptime.incidents.read with the incident ID.'
 read('destinations.read','Read destination metadata without endpoint secrets',idSchema,['DELIVERY-001'],(a,c)=>reads.destinationStatus(env,c,a.id)).description="Read one alert destination with its latest test and drill, without its address or secrets. uptime.routes.read lists destination IDs under recipients. In latestTest and latestDrill, state accepted means the provider took the message; only confirmation confirmed means the recipient reported receiving it. proof covers the current address and key."
 read('grants.read','Read native effect and evidence grants',idSchema,['API-004'],(a,c)=>reads.grantsRead(env,c,a.id))
 read('discovery.read','Read a native discovery outcome',idSchema,['DISCOVERY-001'],(a,c)=>reads.discoveryRead(env,c,a.id))
 read('drills.inspect','Read an isolated Oncall drill by monitor ID or your retained notes by disposal receipt ID',
  {...schema({id:string,receipt_id:string},[]),oneOf:[{required:['id']},{required:['receipt_id']}]},['ONCALL-001'],
  (a,c)=>a.receipt_id?retainedDrill(env,c,a.receipt_id):inspectDrill(env,c,a.id))
 read('evidence.witness','Read native monitoring change witness',schema({}),['MONITOR-001','FOLLOWUP-001'],(_,c)=>reads.witnessRead(env,c))
 // save reads the optional external check separately when assigning
 // locations. Keep it visible to both classification and personal step-up.
 function proposal(input:any,before?:any,submitted=input){
  const next=checkedDefinition(input,grants(env),submitted,before)
  return next.type==='flow'&&input.canaryUrl?{...next,canaryUrl:input.canaryUrl}:next
 }
 async function updateProposal(before:any,patch:any){
  return runningNameEdit(before,patch)?{...before,name:validateMonitorName(patch.name)}:proposal(await changed(before,patch),before,patch)
 }
 async function changed(before:any,patch:any){
  if(!Object.hasOwn(patch,'canaryUrl'))return {...before,...patch}
  try{return changedDefinition(before,patch,await externalCheck(env))}catch(error){throw refusal((error as Error).message)}
 }
 function mutation(name:string,title:string,input:JsonSchemaObject,classes:ClassId[],clauses:string[],run:(a:any,c:ToolContext)=>Promise<any>,classify:ToolDefinition['classify'],revision?:ToolDefinition['revision']){
  if(!name.startsWith('drills.'))input={...input,properties:{...input.properties,proof_reference:{type:'string',maxLength:512}}}
  const checkCredential=(a:Record<string,unknown>,c:ToolContext)=>{
   if(isLocalCredentialClient(c.clientId)&&(name!=='incidents.note'||a.action!==undefined))throw new ToolRefusal('insufficient_scope')
  }
  const guarded=async(a:any,c:ToolContext)=>{
   checkCredential(a,c)
   const {proof_reference,...args}=a
   if(!name.startsWith('monitors.'))return run(args,c)
   const old=args.id?await current(env,c,args.id):null
   if(old&&old.revision!==args.version)throw new ToolRefusal('revision_conflict')
   const change=name==='monitors.pause'?{enabled:false}:name==='monitors.resume'?{enabled:true}:args.definition
   const next=name==='monitors.dispose'?old!.definition:await updateProposal(old?.definition,change)
   const execution=await monitorProof(env,c,name,args,proof_reference,old?.definition,next)
   return run(args,execution)
  }
  const shown=ownerTitle(name,title)
  const tool:ToolDefinition={name:'uptime.'+name,title:shown,description:title+'. Native validation and immutable revisions remain authoritative.',scope:'uptime:operate',readOnly:false,inputSchema:input,outputSchema:{type:'object'},classes,clauses,target:(a,c)=>{checkCredential(a,c);return recordTarget(env,name,a,c)},classify:async(a,c,completed)=>{try{checkCredential(a,c);return await classify(a,c,completed)}catch(error){return nativeRefusal(error)}},run:safeCall(guarded),summary:async(a)=>actionSummary(env,name,shown,a),...(revision?{revision}:{})};definitions.push(tool);return tool
 }


 const manual=mutation('checks.run','Queue a real manual check without changing scheduled health',schema({id:string,version:integer}),['external','live'],['HTTP-001','INCIDENT-001'],async(a,c)=>{const m=await current(env,c,a.id);if(m.revision!==a.version)throw new ToolRefusal('revision_conflict')
  if(!m.definition.enabled){const reason='This check is paused, so nothing was run. Resume it with uptime.monitors.resume, then run it.';throw new ToolRefusal('monitor_paused',reason,{reason})}
  const access=await authority(env,c,'respond',[a.id]),db=await monitorDatabase(env,mcp,c,access,m.definition)
  const check=await getCheck(env,m.id)
  if(!check)throw unavailable()
  const id=`${m.id}:${check.revision}:manual:${crypto.randomUUID()}`,binding=await disposableCreatorBinding(env,c);
  const flow=m.definition.type==='flow'
  if(flow&&!checkerStatus(m.definition,await listRunners(env),Date.now(),staleMs(env)).reporting)throw new ToolRefusal('no_reporting_location')
  await db.batch([
   mutationGuard(env,"EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=? AND json_extract(definition,'$.enabled')=1)",[m.id,a.version]),
   ...(flow?[mutationGuard(env,"NOT EXISTS(SELECT 1 FROM slots WHERE monitor_id=? AND revision=? AND manual=1 AND status='queued')",[m.id,check.revision])]:[]),
   env.DB.prepare("INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,'queued',?,'unclaimed',0,0,1)").bind(id,m.id,check.revision,Date.now(),JSON.stringify(check.definition)),env.DB.prepare('INSERT INTO uptime_agent_manual(slot_id,principal) VALUES(?,?)').bind(id,JSON.stringify(delegation(c))),...(binding?[disposableActivity(env,m.id,'manual',id,binding)]:[])]);c.emit('monitor.check.queued',`uptime://monitors/${m.id}`);return {queued:true,slotId:id,policyAdvanced:false}},async(a,c,completed)=>{const m=await current(env,c,String(a.id));await authority(env,c,'respond',[String(a.id)]);if(completed)return [...completed];const effects=await manualCheckEffects(env,m);return [facts('external',{measure:m.definition.probes.length,counterparty:m.definition.network==='public'?'public':'known'}),...(effects?.live?[facts('live',{service:'monitor:'+m.id})]:[])]})
 manual.summary=async(a,c)=>{const m=await current(env,c,String(a.id));await authority(env,c,'respond',[String(a.id)]);const summary=await actionSummary(env,'checks.run',manual.title,a),effects=await manualCheckEffects(env,m);return {...summary,items:[...summary.items,...(effects?manualDebtSummary(effects):[])]}}
 const dispatch=mutation('checks.dispatch','Admit a native runner request at its final boundary',schema({id:string,version:integer,runner_id:string,handoff_id:string,due_through:integer,scheduled_due:integer},['id','version','runner_id','handoff_id']),['external'],['NETWORK-001','PRIVATE-001'],async(a,c)=>{
  if(c.door!=='embedded')throw new ToolRefusal('runner_protocol_required')
  const {monitor,access}=await dispatchMonitor(env,c,a.id,'respond');if(monitor.revision!==a.version)throw new ToolRefusal('revision_conflict')
  // A claim takes several transactions. One receipt records that this person's authority admitted it: the door's decision for this
  // call names the check, the agent and the policy, and the check itself holds its result.
  const task=await claimAdmittedAttempt({...env,DB:await monitorDatabase(env,mcp,c,access,monitor.definition,[mutationGuard(env,"EXISTS(SELECT 1 FROM checking_monitors WHERE id=? AND revision=? AND json_extract(definition,'$.enabled')=1)",[a.id,a.version])],true)},a.runner_id,c.operationId,{monitorId:a.id,dueThrough:a.due_through,scheduledDue:a.scheduled_due,trace,...claim});return {task}
 },async(a,c)=>{const {monitor}=await dispatchMonitor(env,c,String(a.id),'respond');return [facts('external',{measure:monitor.definition.probes.length,counterparty:monitor.definition.network==='public'?'public':'known'})]})
 dispatch.exposure='invoke'
 dispatch.scope=dispatchScope
 dispatch.target=async(a,c)=>{
  const id=String(a.id)
  await dispatchMonitor(env,c,id,'read')
  return {kind:'monitor',id}
 }
 dispatch.continuationItem=async(a,c)=>{
  // Base checks the native target and class before admitting this item, and
  // the actual claim rechecks write authority under the monitor revision.
  const row=await env.DB.prepare('SELECT id,principal FROM uptime_agent_handoffs WHERE id=? AND monitor_id=? AND revision=? AND runner_id=?').bind(a.handoff_id,a.id,a.version,a.runner_id).first<{id:string;principal:string}>()
  const saved=row?JSON.parse(row.principal):null
  return row&&saved?.operationId?{id:row.id,operationId:saved.operationId}:null
 }
 const monitorRevision=async(a:any,c:ToolContext)=>(await current(env,c,a.id)).revision
 const prepare=mutation('drills.prepare','Prepare an isolated Oncall sender on your paused disposable monitor',
  schema({id:string,version:integer}),['security'],['ONCALL-001'],(a,c)=>prepareDrill(env,c,a.id,a.version),async(a,c)=>{
   await drillEffects(env,c,String(a.id),Number(a.version));return [facts('security',{setting:'oncall-drill-credential'})]
  },monitorRevision)
 prepare.authority=async a=>({subject:'monitor:'+a.id,widens:true})
 mutation('drills.bind','Bind your isolated sender to one Oncall drill route',
  schema({id:string,version:integer,route_id:{type:'string',minLength:36,maxLength:36,pattern:'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'}}),
  ['live','external'],['ONCALL-001'],(a,c)=>bindDrill(env,c,a.id,a.version,a.route_id),async(a,c)=>{
   await drillEffects(env,c,String(a.id),Number(a.version));return [facts('live',{service:'alert-routing'}),facts('external',{counterparty:'known'})]
  },monitorRevision)
 const slowHelp='For slow responses set slow:{thresholdMs,mode:"consecutive",slots}. Uptime refuses a field it does not know and says why.'
 const disposableDefinition=schema({name:string,url:string,method:{enum:['GET','HEAD']},assertions:{type:'object'},
  intervalMs:integer,timeoutMs:integer,retries:integer,confirmSlots:integer,recoverSlots:integer,failureQuorum:integer,
  freshnessMs:integer,probes:{type:'array',items:string},assignments:{type:'object'},service:string,group:string,
  enabled:{type:'boolean',description:'A disposable check always starts paused, so only false is accepted. Start it with uptime.monitors.resume.'}},['name','url'])
 const createSchema=schema({definition:{type:'object',description:'For a public HTTP monitor supply name, url and enabled:false to start paused. Type defaults to http. Omitting enabled starts checks. For type flow, save with enabled:false without using active capacity. Enabling or resuming needs room. For content rules use assertions, such as {status:200,bodyIncludes:"Book a visit"}. A flow looks like flow:{intent:"Book a visit",steps:[{kind:"goto",url:"https://example.com/book"},{kind:"click",target:{role:"button",name:"Book"}}],outcomes:[{id:"booked",what:"text",value:"Thank you"}]}. A flow runs in a browser on a private runner and stays Unknown without one. Company authority can cover ordinary paused public flows without credentials. Activation and sensitive changes need fresh native proof. Use native probe assignments and an independent external check for a single network. '+slowHelp},lifecycle:{const:'creator_managed'}},['definition'])
 createSchema.oneOf=[{not:{required:['lifecycle']}},{required:['lifecycle'],properties:{definition:disposableDefinition}}]
 const create=mutation('monitors.create','Create a native monitor, optionally with creator-bound cleanup',createSchema,
  ['standard','live','external','security','access','destructive'],['MONITOR-001'],async(a,c)=>{
   if(a.lifecycle==='creator_managed')return createDisposable(env,c,a.definition)
   const access=await authority(env,c,'check_write',[],a.definition,true)
   const result=await save({...env,DB:await monitorDatabase(env,mcp,c,access,a.definition)},a.definition,undefined,author(c))
   c.emit('monitor.created',`uptime://monitors/${result!.id}`)
   return withWarnings(await reads.monitorRead(env,c,result!.id),await createdMonitor(env,c,result!.id,result!.definition,a.definition))
  },async(a,c)=>{
   if(a.lifecycle==='creator_managed'){
    if((a.definition as any).enabled){const reason='definition.enabled must be false or left out: a disposable check starts paused. Nothing was saved. Create it, then start it with uptime.monitors.resume.';throw new ToolRefusal('invalid_arguments',reason,{reason})}
    await authority(env,c,'owner',[],undefined,true)
    return [facts('access',{direction:'widens'}),facts('destructive')]
   }
   await authority(env,c,'check_write',[],a.definition,true)
   // Classify the same defaults save will apply, including the inferred network.
   return monitorCreateEffects(proposal(a.definition))
  })
 create.authority=async a=>({subject:'monitor:new',widens:a.lifecycle==='creator_managed'||Boolean((a.definition as any)?.privateGrantRef||(a.definition as any)?.request?.credentialRef)})
 const disposal=mutation('monitors.dispose','Remove your paused disposable check and its check history',schema({id:string,version:integer}),['destructive'],['MONITOR-001'],
  (a,c)=>dispose(env,c,a.id,a.version),async(a,c,completed)=>{
   if(completed){if(!await committedDisposal(env,c,String(a.id),Number(a.version)))throw unavailable();return [...completed]}
   await disposalSelection(env,c,String(a.id));return [facts('destructive')]
  },monitorRevision)
 disposal.committedResult=(a,c)=>committedDisposal(env,c,String(a.id),Number(a.version))
 const monitorSchema=schema({id:string,version:{...integer,description:'Current revision returned by uptime.monitors.read.'},
  definition:{type:'object',minProperties:1,description:'Supply changed top-level fields only. Nested objects replace the previous value. Omitted fields, including private settings, are preserved. canaryUrl alone changes the external check of every location that shares one, and null removes it; a location that was given another page keeps it. watchedFrom in the answer names the page each location asks. To rename a running check under company policy, send only {"name":"New name"}. This live edit preserves the check and needs no personal proof. Pause ordinary public flows separately before rewriting them. '+slowHelp}})
 async function reviseMonitor(a:any,c:ToolContext,change:Record<string,unknown>){
  const old=await current(env,c,a.id),next=await changed(old.definition,change)
  if(old.revision!==a.version)throw new ToolRefusal('revision_conflict')
  const access=await authority(env,c,'check_write',[a.id],next)
  const db=await monitorDatabase(env,mcp,c,access,old.definition.type==='flow'?old.definition:next)
  // Both paths fence the exact revision inside the authorized transaction.
  const result=c.consent&&runningNameEdit(old.definition,change)
   ?await renameRunningMonitor({...env,DB:db},old,change.name,actor(c))
   :await save({...env,DB:db},next,a.id,author(c),a.version)
  c.emit('monitor.updated',`uptime://monitors/${a.id}`,{revision:result!.revision})
  const slow:{warnings?:{code:string;reason:string}[]}=change.slow?await slowWarning(env,c,a.id,next):{}
  const warnings=[...slow.warnings??[],...('definition' in result!?quorumWarnings(change.failureQuorum,result.definition):[])]
  const view=withWarnings(await reads.monitorRead(env,c,a.id),{warnings})
  if(!view.enabled&&change.enabled===false)return {...view,inFlight:'unknown',notice:'Scheduling paused. A check already handed off may still finish.'}
  return view
 }
 const update=mutation('monitors.update','Update a native monitor definition. A heartbeat keeps its check-in link and stays a heartbeat',monitorSchema,['standard','live','external','security'],['MONITOR-001'],
  (a,c)=>reviseMonitor(a,c,a.definition),async(a,c,completed)=>{
   const old=await current(env,c,String(a.id))
   await authority(env,c,'check_write',[old.id],old.definition)
   if(completed)return [...completed]
   if(old.revision!==a.version)throw new ToolRefusal('revision_conflict')
   const next=await updateProposal(old.definition,a.definition)
   await authority(env,c,'check_write',[old.id],next)
   return monitorUpdateEffects(old.definition,next)
  },monitorRevision)
 update.authority=async(a,c)=>{const old=(await current(env,c,String(a.id))).definition,next=await changed(old,a.definition);return {subject:`monitor:${a.id}`,widens:next.network!==old.network||next.privateGrantRef!==old.privateGrantRef||JSON.stringify(next.request)!==JSON.stringify(old.request)||JSON.stringify(next.tlsTrust)!==JSON.stringify(old.tlsTrust)}}
 for(const [verb,enabled] of [['pause',false],['resume',true]] as const)mutation('monitors.'+verb,
  enabled?'Resume native monitor scheduling':'Pause native monitor scheduling. A check already handed off may still finish. A paused heartbeat keeps its check-in link, but its job\'s calls are refused until it resumes; maintenance goes on taking them',
  schema({id:string,version:integer}),['live'],['MONITOR-001'],(a,c)=>reviseMonitor(a,c,{enabled}),async(a,c)=>{
   const old=await current(env,c,String(a.id))
   await authority(env,c,'check_write',[old.id],old.definition)
   return [facts('live',{service:old.definition.service??'monitoring'})]
  },monitorRevision)
 const incidentVersion=async(a:any,c:ToolContext)=>{const read=await reads.incidentRead(env,c,a.id);return read.version}
 for(const kind of ['assign','acknowledge'] as const)mutation('incidents.'+kind,kind==='assign'?'Assign an eligible native responder':'Acknowledge an incident without asserting recovery',schema({id:string,version:integer,...(kind==='assign'?{owner_id:{type:['string','null']}}:{})}),['standard'],['FOLLOWUP-001'],async(a,c)=>{
  const incident=await findIncident(env,a.id),access=await authority(env,c,'respond',[incident.monitor_id]);if(access.kind==='credential')throw new ToolRefusal('insufficient_scope')
  const version=a.version,native={id:c.person.id,displayName:c.person.name,access,preparedBy:c.actor,approvers:c.approvers.map(person=>({...person}))}
  const result=await incidentAction({...env,DB:authorizedDatabase(env,access)},a.id,{kind,version,...(kind==='assign'?{ownerId:a.owner_id}:{})},native)
  c.emit('incident.updated',`uptime://incidents/${a.id}`,{version:result.version});return {id:a.id,...result}
 },async(a,c)=>{const incident=await findIncident(env,String(a.id));await authority(env,c,'respond',[incident.monitor_id]);return [facts('standard')]},incidentVersion)
 mutation('incidents.root_cause','Record the root cause of an incident, during or after it. This replaces the saved one and leaves monitoring as it is',
  schema({id:incidentSchema.properties!.id,version:{...integer,description:'rootCause.version from uptime.incidents.read. 0 if none is recorded.'},
   category_id:{type:['string','null'],maxLength:80,description:'An id in rootCauseCategories from uptime.incidents.read, or null.'},text:{type:'string',maxLength:2000}}),
  ['standard'],['INCIDENT-003'],(a,c)=>setRootCause(env,c,a),async(a,c)=>{await rootCauseAccess(env,c,String(a.id));return [facts('standard')]},
  async(a,c)=>{await rootCauseAccess(env,c,String(a.id));return rootCauseVersion(env,String(a.id))})
 const notes=incidentNotes(env)
 const note=mutation('incidents.note','Add, edit or delete an internal incident note',incidentNoteSchema,['standard','destructive'],['FOLLOWUP-001'],notes.run,notes.classify,notes.revision)
 note.summary=notes.summary;note.committedResult=notes.committedResult
 mutation('maintenance.preview','Preview an exact native maintenance selection',schema({monitorIds:{type:'array',items:string,minItems:1,maxItems:100},window:maintenanceWindow}),['standard'],['MAINT-001'],async(a,c)=>{await authority(env,c,'maintenance_write',a.monitorIds);return previewMaintenance(env,a)},async(a,c)=>{await authority(env,c,'maintenance_write',a.monitorIds as string[]);return [facts('standard')]})
 mutation('maintenance.update','Apply the exact previewed maintenance calendar',schema({monitorIds:{type:'array',items:string,minItems:1,maxItems:100},window:maintenanceWindow,digest:{...string,description:'The digest uptime.maintenance.preview returned for this window and these monitors.'}}),['live'],['MAINT-001'],async(a,c)=>{const access=await authority(env,c,'maintenance_write',a.monitorIds);const {digest,...input}=a;const result=await applyMaintenance({...env,DB:authorizedDatabase(env,access)},input,digest,actor(c));for(const id of a.monitorIds)c.emit('monitor.updated',`uptime://monitors/${id}`);return result},async(a,c)=>{await authority(env,c,'maintenance_write',a.monitorIds as string[]);return [facts('live',{service:'monitoring-maintenance'})]})
 mutation('maintenance.cancel','Cancel a maintenance window you planned. One that has started ends now, and checks and alerts go on. A window of a person or of another agent is refused with the reason',
  schema({monitorIds:{type:'array',items:string,minItems:1,maxItems:100},windowId:{...string,description:'The window\'s id in uptime.maintenance.read.'}}),['live'],['MAINT-001'],async(a,c)=>{
   const access=await authority(env,c,'maintenance_write',a.monitorIds)
   const revisions=await assertPlannedBy(env,a,{agent:c.agent.id,person:c.person.id})
   const result=await cancelMaintenance({...env,DB:authorizedDatabase(env,access)},{...a,revisions},actor(c))
   for(const id of a.monitorIds)c.emit('monitor.updated',`uptime://monitors/${id}`)
   return result
  },async(a,c)=>{await authority(env,c,'maintenance_write',a.monitorIds as string[]);return [facts('live',{service:'monitoring-maintenance'})]})
 const instant={type:['string','integer'],minimum:0,maxLength:40}
 const rehearsal=mutation('dry_runs.run','Show what Uptime would have done over an old monitoring service\'s outages',schema({
   from:{...instant,description:'Start of the period: ISO 8601 with Z or an offset, or UTC epoch milliseconds.'},to:{...instant,description:'End of the period, no later than now. At most 366 days after from.'},
   service:{...string,maxLength:40,description:'The old service\'s name as the owner knows it, such as Pingdom. Used with events.'},
   events:{type:'array',maxItems:EVENT_LIMIT,description:'The old service\'s outages in the period, one entry each; [] when it had none. Only what it recorded as down: leave out times it was not looking, such as unknown, paused or maintenance. Leave events out to use the history already imported into Uptime.',items:schema({
    address:{...string,maxLength:2048,description:'What the old check watched: a web address, a host or host:port.'},monitorId:{...string,description:'The Uptime monitor for it, in place of address.'},
    from:{...instant,description:'When the old service says the outage began.'},to:{...instant,type:['string','integer','null'],description:'When it ended. Null while it goes on.'},
    alertedAt:{...instant,type:['string','integer','null'],description:'When an alert of the old service first reached somebody. null when it reached nobody: none was sent, or none was delivered. Leave it out only when that is unknown; then nobody can say who did better.'},
    failures:{type:'array',minItems:1,maxItems:4,items:{type:'string',enum:['no_answer','slow','content','journey']},description:'What the old check found wrong: no_answer (no answer, a timeout or an error status), slow (it answered, but above a response-time limit), content (it answered without the text looked for), journey (a step of a browser journey or multi-step check failed). An old check with such a limit, text or journey records them all as the same outage: where its record does not say which it was, give every one it can have been, no_answer included. Left out, each outage is replayed as no answer.'},
    slowerThanMs:{type:'integer',minimum:1,maximum:600000,description:'With slow: the response time from which the old check counted an outage.'},expectedText:{...string,maxLength:200,description:'With content: the text the old check looked for.'},
    startLagMs:{type:'integer',minimum:0,maximum:86400000,description:'How much older than from the outage can be, because the old service noticed it late: the time between its checks, times the bad results it waits for before it records an outage. For example 300000 for a check every five minutes, or 600000 for a CloudWatch alarm over two five-minute periods. Uptime then says where that decides whether it alerts or who was first.'},note:{type:'string',maxLength:300}},['from','to'])}},['from','to']),
  ['standard'],['HISTORY-001'],async(a,c)=>{const access=await authority(env,c,'settings_write',[],undefined,true);return dryRun(env,authorizedDatabase(env,access),a)},
  async(_a,c)=>{await authority(env,c,'settings_write',[],undefined,true);return [facts('standard')]})
 rehearsal.description='Before a company leaves another monitoring service, compare that service\'s outages with Uptime, case by case: whether Uptime saw each one, how much sooner or later it alerted, and which alerts only one of them raised. Where Uptime was already checking, it reads Uptime\'s own record; otherwise it replays the outage through the checks and alert routes saved now. It tells no one and changes no check, incident or figure. The answer\'s fields go unchanged into the company\'s Business, on the page where its owner switches services. url opens a page with every case; Uptime keeps the newest 20.'
 rehearsal.summary=async(a:any)=>({target:{name:rehearsal.title},items:[`Period: ${a.from} to ${a.to}`,a.events?`Outages of ${a.service??'the old service'}: ${a.events.length}`:'Outages: the history already imported into Uptime','No one is alerted.']})
 mutation('maintenance.move_end','Give a planned or running maintenance window a later end in one call, without a gap in which people are paged. Its start, monitors and mode stay as they are. An earlier end that is still in the future works the same way, for a window you planned. A window that is over is refused: plan a new one',
  schema({monitorIds:{type:'array',items:string,minItems:1,maxItems:100,description:'Every monitor the window covers: monitorIds in uptime.maintenance.read.'},windowId:{...string,description:'The window\'s id in uptime.maintenance.read.'},
   currentEndsAt:{...windowTime,description:'The endsAt you read. If somebody moved the end since, nothing changes and the refusal gives the present end.'},endsAt:{...windowTime,description:'The new end: ISO time with a UTC offset, or epoch milliseconds.'}}),['live'],['MAINT-001'],async(a,c)=>{
   const access=await authority(env,c,'maintenance_write',a.monitorIds)
   const result=await moveMaintenanceEnd({...env,DB:authorizedDatabase(env,access)},a,actor(c),{agent:c.agent.id,person:c.person.id})
   for(const id of a.monitorIds)c.emit('monitor.updated',`uptime://monitors/${id}`)
   return result
  },async(a,c)=>{await authority(env,c,'maintenance_write',a.monitorIds as string[]);return [facts('live',{service:'monitoring-maintenance'})]})
 const alertRoute={type:'object',description:'For one monitor: {"scope":"monitor","mode":"selected","destinationIds":["…"],"expectedRevision":0}. Read uptime.routes.read first: destination IDs are the ids in recipients, and expectedRevision is the revision of that scope in policies. mode inherit with no destinationIds returns the monitor to its wider route. Optional: fallback {"destinationIds":["…"],"deadlineSeconds":120}, contactSettings, teamIds, filters and quietHours. Preview first, then update with the same id and route and the returned digest. unheard in the answer says in which hours of the week an outage would tell nobody; pass that on to the owner. It never refuses a save.'}
 mutation('routes.preview','Preview a native alert route',schema({id:string,route:alertRoute}),['standard'],['ROUTING-001'],async(a,c)=>{await authority(env,c,'route_write',[a.id],undefined,true);return routeResult(await previewAlertRoute(env,a.id,a.route,{readOnly:true}))},async(a,c)=>{await authority(env,c,'route_write',[String(a.id)],undefined,true);return [facts('standard')]})
 const route=mutation('routes.update','Change who is told when a check fails',schema({id:string,route:alertRoute,digest:string}),['live','external','access'],['ROUTING-001'],async(a,c)=>{const access=await authority(env,c,'route_write',[a.id],undefined,true);const result=await applyAlertRoute({...env,DB:authorizedDatabase(env,access)},a.id,{...a.route,digest:a.digest},actor(c),await disposableCreatorBinding(env,c)??undefined);c.emit('route.updated',`uptime://routes/${a.id}`);return routeResult(result)},async(a,c,completed)=>{await authority(env,c,'route_write',[String(a.id)],undefined,true);if(completed){await reads.routeRead(env,c,String(a.id));return [...completed]}const p=await prepareAlertRouteAssignment(env,String(a.id),a.route);return [facts('live',{service:'alert-routing'}),facts('external',{measure:(p as any).readyCount??0,counterparty:'known'}),facts('access',{direction:'widens'})]})
 route.summary=async a=>routeSummary(env,await prepareAlertRouteAssignment(env,String(a.id),a.route),summaryItems)
 route.authority=async(a,c)=>{await authority(env,c,'route_write',[String(a.id)],undefined,true);return {subject:`route:${a.id}`,widens:true}}
 const grant=mutation('grants.update','Change a native private-evidence viewer grant',schema({id:string,operator_id:string,granted:{type:'boolean'}}),['access','security'],['EVIDENCE-001'],async(a,c)=>{const access=await authority(env,c,'secret_write',[a.id],undefined,true);const result=await saveEvidenceAccess({...env,DB:authorizedDatabase(env,access)},a.id,{operatorId:a.operator_id,granted:a.granted},actor(c));c.emit('monitor.updated',`uptime://monitors/${a.id}`);return result},async(a,c)=>{await authority(env,c,'secret_write',[String(a.id)],undefined,true);return [facts('access',{direction:a.granted?'widens':'narrows'}),facts('security',{setting:'failure-evidence-grant'})]})
 grant.proof='native';grant.proofKind='step_up'
 grant.authority=async(a)=>({subject:String(a.operator_id),widens:a.granted===true})

 read('definitions.read','Read redacted native definitions until nextCursor is null',inventory,['CODE-001'],async(a,c)=>{
  await authority(env,c,'export',[],undefined,true)
  const {items,nextCursor}=await reads.monitorList(env,c,a)
  return {monitors:items,nextCursor}
 })
 read('definitions.preview','Recognize a native definition file without applying it, or plan the move of another product’s saved monitors (UptimeRobot, Pingdom, Better Stack, Site24x7): what each becomes, what does not come across and why',schema({text:{type:'string',maxLength:2097152,description:'The whole file. For UptimeRobot, the saved GET /v3/monitors pages one after another.'}}),['CODE-001'],async(a,c)=>{const access=await authority(env,c,'read');if(access.kind==='credential'){if(!access.tokenScopes.includes('definitions:preview'))throw new ToolRefusal('insufficient_scope');await assertCiFile(env,access,a.text);return recogniseFile(a.text,'uptime.monitors')}return previewFile(env,c,a.text)})
 const privacy=mutation('privacy.erase','Erase a native monitor and dependent records',schema({id:string,confirmation:string}),['destructive'],['ERASURE-001'],async(a,c)=>{const access=await authority(env,c,'owner',[a.id],undefined,true);if(access.kind!=='agent')throw unavailable();const result=await erase({...env,DB:authorizedDatabase(env,access)},'monitor',a.id,actor(c),a.confirmation,undefined,access.operatorId);c.emit('monitor.erased',`uptime://erasures/${result.receipt.id}`);return result},async(a,c,completed)=>{
  // A completed deletion has no live monitor to resolve. Base supplies the
  // original effect facts only for its retained exact-key outcome; current
  // workspace-owner authority, credential scope, policy and proof still apply.
  await authority(env,c,'owner',completed?[]:[String(a.id)],undefined,true)
  return completed?[...completed]:[facts('destructive')]
 },monitorRevision)
 privacy.proof='native';privacy.proofKind='step_up'

 const destinationFences=new Map<string,DestinationUpdateFence|null>()
 const destination=mutation('destinations.update','Update a native notification destination',schema({id:string,destination:schema({name:{type:'string',minLength:1,maxLength:100},enabled:{type:'boolean'}})}),['standard','live','access'],['NOTIFY-001'],async(a,c)=>{
  const access=await authority(env,c,'secret_write',[],undefined,true),fence=destinationFences.get(c.operationId)
  const db=authorizedDatabase(env,access,()=>fence?[mutationGuard(env,outsideDestinationRoutes,destinationRouteValues(a.id))]:[])
  const result=await updateDestination({...env,DB:db},a.id,a.destination,actor(c),fence??undefined)
  c.emit('destination.updated',`uptime://destinations/${a.id}`);const {signingSecret,...safe}=result as any;return safe
 },async(a,c,completed)=>{
  await reads.destinationRead(env,c,String(a.id));await authority(env,c,'secret_write',[],undefined,true)
  if(completed)return [...completed]
  const fence=await destinationNameFence(env,String(a.id),a.destination as Record<string,unknown>)
  destinationFences.set(c.operationId,fence)
  return fence?[facts('standard')]:[facts('live',{service:'alert-delivery'}),facts('access',{direction:(a.destination as any)?.enabled?'widens':'narrows'})]
 })
 destination.authority=async(a)=>({subject:`destination:${a.id}`,widens:Boolean((a.destination as any)?.enabled||(a.destination as any)?.address||(a.destination as any)?.url)});destination.proof='native';destination.proofKind='step_up'
 mutation('destinations.connect_lamp',"Join Uptime's alerts to the company's own Lamp",connectLampInput,['external','live'],['NOTIFY-001'],(a,c)=>connectLamp(env,a,c,actor(c)),(a,c)=>connectLampClasses(env,a,c)).summary=async a=>connectLampSummary(a)
 const ownerInbox=mutation('destinations.connect_owner',"Send alerts to the owner's own sign-in address",connectOwnerInput,['external','live'],['NOTIFY-001'],(a,c)=>connectOwner(env,a,c),(_,c)=>connectOwnerClasses(env,c));ownerInbox.summary=async a=>connectOwnerSummary(a)
 ownerInbox.description="Send alerts to the owner's own sign-in address by email. Use it when uptime.routes.read shows no ready recipient. A new installation alerts every enabled destination about every monitor, so no route is needed. It returns the destination already there, if any, exactly as the owner left it. Prove it with uptime.destinations.drill. Propose any other address with uptime.destinations.propose. Slack or a webhook is added by a person in Settings › Alerts."
 const proposed=mutation('destinations.propose','Propose an email address for alerts, which the owner confirms',proposeInput,['standard'],['NOTIFY-001'],(a,c)=>proposeAddress(env,a,c),async(_,c)=>{await authority(env,c,'secret_write',[],undefined,true);return [facts('standard')]});proposed.summary=async a=>proposeSummary(a)
 proposed.description="Save one email address that should get Uptime's alerts, switched off. Nothing is sent to it until the owner confirms it in Settings › Alerts with a second factor; the answer has the link and the words to pass on. uptime.destinations.read then shows enabled true. An address that is already saved comes back as it is. For the owner's own address use uptime.destinations.connect_owner, which needs no confirmation."
 const watcher=mutation('watcher.propose','Propose the outside service that notices when Uptime itself stops',proposeWatcherInput,['standard'],['OPS-001'],(a,c)=>watcherPropose(env,a,c),async(_,c)=>{await watcherAuthority(env,c);return [facts('standard')]});watcher.summary=async a=>watcherProposeSummary(env,a)
 watcher.description="Propose the public https:// address of a heartbeat service that runs outside Uptime. Uptime calls nothing until the owner says yes in Settings › Alerts with a second factor; the answer has the link and the words to pass on. The newest proposal counts. An address in force stays in force until then. uptime.watcher.read then shows whether the calls arrive. Give that service a grace of at least 20 minutes: an update of Uptime can pause the calls that long."
 for(const verb of ['test','drill'] as const){const tool=mutation('destinations.'+verb,verb==='test'?'Queue an attributed native test send':'Queue a native recipient-confirmed channel drill',idSchema,['external'],[verb==='test'?'NOTIFY-001':'DRILL-001'],async(a,c)=>{const access=await authority(env,c,'secret_write',[],undefined,true),native={...env,DB:authorizedDatabase(env,access)},result=(await confirmedDestination(env,a.id),verb==='test')?await testDestination(native,a.id,delegation(c)):await startDrill(native,a.id,c.person.id,delegation(c));c.emit('destination.test.queued',`uptime://destinations/${a.id}`);return result},async(a,c)=>{await reads.destinationRead(env,c,String(a.id));await confirmedDestination(env,String(a.id));return [facts('external',{counterparty:'known'})]});tool.description=verb==='test'?'Send one test message to an alert destination. It opens no incident and changes no monitor. Cron sends it, usually within a minute. Then uptime.destinations.read shows under latestTest what the receiver answered. Use this for Lamp, which has nobody to confirm a drill. An accepted test shows that the address works; Lamp also needs each monitor to have a component there.':'Send one alert drill that asks the recipient to confirm they received it. It changes no monitor or incident. Cron sends it, usually within a minute. Then uptime.destinations.read shows under latestDrill what the provider answered and whether the recipient confirmed. Only the recipient opens the link in the message.'}
 const notification=mutation('destinations.dispatch','Admit an existing native notification at its transport boundary',schema({id:string,delivery_id:string,credential_id:string}),['external'],['DELIVERY-001','NOTIFY-001'],async(a,c)=>{if(c.door!=='embedded')throw new ToolRefusal('runner_protocol_required');await reads.destinationRead(env,c,a.id);const job=await env.DB.prepare('SELECT 1 FROM notification_jobs WHERE id=? AND destination_id=? AND credential_id=?').bind(a.delivery_id,a.id,a.credential_id).first();if(!job)throw unavailable();return {admitted:true}},async(a,c)=>{await reads.destinationRead(env,c,String(a.id));return [facts('external',{counterparty:'known'})]})
 notification.exposure='invoke'
 notification.continuationItem=async(a,c)=>{
  await reads.destinationRead(env,c,String(a.id))
  const row=await env.DB.prepare('SELECT n.delivery_id,n.principal FROM uptime_agent_notifications n JOIN notification_jobs j ON j.id=n.delivery_id WHERE n.delivery_id=? AND j.destination_id=? AND j.credential_id=?').bind(a.delivery_id,a.id,a.credential_id).first<{delivery_id:string;principal:string}>()
  const saved=row?JSON.parse(row.principal):null
  return row&&saved?.operationId?{id:row.delivery_id,operationId:saved.operationId}:null
 }


 read('destinations.drill_schedule','Read consented drills and internal owner reminders',idSchema,['AGENT-004'],async(a,c)=>{await authority(env,c,'secret_write',[],undefined,true);await reads.destinationRead(env,c,a.id);return drillScheduleView(env,a.id)})
 mutation('destinations.schedule_drills','Schedule drills within explicit company consent',schema({id:string,consent_id:string}),['external'],['AGENT-004'],async(a,c)=>{const access=await authority(env,c,'secret_write',[],undefined,true);await reads.destinationRead(env,c,a.id);return scheduleDrills({...env,DB:authorizedDatabase(env,access)},a.id,a.consent_id,delegation(c))},async(a,c)=>{await authority(env,c,'secret_write',[],undefined,true);await reads.destinationRead(env,c,String(a.id));const consent=await drillConsent(env,String(a.id));return [facts('external',{measure:consent?JSON.parse(consent.config).maxDrills:1,counterparty:'known'})]})
 for(const reminder of [false,true]){
  const tool=mutation(reminder?'destinations.remind_drill_owner':'destinations.run_scheduled_drill',reminder?'Record a due internal route-owner reminder':'Run one bounded consented drill',schema({id:string,schedule_id:string,...(reminder?{run_id:string,number:integer}:{due_at:integer})}),reminder?['standard']:['external'],['AGENT-004'],async(a,c)=>{
   if(c.door!=='embedded')throw new ToolRefusal('runner_protocol_required')
   const access=await authority(env,c,'secret_write',[],undefined,true),native={...env,DB:authorizedDatabase(env,access)}
   return reminder?remindDrillOwner(native,a.id,a.schedule_id,a.run_id,a.number):executeScheduledDrill(native,a.id,a.schedule_id,a.due_at)
  },async(a,c)=>{await authority(env,c,'secret_write',[],undefined,true);await reads.destinationRead(env,c,String(a.id));return [facts(reminder?'standard':'external',reminder?{}:{counterparty:'known'})]})
  tool.exposure='invoke'
  tool.continuationItem=async(a,c)=>{await reads.destinationRead(env,c,String(a.id));const row=await scheduledDrillRecord(env,String(a.id),String(a.schedule_id)),who=row?JSON.parse(row.principal):null;return who?.operationId?{id:reminder?`${row.id}:${a.run_id}:${a.number}`:`${row.id}:${a.due_at}`,operationId:who.operationId}:null}
 }
 const memberSchema=schema({id:string,version:integer,role:{type:'string',enum:['admin','editor','responder','read-only']},scopes:{type:'array',maxItems:30,items:{type:'object',properties:{kind:{type:'string',enum:['service','team']},value:string},required:['kind','value'],additionalProperties:false}}})
 const memberChange=async(a:any)=>{const target=await env.DB.prepare('SELECT o.id,o.role,o.version,r.role product_role,r.revision FROM oa_operators o JOIN uptime_member_roles r ON r.operator_id=o.id WHERE o.id=?').bind(a.id).first<any>();if(!target)throw unavailable();const scopes=(await env.DB.prepare('SELECT kind,value FROM uptime_member_scopes WHERE operator_id=? ORDER BY kind,value').bind(a.id).all<any>()).results;const rank:any={owner:5,admin:4,editor:3,responder:2,'read-only':1};const widens=rank[a.role]>rank[target.product_role]||['service','team'].some(kind=>{const before=scopes.filter(s=>s.kind===kind).map(s=>s.value),after=a.scopes.filter((s:any)=>s.kind===kind).map((s:any)=>s.value);return before.length>0&&(!after.length||after.some((v:string)=>!before.includes(v)))});return {target,widens}}
 const members=mutation('access.update','Change a native member product role and service/team scopes',memberSchema,['access'],['ACCESS-001'],async(a,c)=>{const access=await authority(env,c,'members',[],undefined,true);if(access.kind==='credential')throw new ToolRefusal('insufficient_scope');const {target}=await memberChange(a),value=assignment({role:a.role,scopes:a.scopes});mayAssign(access,value,target);if(a.id===c.person.id)throw new ToolRefusal('another_administrator_required');if(target.revision!==a.version)throw new ToolRefusal('revision_conflict');
  const extra=(statements:{sql:string;values:any[]}[])=>statements.some(s=>s.sql.startsWith('UPDATE oa_operators SET role='))?assignments(env,'id=?',[a.id],value):[];
  const configured={...env,DB:authorizedDatabase(env,access,extra)};
  if(target.role!==baseRole(a.role))await operatorAuth(configured).delegatedAdministration({personId:c.person.id,auditLabel:agentActorRef(c.agent.id),agentId:c.agent.id}).setRole(a.id,baseRole(a.role));
  else await authorizedDatabase(env,access).batch([mutationGuard(env,'EXISTS(SELECT 1 FROM oa_operators o JOIN uptime_member_roles r ON r.operator_id=o.id WHERE o.id=? AND o.version=? AND r.revision=?)',[a.id,target.version,a.version]),...assignments(env,'id=?',[a.id],value)]);
  return {id:a.id,role:a.role,scopes:a.scopes}
 },async(a,c)=>{await authority(env,c,'members',[],undefined,true);return [facts('access',{direction:(await memberChange(a)).widens?'widens':'narrows'})]},async(a)=>{const row=await env.DB.prepare('SELECT revision FROM uptime_member_roles WHERE operator_id=?').bind(a.id).first<{revision:number}>();return row?.revision??null})
 members.authority=async(a)=>({subject:String(a.id),widens:(await memberChange(a)).widens});members.proof='native';members.proofKind='step_up'

 mutation('discovery.start','Start bounded native read-only website discovery',schema({url:{type:'string',minLength:1,maxLength:2048}}),['external'],['DISCOVERY-001'],async(a,c)=>{const access=await authority(env,c,'discovery_write',[],undefined,true);if(access.kind==='credential')throw new ToolRefusal('insufficient_scope');const db=authorizedDatabase(env,access,statements=>statements.filter(s=>s.sql.startsWith('INSERT INTO discovery_jobs')).map(s=>env.DB.prepare('INSERT INTO uptime_agent_discoveries(id,principal) SELECT id,? FROM discovery_jobs WHERE id=?').bind(JSON.stringify(delegation(c)),s.values[0])));const result=await createDiscovery({...env,DB:db},JSON.stringify({url:a.url}),access).catch((error:Error&{status?:number})=>{if(error.status===400||error.status===429)throw new ToolRefusal('native_operation_refused',error.message,{reason:error.message});throw error});c.emit('discovery.created',`uptime://discoveries/${result.id}`);return result},async(_,c)=>{await authority(env,c,'discovery_write',[],undefined,true);return [facts('external',{counterparty:'public'})]}).description='Start bounded read-only discovery of one public website from its full address, such as https://example.com. A connected private runner does the reading. A hosted installation without one refuses: read the site and its sitemap yourself, then use uptime.monitors.create once for each page worth watching.'
 const discovery=mutation('discovery.dispatch','Admit native discovery to its authenticated runner',schema({id:string,runner_id:string}),['external'],['DISCOVERY-001'],async(a,c)=>{if(c.door!=='embedded')throw new ToolRefusal('runner_protocol_required');const access=await authority(env,c,'discovery_write',[],undefined,true);return claimAdmittedDiscovery({...env,DB:authorizedDatabase(env,access)},a.id,a.runner_id)},async(a,c)=>{await reads.discoveryRead(env,c,String(a.id));return [facts('external',{counterparty:'public'})]})
 discovery.exposure='invoke'
 discovery.continuationItem=async(a,c)=>{
  await reads.discoveryRead(env,c,String(a.id))
  const row=await env.DB.prepare('SELECT id,principal FROM uptime_agent_discoveries WHERE id=?').bind(a.id).first<{id:string;principal:string}>()
  const saved=row?JSON.parse(row.principal):null
  return row&&saved?.operationId?{id:row.id,operationId:saved.operationId}:null
 }
 return definitions.map(tool=>acceptShownIds(env,tool)).sort((a,b)=>a.name.localeCompare(b.name))
}
