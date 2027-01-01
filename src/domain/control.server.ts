import {storageWarning} from './storage-pressure.server.ts'
import type {MonitorCheckMessage} from './monitor-check-dispatch.server.ts'
import {ordinaryMonitor} from './due-watch.server.ts'
import {get,monitorColumns,monitorRow} from './monitor-row.server.ts'
export {get} from './monitor-row.server.ts'
import {observationsAt,assignmentsAt} from './check-evidence-query.ts'
import {recentQuietSlots} from './quiet-checks.ts'
import {checkerStatus} from './checker-status.ts'
import {setupNeeded} from './check-setup.server.ts'
import {definitionTimeline} from './incident-work/definition-timeline.server.ts'
import type {CredentialAuthority} from './api-keys/model.server.ts'
// @ts-ignore Shared monitor metadata vocabulary.
import {MONITOR_METADATA_FIELDS} from './monitor-metadata.mjs'
// @ts-ignore Shared immutable maintenance calendar.
import {activeMaintenance,intervals as maintenanceIntervals} from './planned-maintenance.mjs'
import {endMoves} from './planned-maintenance/history.server.ts'
import {runnerRuntime} from './private-runner.ts'
import {hostedInstallation} from './hosted-runner.ts'
import {cronStarted} from './cron-run.server.ts'
import {currentDefinition,readSchedule,scheduleFor,type Schedule} from './scheduled-run.server.ts'
import {openExpiryEvents} from './expiry-notices.server.ts'
import {notificationOverview} from './notifications.server.ts'
import {notificationPreferences} from './notification-preferences.server.ts'
import {installationName} from './installation-name.server.ts'
import {mutationGuard,auditStatement,type AuditActor} from './audit.server.ts'
import {availabilityOverview} from './availability.server.ts'
import {operatorSession,type AuthBindings} from './operator-auth.server.ts'
// Server-only Worker control plane. Policy is edition-selected family source.
// @ts-ignore checked by family policy tests
import {validateDefinition,validateMonitorName} from './policy.mjs'
// @ts-ignore Edition flow vocabulary is JavaScript shared with the runner.
import {requirementChange} from './flow.mjs'
import {CONTACT_FRESHNESS_MS,readContact} from './runner-contact.server.ts'
import {overviewClock,type OverviewClock} from './overview-refresh.server.ts'
import {monitorListValidator} from './overview-etag.server.ts'
import {externalCheck,externalCheckOf} from './external-check.server.ts'
import {assignDefinition,listRunners,ensureFirstRunner,runnerIdentity} from './runner-registration.server.ts'
import {attemptSnapshot} from './attempt-checkpoint.server.ts'
import {legacyWarning} from './legacy-monitoring.server.ts'
import {definitionChange,definitionChangeNote} from './flow-changes.server.ts'
import {projectRecentAttempts} from './attempt-projection.ts'
import {acceptanceMs} from './schedule.ts'
import {activeFlow,activatesFlow,commitRevisions,flowRunnerCheck,flowUsage} from './flow-capacity.server.ts'
export interface Bindings extends AuthBindings {
 MONITOR_CHECKS_0?:Queue<MonitorCheckMessage>;MONITOR_CHECKS_1?:Queue<MonitorCheckMessage>;MONITOR_CHECKS_2?:Queue<MonitorCheckMessage>;MONITOR_CHECKS_3?:Queue<MonitorCheckMessage>;
 REGION_PROBE?:DurableObjectNamespace;
 readCredential?:CredentialAuthority;ASSETS?:Fetcher;RER_DEPLOY_SOURCE?:string;RER_DEPLOY_FINGERPRINT?:string;RER_VERSION?:{id:string;timestamp?:string};DB:D1Database;UPTIME_RUNNER_KEY:string;UPTIME_SYNTHETIC_PORT:string;UPTIME_HEARTBEAT_URL?:string;UPTIME_START_URL?:string;BUSINESS_NAME?:string;UPTIME_FIRST_RUN?:string;UPTIME_DEPLOY_ENVIRONMENT?:string;UPTIME_HEARTBEAT_INTERVAL_MS?:string;UPTIME_RUNNER_STALE_MS?:string;UPTIME_WATCH_REPEAT_MS?:string;UPTIME_DIGEST_INTERVAL_MS?:string}
