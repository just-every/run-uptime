import {disposableActivity} from './disposable-activity.server.ts'
import {normalizeRouteFilters,normalizeRouteQuiet,routeIds,normalizeRouteSample,filterReasons,quietPreview,type RouteSample} from './alert-route-filters.ts'
import {liveRecipientSql} from './alert-team-policy.ts'
import {normalizeContactSettings,defaultContactSettings} from './contact-schedule.ts'
import {get,type Bindings} from './control.server.ts'
import {destinations} from './notification-destinations.server.ts'
import {mailConfigured,mailSimulated} from './mail.server.ts'
import {auditStatement,mutationGuard,type AuditActor} from './audit.server.ts'
import {installationTimeZone} from './notification-preferences.server.ts'
import {unheardReader,type Reach,type Unheard} from './unheard-hours.ts'
import type {ContactQuietHours} from './contact-quiet.ts'
import {digest} from './archive-schema.ts'
import {startDrill} from './alert-drills.server.ts'
import {routeScopes,scopeValue,defaultPolicy,routePolicy,effectivePolicy,normalizeFallback,type RouteScope,type RoutePolicy} from './alert-routes-policy.ts'
const gaps=['These routes apply to confirmed incident triggers and recoveries. Certificate and domain expiry warnings and renewals go to the contacts and teams selected here, once, without filters, delays, reminders, quiet hours or fallbacks.','Teams, filters, quiet hours and US business hours are set in this editor or through the API and CLI. A location filter matches the configured check locations of the monitor (probe IDs, shown with each location name), not a managed geographic taxonomy; severity is critical for outages, warning for Slow, info for dependency notices.','Contact delays and reminders start at confirmation. Fallback contacts are named only in a selected policy and receive incident triggers, not reminders, slow notices or tests.','Route settings and detailed change history stay in this installation; archives retain opaque audit entries.'];
// No secrets: only policy, monitor revisions and destination/custody identity.
// Fencing this snapshot makes the reviewed affected set and readiness atomic
// with a policy edit, even when another operator changes a broader scope.
const snapshotSql=`SELECT json_array(
 (SELECT json_group_array(json_array(scope_kind,scope_value,mode,destination_ids,contact_settings,fallback,team_ids,filters,quiet_hours,revision,updated_at,named_route_id)) FROM (SELECT * FROM alert_routes ORDER BY scope_kind,scope_value)),
 (SELECT json_group_array(json_array(id,revision,definition)) FROM (SELECT id,revision,definition FROM monitors ORDER BY id)),
 (SELECT json_group_array(json_array(id,name,kind,enabled,credential_id,deleted_at,cid,retired_at,unavailable_at,has_ciphertext,has_endpoint)) FROM
  (SELECT d.*,c.id cid,c.retired_at,c.unavailable_at,c.ciphertext IS NOT NULL has_ciphertext,c.endpoint IS NOT NULL has_endpoint FROM notification_destinations d LEFT JOIN notification_credentials c ON c.id=d.credential_id ORDER BY d.id))
 ,(SELECT json_group_array(json_array(id,name,enabled,revision)) FROM (SELECT * FROM alert_teams ORDER BY id))
 ,(SELECT json_group_array(json_array(team_id,operator_id)) FROM (SELECT * FROM alert_team_members ORDER BY team_id,operator_id))
 ,(SELECT json_group_array(json_array(destination_id,operator_id,credential_id,base_version,role_revision,enabled,updated_at)) FROM (SELECT * FROM alert_recipient_consents ORDER BY destination_id))
 ,(SELECT json_group_array(json_array(id,status,role,version)) FROM (SELECT * FROM oa_operators ORDER BY id))
 ,(SELECT json_group_array(json_array(operator_id,role,base_role,base_version,revision)) FROM (SELECT * FROM uptime_member_roles ORDER BY operator_id))
 ,(SELECT json_group_array(json_array(operator_id,kind,value)) FROM (SELECT * FROM uptime_member_scopes ORDER BY operator_id,kind,value))
 ) snapshot`;
