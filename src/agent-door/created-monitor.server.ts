import type {Bindings} from '../domain/control.server.ts'
import {readAlertRoute} from '../domain/alert-routes.server.ts'
import {externalCheck,externalCheckOf} from '../domain/external-check.server.ts'
import {builtInExternal} from '../domain/first-website.server.ts'
import {mailSimulated} from '../domain/mail.server.ts'
import {lampDestinations} from '../domain/slow-recipients.server.ts'
import {authority,type Context} from './authority.server.ts'
import {slowWarning} from './slow-warning.server.ts'
// @ts-ignore Shared native role vocabulary.
import {permitted} from '../domain/role-permissions.mjs'

type Warning={code:string;reason:string}
const host=(url:string)=>new URL(url).host

// Where the saved check runs, and the outside page that tells its outage from a fault of the location's own network. Only
// the page's host is named: an address the owner chose can carry a private path.
async function watchedFrom(env:Bindings,definition:any){
 const locations=Object.entries<any>(definition.assignments??{}).map(([id,a])=>({id,name:a.networkLabel,...(a.region?{region:a.region}:{})}))
 const settings=await externalCheck(env),used=externalCheckOf(definition,settings).url
 const networks=new Set(locations.map(row=>row.name)).size
 const own=used!==null&&externalCheckOf(definition,settings).own!==null
 // A paused check has no outside page yet. One on a single network takes the installation's when it starts.
 const url=used??(definition.enabled||networks>1||definition.type==='heartbeat'?null:settings.url)
 if(url===null)return {locations,externalCheck:null}
 const builtIn=!own&&builtInExternal(url)
 return {locations,externalCheck:{host:host(url),chosen:own?'this_monitor':builtIn?'built_in_default':'installation',
  meaning:`A failure counts as an outage only while ${host(url)} still answers from the same location${networks>1?' or another network sees it too':''}.${
   builtIn?' Nobody here chose that page: it is the one Uptime comes with. The owner can choose another in Settings › General › External check, or save canaryUrl on this monitor with a public page the company does not run.':''}`}}
}

// Who would be told about an outage now. Names stay out: a destination's name can hold a person's address.
async function alerts(env:Bindings,ctx:Context,id:string):Promise<{alerts:object;warnings:Warning[]}>{
 const access=await authority(env,ctx,'read',[id])
 if(access.kind==='credential'||access.scopes.length||!permitted(access.role,'settings_write'))
  return {alerts:{known:false,reason:'This connection may not read alert routes, so it cannot tell who hears about an outage. Ask the workspace owner.'},warnings:[]}
 const {recipients,fallback,onlySimulatedEmail,unheard}=await readAlertRoute(env,id,{readOnly:true})
 const ready=recipients.filter(row=>row.eligible),lamp=await lampDestinations(env,ready.filter(row=>row.kind==='webhook'&&!row.webhookTemplate).map(row=>row.id))
 const reaches=ready.map(row=>({id:row.id,kind:lamp.has(row.id)?'lamp':row.kind}))
 const notReady=recipients.filter(row=>!row.eligible&&row.reason!=='fallback_only').map(row=>({id:row.id,kind:row.kind,reason:row.reason}))
 const answer={known:true,reaches,notReady}
 // Lamp picks each monitor's component itself, so it cannot know a monitor that was only just made.
 const warnings:Warning[]=reaches.some(row=>row.kind==='lamp')?[{code:'lamp_needs_component',reason:`Lamp refuses this check's alerts until its component is picked there. Pass monitor_id ${id} to lamp.alerts.patch_uptime_monitors.`}]:[]
 if(ready.length&&unheard)warnings.push({code:'outage_unheard_hours',reason:unheard.text})
 // A copy that only records its email counts it as accepted, so it never goes on to a fallback contact.
 if(reaches.some(row=>row.kind!=='lamp')||!onlySimulatedEmail&&fallback.some(row=>row.eligible))return {alerts:answer,warnings}
 const next=mailSimulated(env)?'This copy runs on one computer and sends no email: it only records one as sent. A person adds Slack or a webhook in Settings › Alerts.'
  :"uptime.destinations.connect_owner sends alerts to the owner's own address now. uptime.destinations.propose saves another address, which the owner confirms in Settings › Alerts."
 if(reaches.length)return {alerts:answer,warnings:[...warnings,{code:'outage_reaches_lamp_only',reason:`Only Lamp gets its alerts, as a private draft. Uptime tells no person. ${next}`}]}
 const why=recipients.length?'None of the saved alert destinations can take its alerts now; alerts.notReady says why.':'No alert address exists yet.'
 return {alerts:answer,warnings:[{code:'outage_reaches_nobody',reason:`The check is saved, but nobody would hear about an outage. ${why} ${next}`}]}
}

/** A failureQuorum the caller asked for that does not decide this check: networks agree instead, or one with a passing external check. */
export function quorumWarnings(asked:unknown,definition:any):Warning[]{
 const assigned=Object.values<any>(definition.assignments??{}),networks=new Set(assigned.map(a=>a.networkLabel)).size
 const needed=assigned.some(a=>a.canaryUrl)?1:2
 if(asked===undefined||definition.type==='heartbeat'||networks<2||asked===needed)return []
 return [{code:'failure_quorum_not_used',reason:`failureQuorum ${asked} is saved but does not decide when this check fails. ${needed===2
  ?`Two of its ${networks} locations must fail together; a failure in only one shows as Degraded and alerts nobody. To alert on one, save canaryUrl with a public page the company does not run, or make one check for each location.`
  :'One failing location is enough while the external check still answers from there. To require two, remove canaryUrl.'}`}]
}

/** What the caller cannot see in the saved check itself: where it watches from, and who would hear about an outage. */
export async function createdMonitor(env:Bindings,ctx:Context,id:string,definition:any,asked:any){
 const [from,told,slow]=await Promise.all([watchedFrom(env,definition),alerts(env,ctx,id),slowWarning(env,ctx,id,definition)])
 const warnings=[...told.warnings,...quorumWarnings(asked?.failureQuorum,definition),...('warnings' in slow?slow.warnings??[]:[])]
 return {watchedFrom:from,alerts:told.alerts,...(warnings.length?{warnings}:{})}
}