export function grants(env:Bindings){if(!env.UPTIME_SYNTHETIC_PORT)return [];const port=Number(env.UPTIME_SYNTHETIC_PORT),origin=new URL(env.UPTIME_ORIGIN??'http://localhost'),controlPort=Number(origin.port||(origin.protocol==='https:'?443:80));if(!Number.isInteger(port)||port<1||port>65535||port===controlPort)throw Error('Invalid local endpoint grant');return [port]}
export async function session(env:Bindings,request:Request){return Boolean(await operatorSession(env,request))}
async function currentMonitorState(env:Bindings,m:ReturnType<typeof monitorRow>&{checkRevision?:number},now:number,schedule:Schedule,readOnly=false,clock?:OverviewClock){
 const snapshot=await attemptSnapshot(env,m.id,m.checkRevision??m.revision,m.definition,now,undefined,readOnly);
 const current=currentDefinition(m.definition,schedule,m.id);
 const state:any={...projectRecentAttempts(current,snapshot.slots,snapshot.observations,now,snapshot.checkpoint,clock?.attempts(current,snapshot.slots)),notificationOpen:m.storedState.notificationOpen,incidentKey:m.storedState.incidentKey};
 if(state.notificationOpen&&state.targetState==='Healthy'&&state.recoveryStreak<m.definition.recoverSlots){
  state.targetState=state.underlyingState='Recovering';if(!state.maintenance)state.state='Recovering';state.confirmedFailure=true;
 }
 return state;
}
// The watch needs the same evidence and recovery rules as the overview.
export async function currentTargetsHealthy(env:Bindings){
 const now=Date.now();
 const {results}=await env.DB.prepare(`SELECT ${monitorColumns} FROM checking_monitors m WHERE ${ordinaryMonitor}`).all<any>();
 const enabled=results.map(monitorRow).filter(m=>m.definition.enabled);
 const schedule=await readSchedule(env,now);
 const states=await Promise.all(enabled.map(m=>currentMonitorState(env,m,now,schedule)));
 return states.every(state=>state.targetState==='Healthy');
}
async function monitorState(env:Bindings,m:ReturnType<typeof monitorRow>&{checkRevision:number},now:number,runners:any[],legacy:any,staleMs:number,readOnly:boolean,clock:OverviewClock,schedule:Schedule){
 clock.maintenance(m.definition);
 const state=await currentMonitorState(env,m,now,schedule,readOnly,clock);
 const changed=m.storedState.notificationOpen?await definitionChange(env,m.id,m.storedState.incidentRevision,m.checkRevision,m.definition):null;if(changed){state.definitionChange=changed;state.reason+=definitionChangeNote(changed)}
 const activeLabels=new Set();
 for(const assignment of Object.values(m.definition.assignments??(legacy?{legacy:{runnerId:legacy.runner_id,networkLabel:legacy.network_label}}:{})) as any[]){
  const runner=runners.find((r:any)=>r.runnerId===assignment.runnerId) as any;
  if(runner&&runner.revokedAt===null&&runner.lastContactAt!==null&&runner.lastContactAt<=now&&now-runner.lastContactAt<=staleMs)activeLabels.add(assignment.networkLabel);
 }
 const checking=checkerStatus(m.definition,runners,now,staleMs);
 const maintenanceEndsAt:number|undefined=activeMaintenance(m.definition,now)?.endsAt;
 const prepared=await env.DB.prepare('SELECT principal FROM uptime_agent_revisions WHERE monitor_id=? AND revision=?').bind(m.id,m.revision).first<{principal:string}>();
 const setup=await setupNeeded(env,m.id,m.definition,runners);
 if(setup)state.reason=setup;
 return {...m,checking,...(setup?{setup}:{}),...await flowUsage(env,m.id,m.checkRevision,m.definition,now),...(prepared?{preparedBy:JSON.parse(prepared.principal).attribution}:{}),...(maintenanceEndsAt===undefined?{}:{maintenanceEndsAt}),configurationWarning:m.definition.assignments?null:legacyWarning,activeVantages:activeLabels.size,state:m.definition.enabled?state:{...state,state:'Paused',targetState:'Unknown',reason:setup??'Monitor paused; historical observations do not establish current target health.'}};
}
const overviewColumns='id,edit_revision AS revision,edit_definition AS definition,revision AS check_revision,next_due,state'
// A monitor's page reads only its own monitor (`monitorId`): the same projection, its own alerts and no installation-wide
// notification history, so opening one monitor costs one monitor's reads however many the installation has. Both carry the
// installation's one time zone (Settings › General), which the console's report, maintenance and job forms start from. Reads that do
// not depend on each other run together: each is a D1 round trip, and a hosted console waits for the slowest chain.
export async function overview(env:Bindings,{monitorId,readOnly=false,list,owner=false}:{monitorId?:string;readOnly?:boolean;owner?:boolean;list?:{key:string;tag?:string}}={}){
 const now=Date.now(),staleMs=Number(env.UPTIME_RUNNER_STALE_MS??120000);
 const clock=overviewClock(now,Boolean(list));
 if(!Number.isSafeInteger(staleMs)||staleMs<=0)throw Error('Invalid monitoring watch interval');
 // The first runner rows exist after the first overview; only an installation still missing one writes them, then reads again.
 const present=async()=>{const [runners,legacy]=await Promise.all([listRunners(env),runnerIdentity(env)]);return legacy&&(!hostedInstallation(env)||runners.some((r:any)=>r.hosted))?{runners,legacy}:null};
 const [schedule,found,rows,alerts,started,contact,external,notifications,preferences,name,pressure]=await Promise.all([readSchedule(env,now),present(),
  (monitorId===undefined?env.DB.prepare(`SELECT ${overviewColumns} FROM checking_monitors ORDER BY position`):env.DB.prepare(`SELECT ${overviewColumns} FROM checking_monitors WHERE id=?`).bind(monitorId)).all<any>(),
  (monitorId===undefined?env.DB.prepare('SELECT * FROM outbox ORDER BY rowid DESC LIMIT 200'):env.DB.prepare('SELECT * FROM outbox WHERE monitor_id=? ORDER BY rowid DESC LIMIT 200').bind(monitorId)).all<any>(),
  cronStarted(env),readContact(env.DB,now),externalCheck(env),monitorId===undefined&&!readOnly?notificationOverview(env):null,monitorId===undefined&&!readOnly?null:notificationPreferences(env),installationName(env),
  owner&&monitorId===undefined?storageWarning(env.DB,now):undefined]);
 const {runners,legacy}=found??(readOnly?{runners:await listRunners(env),legacy:await runnerIdentity(env)}:(await ensureFirstRunner(env),(await present())!));
 if(!readOnly)clock.contact(contact.lastContactAt,CONTACT_FRESHNESS_MS);
 for(const runner of runners)if(runner.revokedAt===null&&(!list||!runner.hosted)){
  clock.contact(runner.lastContactAt,staleMs);
  if(!runner.hosted&&staleMs!==CONTACT_FRESHNESS_MS)clock.contact(runner.lastContactAt,CONTACT_FRESHNESS_MS);
 }
 const basics=rows.results.map(row=>({...monitorRow(row),checkRevision:row.check_revision as number}));
 if(schedule.staleAt!==null)clock.at(schedule.staleAt+1);
 if(schedule.settles!==null)clock.at(schedule.settles+1);
 const running=scheduleFor(schedule,now,id=>basics.some(m=>m.id===id));
 const [monitors,fullAvailability]=await Promise.all([Promise.all(basics.map(m=>monitorState(env,m,now,runners,legacy,staleMs,readOnly,clock,schedule))),list?undefined:availabilityOverview(env.DB,basics,now)]);
 // Such a check reads Healthy until the day it fails, so its open warning is shown beside its state.
 const dated=readOnly?[]:basics.filter(m=>['tls','domain'].includes(m.definition.type)&&m.definition.enabled).map(m=>m.id)
 const expiry=dated.length?await openExpiryEvents(env,dated):new Map()
 const common={...(pressure?{storageWarning:pressure}:{}),alerts:alerts.results.map(r=>({...r,event:JSON.parse(r.event)})),
  runner:{...runnerRuntime(env,runners),cronStarted:started,schedule:running,identity:'private-runner',version:'uptime-node/0.1.0',independentVantage:new Set(runners.filter((r:any)=>r.revokedAt===null).map((r:any)=>r.networkLabel)).size>1,runners,...(readOnly?{}:{grants:grants(env),contact,externalCheckUrl:external.url})},
  installationName:name,timeZone:(notifications?.preferences??preferences)!.timeZone,...(notifications?{notifications}:{}),now};
 const interval=clock.interval();
 // Match the list's status, failing locations and checker warnings. Probe
 // timestamps and confirmation counters belong to the detail view.
 const validator=list?await monitorListValidator(env,list.key,list.tag,[
  monitors.map(m=>[m.id,m.revision,m.definition,m.flowUsage,m.configurationWarning,m.setup,m.maintenanceEndsAt,
   m.state.state,m.state.notificationOpen,m.state.incidentKey,
   m.state.regions?.map(({probe,state}:any)=>[probe,state]),m.checking.reporting,
   m.checking.missing.map(({name,thisComputer})=>[name,thisComputer])]),
  runners.map(({lastContactAt,...runner})=>runner),common.runner.hosted,started,pressure,[running.state,running.failing,running.explanation],name,common.timeZone,common.alerts,[...expiry],
  notifications&&{...notifications,runnerContact:undefined},
 ],now,interval.expiresAt):undefined;
 if(validator?.unchanged)return {headers:validator.headers};
 const availability=fullAvailability??await availabilityOverview(env.DB,basics,now,true);
 const snapshot={...common,monitors:monitors.map(m=>({...m,...(expiry.has(m.id)?{expiry:expiry.get(m.id)}:{}),availability:availability.get(m.id),externalCheck:externalCheckOf(m.definition,external)}))};
 return {snapshot,headers:validator?.headers,...interval};
}
// When the monitor's previous scheduled check last started at any vantage: the claim time (a scheduled slot's lease runs exactly
// one acceptance window from its claim), the latest delivery of its part to a vantage, or the latest reported start of a vantage's
// first attempt, whichever is latest. Slots restored from an archive ran elsewhere and never set this installation's schedule.
export async function lastScheduledStart(env:Bindings,id:string){
 const row=await env.DB.prepare("SELECT id,due_at,lease_until,definition FROM slots WHERE monitor_id=? AND manual=0 AND lease_owner<>'restored-inactive' ORDER BY due_at DESC,rowid DESC LIMIT 1").bind(id).first<any>();
 // A quiet check (quiet-checks.ts) newer than the newest slot row is the previous scheduled check.
 const [quiet]=await recentQuietSlots(env.DB,id,1,{after:row?.due_at??-1});
 const slot=quiet??row;if(!slot)return null;
 const hosted=quiet?JSON.parse(quiet.hosted):null;
 const started=hosted?{at:Math.max(...hosted.attempts.filter((o:any)=>o.attempt===0).map((o:any)=>o.startedAt))}:await env.DB.prepare(`SELECT MAX(json_extract(evidence,'$.startedAt')) AS at FROM (${observationsAt('?1')}) WHERE attempt=0`).bind(slot.id).first<any>();
 const delivered=hosted?{at:hosted.deliveredAt}:await env.DB.prepare(`SELECT MAX(delivered_at) AS at FROM (${assignmentsAt('?1')})`).bind(slot.id).first<any>();
 const claimed=slot.lease_until>0?slot.lease_until-acceptanceMs(JSON.parse(slot.definition)):null;
 const values=[claimed,delivered?.at,started?.at].filter(v=>Number.isSafeInteger(v));return values.length?Math.max(...values):null;
}
export function dependencyTargets(ids:string[],monitorId:string):[string,unknown[]]{
 return ['(SELECT COUNT(*) FROM monitors WHERE id<>? AND id IN (SELECT value FROM json_each(?)))=?',[monitorId,JSON.stringify(ids),ids.length]]
}