async function snapshot(env:Bindings){return (await env.DB.prepare(snapshotSql).first<{snapshot:string}>())!.snapshot}
type Input={scope:RouteScope;mode:RoutePolicy['mode'];destinationIds:string[];contactSettings?:Record<string,any>;fallback:RoutePolicy['fallback'];teamIds?:string[];filters?:RoutePolicy['filters'];quietHours?:RoutePolicy['quietHours'];expectedRevision:number};
function validate(input:any):Input{
 if(!input||Object.keys(input).some(k=>!['scope','mode','destinationIds','contactSettings','fallback','teamIds','filters','quietHours','expectedRevision'].includes(k))||!routeScopes.includes(input.scope))throw Error('Choose monitor, service, group or installation scope');
 if(!(input.scope==='installation'?['all','selected']:['inherit','selected']).includes(input.mode))throw Error('Choose an allowed inheritance or selected-destinations policy');
 if(!Array.isArray(input.destinationIds)||input.destinationIds.length>100||input.destinationIds.some((id:any)=>typeof id!=='string'||!id||id.length>512||/[\x00-\x1f\x7f]/.test(id))||new Set(input.destinationIds).size!==input.destinationIds.length)throw Error('Use at most 100 distinct destination IDs');
 if(input.mode!=='selected'&&input.destinationIds.length)throw Error('Only a selected-destinations policy takes destination IDs');
 if(!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)throw Error('A current route revision is required');
 const fallback=normalizeFallback(input.fallback,input.mode,input.destinationIds);
 const teamIds=input.teamIds===undefined?undefined:routeIds(input.teamIds,'team IDs',30);if(input.mode!=='selected'&&teamIds?.length)throw Error('Only a selected policy takes teams');
 const filters=input.filters===undefined?undefined:normalizeRouteFilters(input.filters),quietHours=input.quietHours===undefined?undefined:normalizeRouteQuiet(input.quietHours);
 return {...input,teamIds,filters,quietHours,destinationIds:[...input.destinationIds].sort(),fallback,contactSettings:normalizeContactSettings(input.contactSettings??{},[...input.destinationIds,...fallback.destinationIds])};
}
// A monitor's route reads all four scopes for that monitor; the installation default (monitorId null) reads its own scope.
async function context(env:Bindings,monitorId:string|null,{readOnly=false}={}){
 const monitor=monitorId===null?null:await get(env,monitorId);if(monitorId!==null&&!monitor)throw Object.assign(Error('Monitor not found'),{status:404});
 const [rows,contacts]=await Promise.all([env.DB.prepare('SELECT * FROM alert_routes ORDER BY scope_kind,scope_value').all<any>(),destinations(env,{readOnly})]);
 return {monitor,rows:rows.results,policies:(monitor?routeScopes:['installation' as const]).map(scope=>scopedPolicy(rows.results,scope,monitor?scopeValue(scope,monitor):'')),destinations:contacts};
}
const scopedPolicy=(rows:any[],scope:RouteScope,value:string)=>{const row=rows.find(r=>r.scope_kind===scope&&r.scope_value===value);return row?routePolicy(row):defaultPolicy(scope,value)};
// The four scopes a monitor inherits through, with the reviewed policy in place of its own scope's saved one.
const monitorPolicies=(rows:any[],monitor:any,replaced?:RoutePolicy)=>routeScopes.map(scope=>{const value=scopeValue(scope,monitor);return replaced&&replaced.scope===scope&&replaced.value===value?replaced:scopedPolicy(rows,scope,value)});
// Why no email contact can be told, or null when email leaves this installation.
const mailGap=(env:Bindings)=>mailSimulated(env)?'email_simulated':mailConfigured(env)?null:'mail_not_configured';
function previewRecipients(policies:RoutePolicy[],contacts:any[],noMail:string|null,candidates:any[]=[],sample?:RouteSample,environment?:string){
 const effective=effectivePolicy(policies),ids=effective.destinationIds;
 const recipients=contacts.map(d=>{
  const team=candidates.filter(c=>c.destination_id===d.id&&effective.teamIds.includes(c.team_id)),direct=(effective.mode==='all'&&!d.explicitOnly)||ids.includes(d.id),selected=direct||team.length>0;
  const blocked=sample?filterReasons(effective.filters,environment,sample):[],recipientAllowed=direct||team.some(c=>c.live&&c.team_enabled&&c.credential_current);
  const until=sample?quietPreview(effective.quietHours,effective.contactSettings[d.id]?.quietHours,sample.at):null;
  const reason=!selected?(effective.fallback.destinationIds.includes(d.id)?'fallback_only':'not_selected'):!recipientAllowed?'team_recipient_ineligible':blocked.length?blocked[0]:!d.enabled?'disabled':!d.credentialsAvailable?'credentials_missing':d.kind==='email'&&noMail?noMail:'ready';
  return {...d,selected,eligible:reason==='ready',reason,...(sample?{quietUntil:until,outcome:reason!=='ready'?'excluded':until?'held_quiet':'ready'}:{}),teamIds:team.map(c=>c.team_id),contactSettings:effective.contactSettings[d.id]??defaultContactSettings};
 });
 for(const id of ids)if(!contacts.some(d=>d.id===id))recipients.push({id,name:'Missing or erased destination',kind:null,enabled:false,credentialsAvailable:false,selected:true,eligible:false,reason:'destination_missing'});
 // Fallback contacts keep their own ROUTING-002 schedule and are messaged only after an earlier contact fails.
 const fallback=effective.fallback.destinationIds.map((id,index)=>{
  const d=contacts.find(c=>c.id===id),blocked=sample?filterReasons(effective.filters,environment,sample):[],until=sample?quietPreview(effective.quietHours,effective.contactSettings[id]?.quietHours,sample.at):null;
  const reason=blocked.length?blocked[0]:!d?'destination_missing':!d.enabled?'disabled':!d.credentialsAvailable?'credentials_missing':d.kind==='email'&&noMail?noMail:'ready';
  return {id,name:d?.name??'Missing or erased destination',kind:d?.kind??null,order:index+1,eligible:reason==='ready',reason,...(sample?{quietUntil:until,outcome:reason!=='ready'?'excluded':until?'held_quiet':'fallback_only'}:{}),contactSettings:effective.contactSettings[id]??defaultContactSettings};
 });
 return {effective,recipients,fallback,quietHours:effective.quietHours,fallbackDeadlineSeconds:effective.fallback.deadlineSeconds,readyCount:recipients.filter(d=>d.eligible).length};
}
type Previewed=Pick<ReturnType<typeof previewRecipients>,'effective'|'recipients'|'fallback'>;
type Watched={id:string;definition:any};
/** Whom an outage reaches under a previewed route, taking every configured location to fail. A followed service sends a
 * dependency notice instead, which no contact's delay holds back. */
