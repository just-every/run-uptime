import {jobAddressWarning} from './job-address.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {recentQuietSlots} from '../domain/quiet-checks.ts'
import type {Context} from './authority.server.ts'
import {authority,evidenceAuthority,visibleIds,unavailable} from './authority.server.ts'
import {explainedStates,monitorRows,visibleSchedule} from './monitor-health.server.ts'
import {presentCheck} from './present-check.server.ts'
import {watchedFrom} from './watched-from.server.ts'
// @ts-ignore Shared native role vocabulary.
import {permitted} from '../domain/role-permissions.mjs'
import {readSchedule} from '../domain/scheduled-run.server.ts'
import {readWatcher} from '../domain/outside-watcher.server.ts'
import {externalCheckResult} from '../domain/state-reason.ts'
import {monitorReport,ReportInputError} from '../domain/reports/index.server.ts'
import {dayMs as DAY} from '../domain/availability-backfill.server.ts'
import {refusal} from './monitor-definition.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {incidentDetail} from '../domain/incident-work/read.server.ts'
import {destinationLabel} from '../domain/incident-work/notices.server.ts'
import {findIncident} from '../domain/incident-work/common.server.ts'
import {incidentArchiveColumns} from '../domain/incident-work/portability.server.ts'
import {evidenceSelection} from '../domain/failure-evidence-access.server.ts'
import {readAlertRoute,unheardByMonitor} from '../domain/alert-routes.server.ts'
import {coveredBy} from '../domain/planned-maintenance.server.ts'
import {joinedReads} from '../domain/joined-reads.ts'
import {endMoves} from '../domain/planned-maintenance/history.server.ts'
import {destinations} from '../domain/notification-destinations.server.ts'
import {latestTest} from '../domain/notifications.server.ts'
import {drillOverview} from '../domain/alert-drills.server.ts'
import {effectGrants} from '../domain/effect-grants.server.ts'
// Agent projections use allowlisted native metadata. Request definitions,
// target bodies, headers, signing material and provider endpoint URLs never
// enter ordinary reads. Protected snapshots use the separate evidence grant.
export function definitionView(d:any){
 return Object.fromEntries(['name','type','enabled','intervalMs','timeoutMs','retries','probes','regions','alarm','failureQuorum','confirmSlots','recoverSlots','freshnessMs','maintenanceUntil','maintenanceWindows','service','group','tags','outcome','dependencies','slow'].filter(key=>Object.hasOwn(d,key)).map(key=>[key,d[key]]))
}
type Page={cursor?:string;limit?:number}
export async function monitorRead(env:Bindings,ctx:Context,id:string){
 const {items,schedule}=await monitorPage(env,ctx,{limit:1},id)
 if(!items.length)throw unavailable()
 const [item]=items,warnings='check' in item?await jobAddressWarning(env,id,item.definition):[]
 return {...item,schedule,...(warnings.length?{warnings}:{})}
}
// The list also says whether a service outside Uptime notices when Uptime itself stops: no monitor can tell.
export async function monitorList(env:Bindings,ctx:Context,page:Page={}){
 const {schedule,...listed}=await monitorPage(env,ctx,page)
 return {schedule,outsideWatcher:(await readWatcher(env)).state,...listed}
}
async function monitorPage(env:Bindings,ctx:Context,{cursor='',limit=50}:Page,id?:string){
 const access=await authority(env,ctx,'read',id===undefined?[]:[id])
 // Native and credential selection apply before the lookahead. Project the same revision we selected.
 const rows=await monitorRows(env,access,`m.id${id===undefined?'>':'='}?`,[id??cursor],limit+1),page=rows.slice(0,limit)
 const now=Date.now(),running=await readSchedule(env,now)
 const [states,schedule]=await Promise.all([explainedStates(env,access,page,now,running),visibleSchedule(env,access,running,now)])
 // Whoever may replace one monitor's address or rules reads the present ones first. A list, a monitoring key and a viewer do not.
 const mayReplace=id!==undefined&&access.kind==='agent'&&permitted(access.role,'check_write')
 // Who may read alert routes also sees the hours in which an outage of a check would tell nobody.
 const unheard=access.kind==='agent'&&!access.scopes.length&&permitted(access.role,'settings_write')?await unheardByMonitor(env,page):null
 const from=mayReplace&&page.length?await watchedFrom(env,JSON.parse(page[0].definition)):null
 const items=page.map((row,i)=>({...states[i],...(unheard?{unheard:unheard.get(row.id)!}:{}),definition:definitionView(JSON.parse(row.definition)),...(mayReplace?{check:presentCheck(JSON.parse(row.definition)),watchedFrom:from}:{}),
  ...(row.principal?{preparedBy:JSON.parse(row.principal).attribution}:{})}))
 return {schedule,items,nextCursor:rows.length>limit?page.at(-1)!.id:null}
}
type AttemptCursor={dueAt:number;slotId:string;probe:string|null;attempt:number|null}
type AttemptPosition={id:string;due_at:number;probe:string|null;attempt:number|null}
type AttemptRow=AttemptPosition&{revision:number;manual:number;status:string;evidence:string|null}
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
function attemptOrder(a:AttemptPosition,b:AttemptPosition){
 return b.due_at-a.due_at||compare(a.id,b.id)||compare(a.probe??'',b.probe??'')||(a.attempt??-1)-(b.attempt??-1)
}
export async function historyRead(env:Bindings,ctx:Context,id:string,{cursor,limit=200}:{cursor?:AttemptCursor;limit?:number}={}){
 const explain=(await authority(env,ctx,'read',[id])).kind==='agent'
 const through=cursor?.dueAt??Number.MAX_SAFE_INTEGER
 // A page can split one slot's probes and retries. Include the anchor slot plus one lookahead,
 // then apply the same strict attempt boundary to stored and compact Worker results.
 const size=limit+1
 const stored=(await env.DB.prepare(`WITH recent AS (
  SELECT id,revision,due_at,manual,status,hosted FROM slots WHERE monitor_id=?1 AND due_at<=?2
   AND (due_at<?2 OR id>=?3) ORDER BY due_at DESC,id LIMIT ?4
 ), attempts AS (
  SELECT o.slot_id,o.probe,o.attempt,o.evidence FROM recent s CROSS JOIN observations o ON o.slot_id=s.id
  UNION ALL
  SELECT s.id,json_extract(o.value,'$.probe'),json_extract(o.value,'$.attempt'),o.value
  FROM recent s CROSS JOIN json_each(s.hosted,'$.attempts') o
 )
 SELECT s.id,s.revision,s.due_at,s.manual,s.status,o.probe,o.attempt,o.evidence FROM recent s LEFT JOIN attempts o ON o.slot_id=s.id
 WHERE s.due_at<?2 OR (s.id,coalesce(o.probe,''),coalesce(o.attempt,-1))>(?3,?5,?6)
 ORDER BY s.due_at DESC,s.id,o.probe,o.attempt LIMIT ?7`)
  .bind(id,through,cursor?.slotId??'',size+1,cursor?.probe??'',cursor?.attempt??-1,size).all<AttemptRow>()).results
 const after=stored.length===size?stored[size-1].due_at-1:-1
 const quiet:AttemptRow[]=(await recentQuietSlots(env.DB,id,size+1,{through,after})).flatMap(slot=>
  JSON.parse(slot.hosted).attempts.map((o:any)=>({id:slot.id,revision:slot.revision,due_at:slot.due_at,manual:slot.manual,status:slot.status,probe:o.probe,attempt:o.attempt,evidence:JSON.stringify(o)})))
 const anchor=cursor&&{due_at:through,id:cursor.slotId,probe:cursor.probe,attempt:cursor.attempt}
 const rows=[...stored,...quiet.filter(row=>!anchor||attemptOrder(row,anchor)>0)].sort(attemptOrder)
 const last=rows[limit-1]
 const nextCursor=rows.length>limit?{dueAt:last.due_at,slotId:last.id,probe:last.probe,attempt:last.attempt}:null
 return {id,nextCursor,items:rows.slice(0,limit).map(({evidence,...row})=>{const e=evidence?JSON.parse(evidence):null;return {...row,observation:e?{...Object.fromEntries(['id','probe','attempt','startedAt','completedAt','durationMs','outcome','finishedAt','classification','ok','status','elapsedMs','reason','verdict'].filter(k=>Object.hasOwn(e,k)).map(k=>[k,e[k]])),...(explain?{externalCheck:e.canary?externalCheckResult(e.canary):null}:{})}:null}})}
}
export async function revisionRead(env:Bindings,ctx:Context,id:string,{cursor,limit=100}:{cursor?:number;limit?:number}={}){
 await authority(env,ctx,'read',[id])
 const rows=(await env.DB.prepare(`SELECT revision,created_at,definition FROM revisions
  WHERE monitor_id=? AND revision<? ORDER BY revision DESC LIMIT ?`)
  .bind(id,cursor??Number.MAX_SAFE_INTEGER,limit+1).all<{revision:number;created_at:number;definition:string}>()).results
 const items=rows.slice(0,limit).map(row=>({revision:row.revision,start:row.created_at,definition:definitionView(JSON.parse(row.definition))}))
 return {id,items,nextCursor:rows.length>limit?items.at(-1)!.revision:null}
}
export async function maintenanceRead(env:Bindings,ctx:Context,{id,definition}:{id:string;definition:any}){
 const windows:any[]=definition.maintenanceWindows??[]
 if(!windows.length)return {id,windows}
 const visible=new Set(await visibleIds(env,ctx)),moves=[...(await endMoves(env,id)).values()].flat(),together={...env,DB:joinedReads(env.DB)}
 return {id,windows:await Promise.all(windows.map(async window=>({...window,monitorIds:(await coveredBy(together,window)).filter(held=>visible.has(held)),
  endMoves:moves.filter(move=>move.current&&move.windowId===window.id).map(({at,from,to,by})=>({at,from,to,by}))})))}
}
export async function incidentRead(env:Bindings,ctx:Context,id:string){
 const incident=await findIncident(env,id).catch(()=>{throw unavailable()});const access=await authority(env,ctx,'read',[incident.monitor_id]);
 const read=await incidentDetail({...env,...(access.kind==='credential'?{readCredential:access}:{})},id,access,{agentProjection:true})
 // The coordination projection retains narratives as untrusted text, while
 // private snapshots and provider payloads remain under their own grant.
 return {id:read.id,key:read.key,monitorId:read.monitorId,version:read.version,status:read.status,machineState:read.machineState,startedAt:read.startedAt,endedAt:read.endedAt,owner:read.owner,acknowledgedAt:read.acknowledgedAt,stopReason:read.stopReason,rootCause:read.rootCause,rootCauseCategories:read.rootCauseCategories,nextDue:read.nextDue,nextDueKind:read.nextDueKind,notices:read.notices,transport:read.transport,comments:read.comments.map(({history,...comment}:any)=>comment),timeline:read.timeline.filter((row:any)=>!['sibling_handoff','notification_outcome'].includes(row.kind)).map((row:any)=>({id:row.id,at:row.at,actor:row.actor,kind:row.kind,data:Object.fromEntries(['preparedBy','approvers','version','ownerId','channel','revision'].filter(key=>Object.hasOwn(row.data,key)).map(key=>[key,row.data[key]]))}))}
}
type ReportRange={period?:string;from?:number;to?:number}
export async function reportRead(env:Bindings,ctx:Context,id:string,{period,from,to}:ReportRange={}){
 await authority(env,ctx,'read',[id])
 const exact=from!==undefined||to!==undefined
 if(exact&&period)throw refusal('Supply from and to without a period')
 // One response-time point per hour for a day and per day beyond it: at five minutes a week is some 200 KB for each
 // monitor, more than an agent can read. The period's own statistics count every sample either way.
 const bucket=(exact?(to??0)-(from??0)<=DAY:!period||period==='24h')?'1h':'1d'
 const params=new URLSearchParams({bucket,...(period?{period}:{})})
 for(const [key,at] of Object.entries({from,to}))if(at!==undefined)params.set(key,new Date(at).toISOString())
 try{
  const report=await monitorReport(env,id,params)
  if(!report)throw unavailable()
  return report
 }catch(error){if(error instanceof ReportInputError)throw refusal(error.message);throw error}
}
export async function evidenceRead(env:Bindings,ctx:Context,id:string){await evidenceAuthority(env,ctx,id);return evidenceSelection(env,id)}
export async function routeRead(env:Bindings,ctx:Context,id:string){
 await authority(env,ctx,'settings_write',[id],undefined,true)
 const route=await readAlertRoute(env,id,{readOnly:true})
 // The console also receives email addresses and webhook templates for editing destinations.
 const fields=['id','kind','enabled','explicitOnly','created_at','credentialsAvailable','credentialError','webhookSigning','selected','eligible','reason','teamIds','contactSettings','order']
 const contact=(r:Record<string,unknown>&{name:string})=>({name:destinationLabel(r.name),
  ...Object.fromEntries(fields.filter(k=>Object.hasOwn(r,k)).map(k=>[k,r[k]]))})
 return {...route,recipients:route.recipients.map(contact),fallback:route.fallback.map(contact)}
}
export async function destinationRead(env:Bindings,ctx:Context,id:string){await authority(env,ctx,'secret_write',[],undefined,true);const found=(await destinations(env,{readOnly:true})).find(row=>row.id===id);if(!found)throw unavailable();return {id:found.id,name:found.name,kind:found.kind,enabled:found.enabled,credentialsAvailable:found.credentialsAvailable,credentialError:found.credentialError}}
// The console's own drill record: what the provider answered and what the recipient reported stay separate.
export async function destinationStatus(env:Bindings,ctx:Context,id:string){const found=await destinationRead(env,ctx,id);return {...found,...(await drillOverview(env))(id),latestTest:await latestTest(env,id)}}
export async function grantsRead(env:Bindings,ctx:Context,id:string){await authority(env,ctx,'secret_write',[id],undefined,true);const [effects,evidence]=await Promise.all([effectGrants(env,id),env.DB.prepare('SELECT operator_id,granted_at FROM failure_evidence_grants WHERE monitor_id=? ORDER BY operator_id').bind(id).all()]);return {id,effects:effects.grants,evidence:evidence.results}}
export async function witnessRead(env:Bindings,ctx:Context){
 const access=await authority(env,ctx),ids=await visibleIds(env,ctx),selection=JSON.stringify(ids),workspace=access.kind!=='credential'&&!access.scopes.length&&['owner','admin'].includes(access.role)
 const result:Record<string,unknown>={}
 for(const [name,sql] of [
  ['monitors','SELECT id,revision,definition,next_due,state FROM monitors WHERE id IN(SELECT value FROM json_each(?)) ORDER BY id'],
  ['revisions','SELECT monitor_id,revision,definition FROM revisions WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY monitor_id,revision'],
  ['incidents','SELECT * FROM incident_work WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY incident_id'],
  ['comments',`SELECT ${incidentArchiveColumns.incident_comments.join(',')} FROM incident_comments WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY id`],
  ['routes','SELECT * FROM alert_routes WHERE scope_value IN(SELECT value FROM json_each(?)) ORDER BY scope_kind,scope_value'],
  ['evidenceGrants','SELECT monitor_id,operator_id,granted_at FROM failure_evidence_grants WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY monitor_id,operator_id'],
  ['effectGrants','SELECT * FROM effect_grants WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY id'],
  ['outbox','SELECT id,status,event FROM outbox WHERE monitor_id IN(SELECT value FROM json_each(?)) ORDER BY id'],
 ] as const){const rows=(await env.DB.prepare(sql).bind(selection).all<any>()).results;result[name]={count:rows.length,sha256:await sha(JSON.stringify(rows))}}
 if(workspace)for(const [name,sql] of [
  ['destinations','SELECT id,name,kind,enabled,credential_id,deleted_at FROM notification_destinations ORDER BY id'],
  ['drillConsents','SELECT id,destination_id,credential_id,issuer_id,owner_id,config,revoked_at FROM alert_drill_consents ORDER BY id'],
  ['drillSchedules','SELECT id,consent_id,next_due,drills,state FROM alert_drill_schedules ORDER BY id'],
  ['drillRuns','SELECT id,schedule_id,due_at,drill_id,code,proposal,reminder_count,next_reminder FROM alert_drill_runs ORDER BY id'],
  ['drillReminders','SELECT run_id,number,owner_id,at FROM alert_drill_reminders ORDER BY run_id,number'],
  ['notifications','SELECT id,destination_id,credential_id,event_id,state,code,attempts FROM notification_jobs ORDER BY id'],
  ['discoveries','SELECT id,status,result,error,initiator_id,runner_id FROM discovery_jobs ORDER BY id'],
  ['members','SELECT operator_id,role,base_role,base_version,revision FROM uptime_member_roles ORDER BY operator_id'],
  ['scopes','SELECT operator_id,kind,value FROM uptime_member_scopes ORDER BY operator_id,kind,value'],
  ['definitionBatches','SELECT id,counts,undone_at FROM definition_batches ORDER BY id'],
 ] as const){const rows=(await env.DB.prepare(sql).all<any>()).results;result[name]={count:rows.length,sha256:await sha(JSON.stringify(rows))}}
 return result
}
export async function discoveryRead(env:Bindings,ctx:Context,id:string){
 await authority(env,ctx,'discovery_write',[],undefined,true)
 const row=await env.DB.prepare('SELECT id,url,status,network_label,result,error,stopped_at,stop_reason FROM discovery_jobs WHERE id=?').bind(id).first<any>();if(!row)throw unavailable()
 return {id:row.id,url:row.url,status:row.status,networkLabel:row.network_label,result:row.result?JSON.parse(row.result):null,error:row.error,stoppedAt:row.stopped_at,stopReason:row.stop_reason}
}
export async function batchRead(env:Bindings,ctx:Context,id:string){
 await authority(env,ctx,'import',[],undefined,true)
 const {listBatches}=await import('../domain/definitions/index.server.ts');const row=(await listBatches(env)).find(row=>row.id===id);if(!row)throw unavailable();return row
}