// A name has its own edit version and attribution, but cannot reassign a
// runner, start a schedule, change dispatch authority or invalidate a claim.
// Copy only the definition: concurrent results own state and next_due.
export async function renameRunningMonitor(env:Bindings,old:NonNullable<Awaited<ReturnType<typeof get>>>,name:unknown,actor:AuditActor){
 if(!actor.delegation?.consent||old.definition.enabled!==true)throw Error('Delegated running monitor required')
 const {id,revision:version}=old,revision=version+1
 const data=JSON.stringify({...old.definition,name:validateMonitorName(name)})
 await env.DB.batch([
  mutationGuard(env,'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?)',[id,version]),
  env.DB.prepare(`INSERT INTO uptime_agent_revisions(monitor_id,revision,principal,check_revision)
   SELECT id,?,?,revision FROM checking_monitors WHERE id=? AND edit_revision=?`)
   .bind(revision,JSON.stringify(actor.delegation),id,version),
  env.DB.prepare('INSERT INTO revisions(monitor_id,revision,definition,created_at) VALUES(?,?,?,?)').bind(id,revision,data,Date.now()),
  env.DB.prepare('UPDATE monitors SET revision=?,definition=? WHERE id=? AND revision=?').bind(revision,data,id,version),
 ])
 return {revision}
}