function outageReach({effective,recipients,fallback}:Previewed,definition:any,followed:boolean):Reach{
 const {filters}=effective,rules=(d:any)=>[effective.quietHours,d.contactSettings.quietHours].filter((rule):rule is ContactQuietHours=>!!rule),delay=(d:any)=>followed?0:d.contactSettings.delayMinutes;
 // A held contact does not start the fallback chain, but an email contact without a mail sender fails and does.
 const spare=fallback.find(d=>d.eligible),failing=spare?recipients.filter(d=>d.selected&&d.reason==='mail_not_configured'):[];
 return {contacts:[...recipients.filter(d=>d.eligible).map(d=>({delayMinutes:delay(d),quiet:rules(d)})),...failing.map(d=>({delayMinutes:Math.max(delay(d),spare!.contactSettings.delayMinutes),quiet:[...rules(d),...rules(spare)]}))],
  filtered:filterReasons(filters,definition?definition.environment:filters.environments?.[0],{kind:followed?'dependency':'trigger',regions:definition?definition.probes??[]:filters.regions??[],at:0}).length>0,fallback:fallback.length>0};
}
/** Reads, for any previewed route, the hours of the week in which an outage would tell nobody. Without a monitor the team
 * members it would add are not known, so a route with teams gets no answer. */
