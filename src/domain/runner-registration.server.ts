import {HOSTED_RUNNER_ID,hostedHttp,hostedInstallation,hostedRegions,ownOrigin,SELF_CHECK_REFUSAL,workerEligible} from './hosted-runner.ts'
import {type Bindings} from './control.server.ts'
import {same,sign,sha} from './runner-crypto.ts'
import {externalCheck,followsSettings,sameSite,EXTERNAL_CHECK_ABSENT,type ExternalCheck} from './external-check.server.ts'
// @ts-expect-error Base authenticated encryption; separate product purpose.
import {keyedHash,seal,unseal} from '../base/modules/operator-auth/identity/oidc/crypto.mjs'
// @ts-ignore Edition URL validation is JavaScript.
import {publicTarget} from './public-target.mjs'
// @ts-ignore Shared bounded runner capability vocabulary.
import {validRunnerCapabilities,runnerCapabilities} from './runner-capabilities.mjs'
import {distinctName,generatedName,placeName} from './location-name.ts'
// @ts-ignore Shared managed-region vocabulary and binding status (PROBE-001).
import {regionLabel} from './region.mjs'
// @ts-ignore
import {regionStatus} from './region-binding.mjs'
import {housekeepingStatus} from './housekeeping-status.ts'
import {observeContact} from './runner-binding.server.ts'
import {regionalAssignments,type Capacity} from './runner-region-selection.ts'
import {CHECKER_FRESH_MS} from './checker-status.ts'
import {setupReason,unplaced,unstartedRunner} from './check-setup.server.ts'
import {hostedRegionView,regionProbeQuery,type HostedRegion} from './region-probe-status.ts'
export type Runner={runner_id:string;registered_at:number;network_label:string;key_ciphertext:string|null;legacy_key:number;revoked_at:number|null;last_contact_at:number|null;capabilities?:string;named_by?:string;join_hash?:string|null;contact_addr?:string|null;contact_place?:string|null;signed_contact_at?:number|null;bound_region?:string|null;bound_network?:string|null;bound_egress?:string|null;bound_by?:string|null;bound_at?:number|null;bound_until?:number|null;bound_mac?:string|null;region_state?:string|null}
const runnerOrder=`CASE runner_id WHEN '${HOSTED_RUNNER_ID}' THEN 0 ELSE 1 END,registered_at,runner_id`
const label=(value:unknown)=>{if(typeof value!=='string'||!value.trim()||value.length>80||/[\x00-\x1f\x7f]/.test(value))throw Error('Location name required (80 characters max)');return value.trim()}
async function custody(env:Bindings){if(!env.SESSION_SECRET||env.SESSION_SECRET.length<32)throw Error('Runner key custody unavailable');return keyedHash(env.SESSION_SECRET,'uptime-runner-keys','aes-gcm-v1')}
export async function runnerIdentity(env:Bindings){return env.DB.prepare('SELECT * FROM runners WHERE legacy_key=1').first<Runner>()}
// The built-in runner starts with a generated name; its place renames it when it first reaches Uptime (nameFromPlace).
export function firstRunnerStatements(env:Bindings){
 const id=`self-${crypto.randomUUID()}`;
 return [
  ...(hostedInstallation(env)?[env.DB.prepare("INSERT OR IGNORE INTO runners(runner_id,registered_at,network_label,legacy_key) VALUES(?,?,'Cloudflare Worker',0)").bind(HOSTED_RUNNER_ID,Date.now())]:[]),
  env.DB.prepare("INSERT INTO runners(runner_id,registered_at,network_label,legacy_key,named_by) SELECT ?,?,?,1,'default' WHERE NOT EXISTS(SELECT 1 FROM runners WHERE legacy_key=1)").bind(id,Date.now(),generatedName(id)),
 ]
}
export async function ensureFirstRunner(env:Bindings){
 const rows=await env.DB.batch([...firstRunnerStatements(env),env.DB.prepare('SELECT * FROM runners WHERE legacy_key=1')]);
 return rows.at(-1)!.results[0] as Runner
}
export async function runnerKey(env:Bindings,row:Runner){
 if(row.runner_id===HOSTED_RUNNER_ID||row.revoked_at!==null)return null;
 if(row.legacy_key)return env.UPTIME_RUNNER_KEY?.length>=24?env.UPTIME_RUNNER_KEY:null;
 try{const value=await unseal(await custody(env),JSON.stringify(['uptime-runner-key-v1',row.runner_id,row.registered_at]),row.key_ciphertext);return typeof value.key==='string'?value.key:null}catch{return null}
}
export async function authenticateRunner(env:Bindings,id:string|undefined,key:string){
 const row=id?await env.DB.prepare('SELECT * FROM runners WHERE runner_id=?').bind(id).first<Runner>():await runnerIdentity(env);
 if(!row){if(!id&&env.UPTIME_RUNNER_KEY?.length>=24&&await same(key,env.UPTIME_RUNNER_KEY))return {runner_id:'',registered_at:0,network_label:'',key_ciphertext:null,legacy_key:1,revoked_at:null,last_contact_at:null};return null}
 const expected=await runnerKey(env,row);return expected&&await same(key,expected)?row:null
}
// A location's default name comes from where its runner connects from (`place` is the request's request.cf), the first
// time that place is known. A name the owner typed, or one a place already gave, stays.
export async function nameFromPlace(env:Bindings,row:Runner,place:unknown){
 if(row.named_by!=='default'||!row.runner_id)return row;
 const found=placeName(place);if(!found)return row;
 const others=(await env.DB.prepare('SELECT network_label FROM runners WHERE runner_id<>?').bind(row.runner_id).all<{network_label:string}>()).results.map(r=>r.network_label);
 const name=distinctName(found,others);
 const updated=await env.DB.prepare("UPDATE runners SET network_label=?,named_by='place' WHERE runner_id=? AND named_by='default'").bind(name,row.runner_id).run();
 return updated.meta.changes?{...row,network_label:name,named_by:'place'}:row;
}
export async function enrollRunner(env:Bindings,text:string,timestamp:string,signature:string,row:Runner,request:Request){
 const key=await runnerKey(env,row);
 if(!key||text.length>512||!/^\d{13}$/.test(timestamp)||Math.abs(Date.now()-Number(timestamp))>60000||!await same(signature,await sign(key,`${timestamp}.runner-enrolment.${text}`)))return null;
 let input;try{input=JSON.parse(text)}catch{return null}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['version','networkLabel','capabilities'].includes(k))||input.version!==1)return null;
 if(input.capabilities!==undefined&&!validRunnerCapabilities(input.capabilities))return null;
 // A runner never names itself: a label it sends (UPTIME_NETWORK_LABEL, from older commands) is checked and ignored, so a
 // location the owner renamed keeps working with the command it was started with.
 if(input.networkLabel!==undefined)try{label(input.networkLabel)}catch{return null}
 if(!row.runner_id)row=await ensureFirstRunner(env);
 row=await nameFromPlace(env,row,(request as any).cf);
 // Enrolment is a signed request, so it is signed contact too.
 await observeContact(env,row,request);
 // A runner reports what it can run each time it enrols; a flow assigned to one without a browser stays Unknown (see docs/runner.md).
 if(input.capabilities!==undefined)await env.DB.prepare('UPDATE runners SET capabilities=? WHERE runner_id=?').bind(JSON.stringify(input.capabilities),row.runner_id).run();
 return {runnerId:row.runner_id,registeredAt:row.registered_at,networkLabel:row.network_label,scope:'self-runner'}
}
// A new location. Without a name it gets a generated one until its runner joins and its place names it. The console's Add
// location command carries the one-time join key and this installation's address (origin); `key` serves runners started with
// UPTIME_RUNNER_ID and UPTIME_RUNNER_KEY (docs/runner.md) and stops working when a runner joins with the join key.
const joinHash=(joinKey:string)=>sha(`uptime-location-join.${joinKey}`)
const newJoinKey=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
export async function createRunner(env:Bindings,input:any){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='networkLabel'))throw Error('Invalid runner settings');
 await ensureFirstRunner(env);
 const runnerId=`self-${crypto.randomUUID()}`,registeredAt=Date.now(),key=crypto.randomUUID()+crypto.randomUUID(),named=input.networkLabel!==undefined;
 const joinKey=newJoinKey();
 const networkLabel=named?label(input.networkLabel):distinctName(generatedName(runnerId),(await env.DB.prepare('SELECT network_label FROM runners').all<{network_label:string}>()).results.map(r=>r.network_label));
 const ciphertext=await seal(await custody(env),JSON.stringify(['uptime-runner-key-v1',runnerId,registeredAt]),{key});
 await env.DB.prepare('INSERT INTO runners(runner_id,registered_at,network_label,key_ciphertext,named_by,join_hash) VALUES(?,?,?,?,?,?)').bind(runnerId,registeredAt,networkLabel,ciphertext,named?'owner':'default',await joinHash(joinKey)).run();
 return {runnerId,networkLabel,key,joinKey,origin:env.UPTIME_ORIGIN}
}
// A location that has not joined yet shows its command again with a new one-time join key (the page that first showed it is
// gone after a reload). The old key stops working; a location that already joined, or was removed, has no command to show.
export async function renewJoinCommand(env:Bindings,id:string){
 const joinKey=newJoinKey()
 const renewed=await env.DB.prepare('UPDATE runners SET join_hash=? WHERE runner_id=? AND revoked_at IS NULL AND last_contact_at IS NULL AND join_hash IS NOT NULL AND legacy_key=0').bind(await joinHash(joinKey),id).run()
 if(!renewed.meta.changes)throw Error('This location has already joined, or was removed')
 const row=await env.DB.prepare('SELECT runner_id,network_label FROM runners WHERE runner_id=?').bind(id).first<{runner_id:string;network_label:string}>()
 return {runnerId:id,networkLabel:row!.network_label,joinKey,origin:env.UPTIME_ORIGIN}
}
// A runner joining with its command's join key, once: it receives this location's runner key, minted now, so the key that signs
// its requests is known only to it, and the join key is spent. null when the key is unknown, spent, or its location removed.
export async function joinRunner(env:Bindings,input:any){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join()!=='joinKey'||typeof input.joinKey!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(input.joinKey))throw Error('Invalid join key')
 const hash=await joinHash(input.joinKey),row=await env.DB.prepare('SELECT * FROM runners WHERE join_hash=? AND revoked_at IS NULL').bind(hash).first<Runner>()
 if(!row)return null
 const key=crypto.randomUUID()+crypto.randomUUID(),ciphertext=await seal(await custody(env),JSON.stringify(['uptime-runner-key-v1',row.runner_id,row.registered_at]),{key})
 const spent=await env.DB.prepare('UPDATE runners SET key_ciphertext=?,join_hash=NULL WHERE runner_id=? AND join_hash=? AND revoked_at IS NULL').bind(ciphertext,row.runner_id,hash).run()
 return spent.meta.changes?{runnerId:row.runner_id,key}:null
}
// The owner's name for a location. Monitors saved from now on carry it; saved revisions keep the name they were saved with.
export async function renameRunner(env:Bindings,id:string,input:any){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join()!=='networkLabel')throw Error('Invalid location name');
 const networkLabel=label(input.networkLabel);
 const result=await env.DB.prepare("UPDATE runners SET network_label=?,named_by='owner' WHERE runner_id=? AND revoked_at IS NULL").bind(networkLabel,id).run();
 if(!result.meta.changes)throw Error('Active location not found');
 return {runnerId:id,networkLabel}
}
export async function revokeRunner(env:Bindings,id:string){if(id===HOSTED_RUNNER_ID)throw Error('The hosted Worker has no runner key to revoke');const result=await env.DB.prepare('UPDATE runners SET revoked_at=?,key_ciphertext=NULL,join_hash=NULL WHERE runner_id=? AND revoked_at IS NULL').bind(Date.now(),id).run();if(!result.meta.changes)throw Error('Active runner not found');return {revoked:true}}
// Raw columns beside the camelCase ones feed regionStatus; describeRunners drops them from what a client sees.
export const runnerListQuery=`SELECT runner_id AS runnerId,network_label AS networkLabel,registered_at AS registeredAt,revoked_at AS revokedAt,last_contact_at AS lastContactAt,capabilities,legacy_key AS builtIn,contact_place AS contactPlace,signed_contact_at,bound_region,bound_network,bound_egress,bound_by,bound_at,bound_until,region_state,revoked_at,CASE runner_id WHEN '${HOSTED_RUNNER_ID}' THEN ${housekeepingStatus} END AS housekeeping FROM runners ORDER BY ${runnerOrder}`
// `region` is the region verified now (null when none); `binding` is what the operator attested, with the verdict and its reason.
// `housekeeping` is on the Worker's row only while its scheduled clean-up fails: since when, and which parts.
// `hosted` is a hosted installation's own regions (src/domain/region-probe-status.ts), carried on the Worker's row as `hostedRegions`.
export const describeRunners=(rows:any[],now=Date.now(),staleMs=CHECKER_FRESH_MS,hosted:Record<string,HostedRegion>|null=null)=>rows.map(({signed_contact_at,bound_region,bound_network,bound_egress,bound_by,bound_at,bound_until,region_state,revoked_at,contactPlace,housekeeping,...r})=>{
 const status=regionStatus({signed_contact_at,bound_region,bound_until,region_state,revoked_at:r.revokedAt},now,staleMs)
 return {...r,builtIn:r.builtIn===1,hosted:r.runnerId===HOSTED_RUNNER_ID,capabilities:runnerCapabilities(r.capabilities),contactPlace:contactPlace?JSON.parse(contactPlace):null,
  region:status.region,regionLabel:regionLabel(status.region),
  regionStatus:{state:status.state,live:status.live,reason:status.reason},
  binding:bound_region?{region:bound_region,regionLabel:regionLabel(bound_region),network:bound_network,egress:JSON.parse(bound_egress),boundBy:bound_by,boundAt:bound_at,until:bound_until}:null,
  ...(housekeeping?{housekeeping:JSON.parse(housekeeping)}:{}),
  ...(hosted&&r.runnerId===HOSTED_RUNNER_ID?{hostedRegions:Object.values(hosted)}:{})}
})
export async function listRunners(env:Bindings){
 const [rows,probes]=await Promise.all([env.DB.prepare(runnerListQuery).all(),hostedRegions(env)?env.DB.prepare(regionProbeQuery).all<any>():null])
 return describeRunners(rows.results,Date.now(),staleMs(env),probes&&hostedRegionView(probes.results))
}
export const staleMs=(env:Bindings)=>Number(env.UPTIME_RUNNER_STALE_MS??CHECKER_FRESH_MS)
export async function assignDefinition(env:Bindings,definition:any,input:any,previous?:any){
 const first=await ensureFirstRunner(env),rows=(await env.DB.prepare(`SELECT * FROM runners ORDER BY ${runnerOrder}`).all<Runner>()).results;
 return assignRunners(rows,first.runner_id,definition,input,await externalCheck(env),env.RER_DEMO!=='1',env.UPTIME_ORIGIN,{now:Date.now(),staleMs:staleMs(env),hosted:hostedRegions(env)},previous);
}
// The definition that switching a paused monitor on would save, with its external check, or the refusal. Writes nothing.
export async function switchedOnDefinitions(env:Bindings){
 const [{results:rows},external]=await Promise.all([env.DB.prepare(`SELECT * FROM runners ORDER BY ${runnerOrder}`).all<Runner>(),externalCheck(env)])
 return (definition:any)=>assignRunners(rows,rows[0]?.runner_id??'',{...definition,enabled:true},{assignments:definition.assignments},external,env.RER_DEMO!=='1',env.UPTIME_ORIGIN,{now:Date.now(),staleMs:staleMs(env),hosted:hostedRegions(env)},definition)
}
// The pure assignment step, shared by saving and by a definition-file preview that must not write. `external` is the
// installation's External check setting: an enabled public monitor or local HTTP practice monitor on one network with no
// external check of its own follows it (externalCheck "settings"); a URL given for the monitor, or for one of its checks, is
// its own (externalCheck "own"). A stored follower's copies are not its own URL. Ephemeral demo mode never adds a public
// request to its closed synthetic fixture.
// A check on the monitored site fails whenever the monitor does, so the monitor could never be confirmed as Failing.
function sameSiteRefusal(url:string,own:boolean){
 return Error(`The external check URL ${url} is the same site as this monitor, so an outage there could never be confirmed. ${own?'Choose an external check URL on a different site for this monitor.':'Choose a different external check URL in Settings, or set one for this monitor.'}`)
}
export function assignRunners(rows:Runner[],firstRunnerId:string,definition:any,input:any,external:ExternalCheck|null=null,syntheticCanary=true,appOrigin?:string,capacity:Capacity={now:Date.now(),staleMs:CHECKER_FRESH_MS},previous?:any){
 const assignments:Record<string,any>={},following=followsSettings(definition,external?.legacyUrl??null);
 let available=rows.filter(r=>r.revoked_at===null&&(r.runner_id!==HOSTED_RUNNER_ID||hostedHttp(definition)));
 // A heartbeat stays with a private runner that has reported in. With none, the hosted Worker judges it, never a runner
 // that has never reported (the sample one a hosted install starts with).
 const reporting=available.filter(r=>r.runner_id!==HOSTED_RUNNER_ID&&r.last_contact_at!==null);
 if(definition.type==='heartbeat'&&reporting.length)available=reporting;
 const hosted=hostedHttp(definition)?available.find(r=>r.runner_id===HOSTED_RUNNER_ID):undefined;
 if(input.assignments!==undefined&&(!input.assignments||Array.isArray(input.assignments)||!definition.regions&&Object.keys(input.assignments).some(k=>!definition.probes.includes(k))))throw Error('Invalid probe assignments');
 const regional=definition.regions?regionalAssignments(rows,definition,input.assignments,capacity):null
 // A check the Worker cannot run needs a location of the owner's. Until one is chosen or has joined, a paused check has none and
 // cannot be switched on: the private location that no runner has used yet is never picked for it (check-setup.server.ts). The
 // owner may still choose that one; a paused check that only kept it from an earlier import is placed anew when it is switched on.
 let chosen=input.assignments;
 const unstarted=hostedHttp(definition)||definition.regions||definition.type==='flow'?undefined:unstartedRunner(rows);
 if(unstarted){
  available=reporting;
  const kept=definition.enabled&&previous&&!previous.enabled&&unplaced(previous,unstarted)&&unplaced({assignments:chosen??{}},unstarted);
  if(kept||!Object.values<any>(chosen??{}).some(a=>typeof a==='string'||a?.runnerId)){
   if(!available.length){
    if(definition.enabled)throw Error(setupReason({...definition,enabled:false}));
    const {externalCheck:_,...rest}=definition;return {...rest,assignments:{}};
   }
   chosen=Object.fromEntries(Object.entries<any>(chosen??{}).flatMap(([probe,a])=>a?.canaryUrl?[[probe,{canaryUrl:a.canaryUrl}]]:[]));
  }
 }
 for(const [i,probe] of definition.probes.entries()){
  const given=chosen?.[probe]??(definition.type==='flow'&&previous?.type==='flow'?previous.assignments?.[probe]:undefined),requested=regional?{...(typeof given==='object'?given:{}),...regional[probe]}:given,runnerId=typeof requested==='string'?requested:requested?.runnerId??hosted?.runner_id??available[i%available.length]?.runner_id??firstRunnerId;
  if(runnerId===HOSTED_RUNNER_ID&&definition.type==='ping')throw Error('Cloudflare Workers cannot send ICMP echo requests. Choose a private runner for ping checks');
  const row=rows.find(r=>r.runner_id===runnerId);if(runnerId===HOSTED_RUNNER_ID&&!workerEligible(definition))throw Error('Worker checks require supported public checks, default certificate trust, no runner-local credentials, and an interval of at least one minute. Choose a private runner for other checks');
  // An archive keeps its original assignment but carries no runner authority.
  // Keep that label on paused edits only. Never select a substitute on resume.
  const retained=definition.type==='flow'&&!definition.enabled&&previous?.type==='flow'?previous.assignments?.[probe]:undefined;
  if(row?definition.enabled&&row.revoked_at!==null:retained?.runnerId!==runnerId)throw Error('Probe requires an active assigned runner');
  if(definition.enabled&&definition.network==='private'&&runnerCapabilities(row?.capabilities).privateNetwork!==true)throw Error('Private checks require an enrolled runner with private-network grants. Update and restart that runner, then save again');
  if(definition.enabled&&runnerId===HOSTED_RUNNER_ID&&ownOrigin(definition.url,appOrigin))throw Error(SELF_CHECK_REFUSAL);
  const canaryUrl=(following?undefined:requested?.canaryUrl)??input.canaryUrl;
  const href=canaryUrl?publicTarget(canaryUrl).href:null;
  if(href&&definition.enabled&&definition.url&&sameSite(href,definition.url))throw sameSiteRefusal(href,true);
  // A regional probe is named for its region, which is fixed, so renaming or duplicating a location's name never merges two regional views.
  assignments[probe]={runnerId,networkLabel:regional?regionLabel(regional[probe].region):row?.network_label??retained.networkLabel,...(regional?{region:regional[probe].region}:{}),...(href?{canaryUrl:href}:{})};
 }
 const labels=new Set(Object.values(assignments).map((a:any)=>a.networkLabel));
 // A heartbeat reads its own receipts: no network vantage can fail it, so it takes no external check.
 const needsCanary=definition.type!=='heartbeat'&&['public','private'].includes(definition.network)||(syntheticCanary&&definition.network==='synthetic'&&['http','keyword'].includes(definition.type));
 const own=Object.values(assignments).some((a:any)=>a.canaryUrl);
 if(definition.enabled&&needsCanary&&labels.size<2&&!own){
  if(!external?.url)throw Error(`Production monitor requires two network vantages or an external check URL. ${EXTERNAL_CHECK_ABSENT}`);
  const href=publicTarget(external.url).href;
  if(definition.url&&sameSite(href,definition.url))throw sameSiteRefusal(href,false);
  for(const assignment of Object.values(assignments) as any[])assignment.canaryUrl=href;
 }
 for(const assignment of Object.values(assignments) as any[])if(definition.enabled&&assignment.runnerId===HOSTED_RUNNER_ID&&assignment.canaryUrl&&ownOrigin(assignment.canaryUrl,appOrigin))throw Error(SELF_CHECK_REFUSAL);
 const {externalCheck:_,...rest}=definition,checked=Object.values(assignments).some((a:any)=>a.canaryUrl);
 return {...rest,assignments,...(checked?{externalCheck:own?'own':'settings'}:{})}
}