// An edit moves the heartbeat's address and key from the previous check, even when its latest edit was a rename. The monitor
// row and the new revision are already written. Receipts move along, except where they would be held against the job:
// - A resumed job starts afresh. Its calls were refused while it was paused, so nothing from before is a missed check-in,
//   a run that goes on or a failure that still stands. The first deadline counts from the resume.
// - A schedule that expects the job sooner or at other times counts from the edit, not from a check-in under the old one.
// - After a reported failure an older check-in is no proof that the job works: the check stays Unknown until the job calls.
const heartbeatChange=(changed:string)=>`EXISTS(SELECT 1 FROM revisions o JOIN revisions n ON n.monitor_id=o.monitor_id AND n.revision=?1
     WHERE o.monitor_id=?2 AND o.revision=?3 AND (${changed}))`
const setting=(row:'o'|'n',path:string)=>`json_extract(${row}.definition,'$.${path}')`,allowed=(row:'o'|'n')=>`${setting(row,'heartbeat.maxAgeMs')}+COALESCE(${setting(row,'heartbeat.graceMs')},0)`
const resumed=`${setting('o','enabled')}=0 AND ${setting('n','enabled')}=1`
const expectedSooner=`${setting('n','heartbeat.cron')} IS NOT ${setting('o','heartbeat.cron')} OR ${setting('n','heartbeat.timeZone')} IS NOT ${setting('o','heartbeat.timeZone')} OR ${allowed('n')}<${allowed('o')}`
/** Between two revisions `o` and `n` of a job: the edit from which its next deadline counts, whenever it last called. */
export const jobClockRestarts=`${resumed} OR ${expectedSooner} OR ${setting('o','type')}<>${setting('n','type')}`
export const carryHeartbeatTokenSql=`UPDATE heartbeat_authority SET revision=?1,
     received_at=CASE WHEN ${heartbeatChange(`${resumed} OR ${expectedSooner}`)} OR EXISTS(SELECT 1 FROM heartbeat_runs r WHERE r.id=last_completed_id AND r.state='fail') THEN NULL ELSE received_at END,
     started_at=CASE WHEN ${heartbeatChange(resumed)} THEN NULL ELSE started_at END,
     last_completed_id=CASE WHEN ${heartbeatChange(resumed)} THEN NULL ELSE last_completed_id END
    WHERE monitor_id=?2 AND revision=COALESCE((SELECT check_revision FROM uptime_agent_revisions WHERE monitor_id=?2 AND revision=?3),?3)`