export async function unheardIn(env:Bindings){
 const [timeZone,rows]=await Promise.all([installationTimeZone(env),env.DB.prepare('SELECT monitor_id FROM followed_services').all<{monitor_id:string}>()]);
 const read=unheardReader(timeZone),followed=new Set(rows.results.map(r=>r.monitor_id));
 return (route:Previewed,monitor:Watched|null)=>monitor||!route.effective.teamIds.length?read(outageReach(route,monitor?.definition,!!monitor&&followed.has(monitor.id))):undefined;
}
/** For routes that already exist: the hours of the week in which an outage of each monitor would tell nobody. */
export async function unheardByMonitor(env:Bindings,monitors:{id:string;definition:string}[]){
 if(!monitors.length)return new Map<string,Unheard|null|undefined>();
 const [rows,contacts,candidates,unheard]=await Promise.all([env.DB.prepare('SELECT * FROM alert_routes ORDER BY scope_kind,scope_value').all<any>(),destinations(env,{readOnly:true}),teamCandidates(env,monitors.length===1?monitors[0].id:undefined),unheardIn(env)]);
 return new Map(monitors.map(({id,definition:saved})=>{const monitor={id,definition:JSON.parse(saved)};
  return [id,unheard(previewRecipients(monitorPolicies(rows.results,monitor),contacts,mailGap(env),candidates.filter(c=>c.monitor_id===id)),monitor)]}));
}
export async function readAlertRoute(env:Bindings,monitorId:string,{readOnly=false}={}){
 const ctx=await context(env,monitorId,{readOnly}),preview=previewRecipients(ctx.policies,ctx.destinations,mailGap(env),await teamCandidates(env,monitorId)),unheard=(await unheardIn(env))(preview,ctx.monitor);
 const onlySimulatedEmail=!preview.readyCount&&preview.recipients.some(d=>d.reason==='email_simulated');
 const changes=await env.DB.prepare(`SELECT * FROM alert_route_changes WHERE (scope_kind='monitor' AND scope_value=?) OR (scope_kind='service' AND scope_value=?) OR (scope_kind='group' AND scope_value=?) OR scope_kind='installation' ORDER BY changed_at DESC,rowid DESC LIMIT 30`).bind(monitorId,scopeValue('service',ctx.monitor!),scopeValue('group',ctx.monitor!)).all<any>();
 return {monitorId,policies:ctx.policies,...preview,...(onlySimulatedEmail?{onlySimulatedEmail}:{}),unheard,teams:(await env.DB.prepare('SELECT id,name,enabled FROM alert_teams ORDER BY name,id').all<any>()).results.map(t=>({id:t.id,name:t.name,enabled:!!t.enabled})),locations:(ctx.monitor!.definition.probes??[]).map((id:string)=>({id,label:ctx.monitor!.definition.assignments?.[id]?.networkLabel??id})),environment:ctx.monitor!.definition.environment??null,gaps,changes:changes.results.map(r=>({id:r.id,scope:r.scope_kind,value:r.scope_value,previous:JSON.parse(r.previous_policy),current:JSON.parse(r.current_policy),changedAt:r.changed_at,actorRef:r.actor_ref}))};
}
async function plan(env:Bindings,monitorId:string|null,raw:any,{readOnly=false}={}){
 const input=validate(raw);
 // Custody validation may clear a prior unavailable marker before we snapshot.
 await destinations(env,{readOnly});
 const before=await snapshot(env),ctx=await context(env,monitorId,{readOnly}),value=ctx.monitor?scopeValue(input.scope,ctx.monitor):'';
 if(!ctx.monitor&&input.scope!=='installation')throw Error('Only the installation default is set here');
 if(input.scope!=='installation'&&!value)throw Error(`Set this monitor's ${input.scope} before choosing that route scope`);
 const previous=ctx.policies.find(p=>p.scope===input.scope)!;
 if(previous.revision!==input.expectedRevision)throw Object.assign(Error('Route changed; refresh and preview again'),{status:409});
 if(input.destinationIds.some(id=>!ctx.destinations.some(d=>d.id===id)&&!previous.destinationIds.includes(id)))throw Error('A selected destination does not exist');
 if(input.fallback.destinationIds.some(id=>!ctx.destinations.some(d=>d.id===id)&&!previous.fallback.destinationIds.includes(id)))throw Error('A fallback destination does not exist');
 const teamIds=input.teamIds??(input.mode==='selected'?previous.teamIds:[]);
 const knownTeams=(await env.DB.prepare('SELECT id FROM alert_teams').all<{id:string}>()).results;
 if(teamIds.some(id=>!knownTeams.some(t=>t.id===id)))throw Error('A selected team does not exist');
 const current={...previous,teamIds,filters:input.filters??previous.filters,quietHours:input.quietHours===undefined?previous.quietHours:input.quietHours,mode:input.mode,destinationIds:input.destinationIds,contactSettings:input.contactSettings!,fallback:input.fallback,revision:previous.revision+1};
 const policies=ctx.policies.map(p=>p.scope===input.scope?current:p),preview=previewRecipients(policies,ctx.destinations,mailGap(env),monitorId===null?[]:await teamCandidates(env,monitorId));
 const monitors=await env.DB.prepare('SELECT id,revision,definition FROM monitors ORDER BY id').all<any>();
 const candidates=await teamCandidates(env);
 const routes:[Previewed,Watched][]=[];
 const affected=monitors.results.filter(m=>input.scope==='installation'||(input.scope==='monitor'?m.id===monitorId:JSON.parse(m.definition)[input.scope]===value)).map(m=>{
  const monitor={id:m.id,definition:JSON.parse(m.definition)};
  const p=previewRecipients(monitorPolicies(ctx.rows,monitor,current),ctx.destinations,mailGap(env),candidates.filter(c=>c.monitor_id===m.id));
  routes.push([p,monitor]);
  return {id:m.id,name:monitor.definition.name,revision:m.revision,effective:p.effective,readyCount:p.readyCount,selectedIds:p.recipients.filter(d=>d.selected).map(d=>d.id),blocked:p.recipients.filter(d=>d.selected&&!d.eligible).map(d=>({id:d.id,reason:d.reason}))};
 });
 if(await snapshot(env)!==before)throw Object.assign(Error('Routing inputs changed; preview again'),{status:409});
 const result={input,value,previous,current,policies,...preview,affected,gaps};
 // The digest binds what was reviewed: this policy and who each affected monitor tells. Another scope's policy counts only where it decides that.
 const {policies:_scopes,...reviewed}=result;
 return {...result,digest:await digest(JSON.stringify({...reviewed,monitorRevision:ctx.monitor?.revision??null})),monitor:ctx.monitor,snapshot:before,routes};
}
/** What a person or an agent reviews: the plan, with the hours in which nobody would be told. They inform and refuse nothing,
 * and stand beside the digest: they move with the clock, which must not make a reviewed preview stale. */
async function reviewed(env:Bindings,{monitor,snapshot,routes,...result}:Awaited<ReturnType<typeof plan>>){
 const unheard=await unheardIn(env);
 return {...result,unheard:unheard(result,monitor),affected:result.affected.map((m,index)=>({...m,unheard:unheard(...routes[index])}))};
}
export async function previewAlertRoute(env:Bindings,monitorId:string,input:any,options:{readOnly?:boolean}={}){return reviewed(env,await plan(env,monitorId,input,options))}
// A batch assigns monitors' own routes, so its plans always name their monitor.
const monitorPlan=async(env:Bindings,monitorId:string,input:any)=>{const prepared=await plan(env,monitorId,input,{readOnly:true});return {...prepared,monitor:prepared.monitor!}};
export async function prepareAlertRouteAssignment(env:Bindings,monitorId:string,input:any){return monitorPlan(env,monitorId,input)}
// Batch callers run every guard before any write, then commit all assignments together.
export function alertRouteAssignmentStatements(env:Bindings,prepared:Awaited<ReturnType<typeof plan>>,actor:AuditActor,remove=false,namedRouteId:string|null=null,creatorBinding?:string){
 const {previous,value,monitor,input}=prepared,current={...prepared.current,namedRouteId},now=Date.now(),changeId=crypto.randomUUID();
 if(remove&&input.scope!=='monitor')throw Error('Only an absent monitor override can be restored by removal');
 const guard=previous.revision?'EXISTS(SELECT 1 FROM alert_routes WHERE scope_kind=? AND scope_value=? AND revision=?)':'NOT EXISTS(SELECT 1 FROM alert_routes WHERE scope_kind=? AND scope_value=?)';
 const guards=[mutationGuard(env,`(${snapshotSql})=?`,[prepared.snapshot]),mutationGuard(env,guard,[input.scope,value,...(previous.revision?[previous.revision]:[])]),...(monitor?[mutationGuard(env,'EXISTS(SELECT 1 FROM monitors WHERE id=? AND revision=?)',[monitor.id,monitor.revision])]:[])];
 const writes=[
  remove?env.DB.prepare("DELETE FROM alert_routes WHERE scope_kind='monitor' AND scope_value=?").bind(value):env.DB.prepare(`INSERT INTO alert_routes(scope_kind,scope_value,mode,destination_ids,contact_settings,fallback,team_ids,filters,quiet_hours,revision,updated_at,named_route_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope_kind,scope_value) DO UPDATE SET mode=excluded.mode,destination_ids=excluded.destination_ids,contact_settings=excluded.contact_settings,fallback=excluded.fallback,team_ids=excluded.team_ids,filters=excluded.filters,quiet_hours=excluded.quiet_hours,revision=excluded.revision,updated_at=excluded.updated_at,named_route_id=excluded.named_route_id`).bind(input.scope,value,input.mode,JSON.stringify(current.destinationIds),JSON.stringify(current.contactSettings),JSON.stringify(current.fallback),JSON.stringify(current.teamIds),JSON.stringify(current.filters),current.quietHours?JSON.stringify(current.quietHours):null,current.revision,now,namedRouteId),
  env.DB.prepare('INSERT INTO alert_route_changes VALUES(?,?,?,?,?,?,?)').bind(changeId,input.scope,value,JSON.stringify(previous),JSON.stringify({...current,updatedAt:now}),now,actor.ref),
  ...(monitor&&creatorBinding?[disposableActivity(env,monitor.id,'route',changeId,creatorBinding)]:[]),
  auditStatement(env,actor,'alert_route_change','alert_route',changeId,'1',[],now),
 ];return {guards,writes,changeId,revision:current.revision};
}
async function applyPlan(env:Bindings,monitorId:string|null,raw:any,actor:AuditActor,creatorBinding?:string){
 const {digest:approved,...input}=raw,prepared=await plan(env,monitorId,input);
 if(typeof approved!=='string'||approved!==prepared.digest)throw Object.assign(Error('Preview changed; review recipients again'),{status:409});
 const statements=alertRouteAssignmentStatements(env,prepared,actor,false,null,creatorBinding);
 try{await env.DB.batch([...statements.guards,...statements.writes])}catch(error){if(String(error).includes('uptime_audit.id'))throw Object.assign(Error('Route or monitor changed; preview again'),{status:409});throw error}
 return {saved:true,changeId:statements.changeId,revision:statements.revision};
}
export async function applyAlertRoute(env:Bindings,monitorId:string,raw:any,actor:AuditActor,creatorBinding?:string){return {...await applyPlan(env,monitorId,raw,actor,creatorBinding),...await readAlertRoute(env,monitorId)}}