// The statements that make `definition` the monitor's next immutable revision (or its first). A new revision is due
// no sooner than the shorter of its old and new intervals after the monitor's previous scheduled check started, so an
// edit never makes checks run closer together than either cadence, and never delays one by a whole new longer interval. The caller adds its own guards and runs everything in one batch.
// A heartbeat keeps its check-in address and key through every edit, pause and resume, with its sequence, so the owner's jobs
// keep calling. They end when the owner replaces them (keepHeartbeatToken false) or the monitor changes its type.
export async function revisionStatements(env:Bindings,definition:any,old:Awaited<ReturnType<typeof get>>,key:string,now:number,actor:AuditActor,{keepHeartbeatToken=true,started}:{keepHeartbeatToken?:boolean;/** The last scheduled start, where the caller has read it. */started?:number|null}={}){
 if(started===undefined)started=old?await lastScheduledStart(env,key):null
 const revision=(old?.revision??0)+1,data=JSON.stringify(definition),nextDue=Math.max(now,started===null?now:started+Math.min(definition.intervalMs,old!.definition.intervalMs));
 const state=JSON.stringify({state:'Unknown',confirmedFailure:old?.storedState.confirmedFailure??false,notificationOpen:old?.storedState.notificationOpen??false,incidentKey:old?.storedState.incidentKey??null,incidentRevision:old?.storedState.incidentRevision??null});
 return {revision,statements:[
  ...(activeFlow(definition)?[mutationGuard(env,...flowRunnerCheck(definition))]:[]),
  ...(definition.dependencies?.length?[mutationGuard(env,...dependencyTargets(definition.dependencies,key))]:[]),...(actor.delegation?[env.DB.prepare('INSERT INTO uptime_agent_revisions(monitor_id,revision,principal) VALUES(?,?,?)').bind(key,revision,JSON.stringify(actor.delegation))]:[]),...definitionTimeline(env,key,old?.definition,definition,revision,now,actor),...(old?[mutationGuard(env,'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?)',[key,old.revision])]:[]),old?env.DB.prepare('UPDATE monitors SET revision=?,definition=?,next_due=?,state=? WHERE id=? AND revision=?').bind(revision,data,nextDue,state,key,old.revision):env.DB.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)').bind(key,revision,data,nextDue,state),env.DB.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(key,revision,data,now),env.DB.prepare('INSERT OR IGNORE INTO evidence_generation(monitor_id) VALUES(?)').bind(key),
  ...(keepHeartbeatToken&&old?.definition.type==='heartbeat'&&definition.type==='heartbeat'?[env.DB.prepare(carryHeartbeatTokenSql)
    .bind(revision,key,old.revision)]:(old?.definition.type==='heartbeat'||definition.type==='heartbeat')?[auditStatement(env,actor,'credential_retire','credential',crypto.randomUUID(),'EXISTS(SELECT 1 FROM heartbeat_authority WHERE monitor_id=?)',[key],now),env.DB.prepare('DELETE FROM heartbeat_authority WHERE monitor_id=?').bind(key)]:[])]};
}
export async function save(env:Bindings,input:any,id?:string,actor:AuditActor={kind:'feature',ref:'cron-maintenance'},expectedRevision?:number,disposableCreator?:{operatorId:string;binding:string},options:{keepHeartbeatToken?:boolean}={}){
 if(disposableCreator&&id!==undefined)throw Error('Disposable ownership requires a new monitor');
 const old=id?await get(env,id):null;if(id&&!old)throw Error('Monitor not found');
 if(expectedRevision!==undefined&&old?.revision!==expectedRevision)throw Object.assign(Error('Monitor changed; refresh before saving'),{status:409});
 // Ordinary monitor forms predate calendars. Omitting that field keeps the
 // current windows; explicitly supplying [] cancels them as a new revision.
 const source={...Object.fromEntries(MONITOR_METADATA_FIELDS.filter((field:string)=>old&&Object.hasOwn(old.definition,field)).map((field:string)=>[field,old!.definition[field]])),...input,...(old&&!Object.hasOwn(input,'slow')?{slow:old.definition.slow}:{}),...(old&&!Object.hasOwn(input,'maintenanceWindows')?{maintenanceWindows:old.definition.maintenanceWindows}:{})};
 const valid=validateDefinition(source,grants(env));
 // A regional monitor saved without its assignments keeps the locations it already checks from while they still qualify (PROBE-001).
 const given=valid.regions&&input.assignments===undefined&&old?.definition.assignments?{...input,assignments:old.definition.assignments}:input;
 const definition=await assignDefinition(env,valid,given,old?.definition),now=Date.now(),key=id??crypto.randomUUID();
 if(definition.dependencies?.length){if(id&&definition.dependencies.includes(id))throw Error('A monitor cannot depend on itself');const found=await env.DB.prepare('SELECT id FROM monitors WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(definition.dependencies)).all<{id:string}>();if(found.results.length!==definition.dependencies.length)throw Error('Every dependency must name an existing monitor');}
 const statements=(await revisionStatements(env,definition,old,key,now,actor,options)).statements;
 if(disposableCreator)statements.push(env.DB.prepare('INSERT INTO uptime_agent_disposable_monitors(monitor_id,operator_id,creator_binding) VALUES(?,?,?)').bind(key,disposableCreator.operatorId,disposableCreator.binding));
 if(JSON.stringify(old?.definition.maintenanceWindows??[])!==JSON.stringify(definition.maintenanceWindows??[]))statements.push(auditStatement(env,actor,definition.maintenanceWindows?.length?'maintenance_apply':'maintenance_cancel','monitor',crypto.randomUUID(),'1',[],now));
 // A delegated monitor can complete first run once it watches the supplied
 // website. With no website configured, any enabled monitor is sufficient.
 if(!old&&actor.delegation?.consent&&env.RER_OWNER_CLAIM_INSTALLATION_ID&&env.UPTIME_FIRST_RUN!=='review'&&definition.enabled&&
  (!env.UPTIME_START_URL||(definition.type==='http'&&definition.network==='public'&&definition.url===new URL(env.UPTIME_START_URL).href))){
  statements.push(env.DB.prepare(`INSERT INTO uptime_first_run(id,completed_at)
   SELECT 1,? WHERE EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')
   ON CONFLICT(id) DO NOTHING`).bind(now,actor.delegation.person.id))
 }
 await commitRevisions(env,statements,Number(activatesFlow(definition,old?.definition)));return get(env,key)
}
export {claimAttempt as claim} from './attempt-claims.server.ts'
export {completeAttempts as complete} from './attempts.server.ts'
// A monitor's revisions, newest first: each save's number, time (its grid's start and next_due until the first claim) and
// definition, so the monitor page can bound every revision's scheduled due times and show past pauses and maintenance.
// Where a flow is involved, each revision also says how its set of required outcomes moved from the revision before it (`shrank`
// when something the earlier revision required is gone, which includes a flow edited into another type), so a quietly weakened
// flow shows in the history.
export async function revisions(env:Bindings,id:string){
 const rows=await env.DB.prepare(`SELECT r.revision,r.definition,r.created_at,a.check_revision FROM revisions r
  LEFT JOIN uptime_agent_revisions a ON a.monitor_id=r.monitor_id AND a.revision=r.revision
  WHERE r.monitor_id=? ORDER BY r.revision DESC LIMIT 100`).bind(id).all<any>()
 const all=rows.results.map(r=>({revision:r.revision as number,...(r.check_revision?{checkRevision:r.check_revision as number}:{}),start:r.created_at as number,definition:JSON.parse(r.definition)}))
 const now=Date.now();for(let index=0;index<all.length;index++){const row=all[index];Object.assign(row,{maintenanceIntervals:maintenanceIntervals(row.definition,row.start,Math.min(now+1,index?all[index-1].start:now+1))})}
 // A window's history: who moved its end, when, and from what to what.
 const moves=all.some(row=>row.definition.maintenanceWindows?.length)?await endMoves(env,id):null
 if(moves)for(const row of all)if(moves.has(row.revision))Object.assign(row,{maintenanceEndMoves:moves.get(row.revision)})
 const flowOf=(d:any)=>d?.type==='flow'?d.flow:null
 return all.map((r,i)=>{const before=all[i+1];return r.definition.type==='flow'||before?.definition.type==='flow'?{...r,flowChange:before?requirementChange(flowOf(before.definition),flowOf(r.definition)):null}:r})
}
export {history} from './history.server.ts'
export {archive,restore} from './archive.server.ts'