// The installation default, which every monitor without a route of its own uses (Settings › Alerts, GET /api/alert-route
// and POST /api/alert-route/preview and /apply): the same validation, revision guard, digest and audit as a monitor's
// route at installation scope, without a monitor. A body naming another scope is refused.
const installationScope=(raw:any)=>{if(raw?.scope!==undefined&&raw.scope!=='installation')throw Error('Only the installation default is set here');return {...raw,scope:'installation'}};
export async function readInstallationRoute(env:Bindings){
 const ctx=await context(env,null),policy=ctx.policies[0],monitors=await env.DB.prepare('SELECT id,definition FROM monitors ORDER BY rowid').all<any>();
 // Monitors whose route is set at monitor, service or group scope choose their own recipients.
 const overrides=monitors.results.map(m=>({id:m.id,definition:JSON.parse(m.definition)})).flatMap(monitor=>{const scope=effectivePolicy(monitorPolicies(ctx.rows,monitor)).scope;return scope==='installation'?[]:[{monitorId:monitor.id,name:monitor.definition.name,scope}]});
 const preview=previewRecipients(ctx.policies,ctx.destinations,mailGap(env));
 return {mode:policy.mode,destinationIds:policy.destinationIds,contactSettings:policy.contactSettings,fallback:policy.fallback,teamIds:policy.teamIds,revision:policy.revision,updatedAt:policy.updatedAt,destinations:preview.recipients,unheard:(await unheardIn(env))(preview,null),overrides};
}
export async function previewInstallationRoute(env:Bindings,raw:any){return reviewed(env,await plan(env,null,installationScope(raw)))}
export async function applyInstallationRoute(env:Bindings,raw:any,actor:AuditActor){return {...await applyPlan(env,null,installationScope(raw),actor),...await readInstallationRoute(env)}}

async function teamCandidates(env:Bindings,monitorId?:string){
 return (await env.DB.prepare(`SELECT m.id monitor_id,tm.team_id,tm.operator_id,rc.destination_id,team.enabled team_enabled,(${liveRecipientSql()}) live,(rc.credential_id=d.credential_id) credential_current FROM alert_team_members tm JOIN alert_teams team ON team.id=tm.team_id LEFT JOIN alert_recipient_consents rc ON rc.operator_id=tm.operator_id LEFT JOIN notification_destinations d ON d.id=rc.destination_id JOIN monitors m ${monitorId?'ON m.id=?':''}`).bind(...(monitorId?[monitorId]:[])).all<any>()).results
}
/** A non-sending sample uses the saved route and exactly the admission filter
 * semantics. Real confirmation / transport outcomes remain delivery history. */
export async function sampleAlertRoute(env:Bindings,monitorId:string,raw:any,options:{readOnly?:boolean}={}){
 const sample=normalizeRouteSample(raw),ctx=await context(env,monitorId,options)
 return routeSample(env,ctx.monitor!,ctx.policies,ctx.destinations,await teamCandidates(env,monitorId),sample)
}
/** The same sample for any monitor at any instant, after a single read of every saved route. Repairs nothing. */
export async function alertRouteSampler(env:Bindings){
 const [saved,rows,contacts,candidates]=await Promise.all([env.DB.prepare('SELECT id,definition FROM monitors').all<{id:string;definition:string}>(),
  env.DB.prepare('SELECT * FROM alert_routes ORDER BY scope_kind,scope_value').all<any>(),destinations(env,{readOnly:true}),teamCandidates(env)])
 const definitions=new Map(saved.results.map(row=>[row.id,row.definition]))
 return (monitorId:string)=>{
  const monitor={id:monitorId,definition:JSON.parse(definitions.get(monitorId)!)},policies=monitorPolicies(rows.results,monitor),members=candidates.filter(c=>c.monitor_id===monitorId)
  return (sample:RouteSample)=>routeSample(env,monitor,policies,contacts,members,sample)
 }
}
function routeSample(env:Bindings,{definition}:{definition:any},policies:RoutePolicy[],contacts:any[],candidates:any[],sample:RouteSample){
 const override=sample.kind==='slow'&&Array.isArray(definition.slow?.destinationIds)?{...effectivePolicy(policies),destinationIds:definition.slow.destinationIds,teamIds:[],contactSettings:definition.slow.contactSettings??{},mode:'selected' as const,fallback:{destinationIds:[],deadlineSeconds:120}}:null
 const result=previewRecipients(override?[override]:policies,contacts,mailGap(env),candidates,sample,definition.environment)
 return {...result,sample,excludedMembers:candidates.filter(c=>result.effective.teamIds.includes(c.team_id)&&(!c.destination_id||!c.live||!c.team_enabled||!c.credential_current)).map(c=>({teamId:c.team_id,operatorId:c.operator_id,reason:!c.destination_id?'no_consent':!c.team_enabled?'team_disabled':'consent_inactive_or_out_of_scope'})),gaps}
}

// Named routes keep an immutable copy of an already reviewed explicit route.
// They contain recipient IDs and policy only, never endpoints, consent or sending authority.
const namedPolicy=(policy:RoutePolicy)=>({mode:policy.mode,destinationIds:policy.destinationIds,contactSettings:policy.contactSettings,fallback:policy.fallback,teamIds:policy.teamIds,filters:policy.filters,quietHours:policy.quietHours});
export async function namedAlertRoutes(env:Bindings){return (await env.DB.prepare('SELECT id,name,policy,created_at FROM alert_named_routes ORDER BY name,id').all<any>()).results.map(row=>({id:row.id,name:row.name,policy:JSON.parse(row.policy),createdAt:row.created_at}))}
export async function namedAlertRoute(env:Bindings,id:string){
 const row=await env.DB.prepare('SELECT id,name,policy,created_at FROM alert_named_routes WHERE id=?').bind(id).first<any>();
 if(!row)throw Object.assign(Error('Named alert route not found'),{status:404});
 return {id:row.id,name:row.name,policy:JSON.parse(row.policy),createdAt:row.created_at};
}
export async function saveNamedAlertRoute(env:Bindings,raw:any,actor:AuditActor){
 if(actor.kind!=='operator')throw Object.assign(Error('Owner required'),{status:403});
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['name','monitorId'].includes(k))||typeof raw.monitorId!=='string'||!raw.monitorId||raw.monitorId.length>512||typeof raw.name!=='string'||!raw.name.trim()||raw.name!==raw.name.trim()||raw.name.length>100||/[\x00-\x1f\x7f]/.test(raw.name))throw Error('Name an existing monitor route with a distinct name of at most 100 characters');
 const current=await readAlertRoute(env,raw.monitorId,{readOnly:true}),source=current.policies.find(p=>p.scope==='monitor')!;
 if(source.mode!=='selected'||source.revision===0)throw Error('Save an explicit reviewed monitor route before naming it');
 const prepared=await plan(env,raw.monitorId,{scope:'monitor',expectedRevision:source.revision,...namedPolicy(source)},{readOnly:true}),id=crypto.randomUUID(),now=Date.now();
 if(await env.DB.prepare('SELECT 1 FROM alert_named_routes WHERE name=? COLLATE NOCASE').bind(raw.name).first())throw Object.assign(Error('That alert route name already exists'),{status:409});
 await env.DB.batch([
  mutationGuard(env,`(${snapshotSql})=?`,[prepared.snapshot]),
  mutationGuard(env,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active')",[actor.ref]),
  env.DB.prepare('INSERT INTO alert_named_routes(id,name,policy,created_at) VALUES(?,?,?,?)').bind(id,raw.name,JSON.stringify(namedPolicy(source)),now),
  auditStatement(env,actor,'alert_route_name','alert_route',id,'1',[],now),
 ]);
 return namedAlertRoute(env,id);
}
export async function prepareNamedAlertRouteAssignment(env:Bindings,monitorId:string,route:Awaited<ReturnType<typeof namedAlertRoute>>){
 const current=await readAlertRoute(env,monitorId,{readOnly:true}),previous=current.policies.find(p=>p.scope==='monitor')!;
 const prepared=await monitorPlan(env,monitorId,{scope:'monitor',expectedRevision:previous.revision,...route.policy});prepared.current.namedRouteId=route.id;return prepared;
}

/** A route-aware sending drill: the saved route's own recipient selection for one alert class and set of configured
 * locations, then a labelled, acknowledgement-link drill to each contact that would be told right now. Excluded contacts
 * and contacts inside route or contact quiet hours are named and never messaged. Fallback contacts are not drilled. */
export async function drillAlertRoute(env:Bindings,monitorId:string,raw:any,operatorId:string){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['kind','regions'].includes(k)))throw Error('A route drill names its alert kind and locations');
 const {sample,...result}=await sampleAlertRoute(env,monitorId,{kind:raw.kind,regions:raw.regions??[],at:Date.now()});
 const outcomes=[];
 for(const d of result.recipients.filter(r=>r.selected)){
  if(d.outcome!=='ready'){outcomes.push({id:d.id,name:d.name,outcome:d.outcome,reason:d.reason,quietUntil:d.quietUntil??null,teamIds:d.teamIds??[]});continue}
  try{
   // Route selection cannot authorize a direct test of a contact switched off since the preview.
   const started=await startDrill(env,d.id,operatorId,undefined,()=>[mutationGuard(env,'EXISTS(SELECT 1 FROM notification_destinations WHERE id=? AND enabled=1)',[d.id])])
   outcomes.push({id:d.id,name:d.name,outcome:'drilled',reason:'ready',deliveryId:started.deliveryId,teamIds:d.teamIds??[]})
  }
  catch(error){outcomes.push({id:d.id,name:d.name,outcome:'not_drilled',reason:String((error as Error).message),teamIds:d.teamIds??[]})}
 }
 return {sample,readyCount:result.readyCount,outcomes,fallback:result.fallback,excludedMembers:result.excludedMembers}
}
