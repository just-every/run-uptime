import {alertLabels} from './alert-results.server.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import type {AgentAccess} from '../domain/access.server.ts'
import type {CredentialAuthority} from '../domain/api-keys/model.server.ts'
import {nativeIncidentPage} from '../domain/incident-list.server.ts'
import {incidentNotices} from '../domain/incident-work/notices.server.ts'
import {lampRefusals,linkedRecords} from '../domain/incident-work/linked-records.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {partResult} from '../domain/state-reason.ts'
import {authority,type Context} from './authority.server.ts'
import {expiringMonitors,explainedStates,monitorRows,unhealthyMonitors,visibleSchedule,type MonitorState} from './monitor-health.server.ts'
import {readSchedule} from '../domain/scheduled-run.server.ts'

type Range={monitorId?:string;from:number;to:number;limit?:number;cursor?:string}
type Access=AgentAccess|CredentialAuthority

export function invalidRange(from:number,to:number,now:number){
 const ahead=Math.ceil((to-now)/1000)
 return new ToolRefusal('invalid_range',undefined,{reason:from>=to?'from must be before to.':
  `to is ${ahead} s ahead of Uptime's clock, which reads ${now}. Use a time that has passed.`,now})
}

// Keep the installation-wide outbox position private. The digest catches a misplaced cursor. It grants no access, even
// to the anchor itself.
async function incidentPage(env:Bindings,ctx:Context,access:Access,selection:unknown[],monitorId:string|undefined,params:URLSearchParams,now:number,cursor?:string,only?:'open'){
 const continuation=async(id:string)=>await sha(JSON.stringify([ctx.person.id,ctx.agent.id,ctx.clientId,...selection,id]))+':'+id
 if(monitorId!==undefined)params.set('monitor',monitorId)
 if(cursor!==undefined){
  const invalid=()=>new ToolRefusal('invalid_cursor',undefined,{reason:'A cursor continues one list. Pass the same monitorId as the call that gave it, and the from and to in that answer.'})
  const id=cursor.slice(cursor.indexOf(':')+1)
  if(!id||cursor!==await continuation(id))throw invalid()
  const anchor=await env.DB.prepare(`SELECT rowid AS position FROM outbox WHERE id=? AND kind='trigger'${monitorId===undefined?'':' AND monitor_id=?'}`)
   .bind(id,...(monitorId===undefined?[]:[monitorId])).first<{position:number}>()
  if(!anchor)throw invalid()
  params.set('cursor',String(anchor.position))
 }
 const {page,more}=await nativeIncidentPage(env,params,now,access,only)
 return {page,nextCursor:more?await continuation(page.at(-1)!.id):null}
}
const row=(incident:any)=>({id:incident.id,monitorId:incident.monitorId,triggerId:incident.id,key:incident.incidentKey,startedAt:incident.startedAt,
 recoveryId:incident.recoveryId,endedAt:incident.endedAt,...(incident.historyThrough==null?{}:{historyThrough:incident.historyThrough}),...(incident.closedReason?{closedReason:incident.closedReason}:{}),restored:incident.status==='imported-inactive'})

/** One monitor's incidents overlapping [from, to), or every visible monitor's. */
export async function incidentRange(env:Bindings,ctx:Context,{monitorId,from,to,limit=50,cursor}:Range){
 const access=await authority(env,ctx,'read',monitorId===undefined?[]:[monitorId]),now=Date.now()
 if(from>=to||to>now)throw invalidRange(from,to,now)
 const params=new URLSearchParams({from:String(from),to:String(to),limit:String(limit)})
 const {page,nextCursor}=await incidentPage(env,ctx,access,[monitorId,from,to],monitorId,params,now,cursor)
 return {access,page,answer:{from,to,limit,items:page.map(row),nextCursor}}
}

// What confirmed the incident. It outlives the recovery, unlike current.reason, and like it gives a status and never an
// address, an expected value or a response body.
async function failureReasons(env:Bindings,ids:string[]){
 const rows=(await env.DB.prepare(`SELECT id,json_extract(event,'$.webhookContext.httpStatusCode') AS status,json_extract(event,'$.webhookContext.failedAssertion') AS assertion,
   (SELECT json_group_array(json_extract(p.value,'$.name')) FROM json_each(outbox.event,'$.probes') p WHERE json_extract(p.value,'$.outcome')<>'pass') AS probes,
   (SELECT json_extract(p.value,'$.reason') FROM json_each(outbox.event,'$.probes') p WHERE json_extract(p.value,'$.outcome')<>'pass' LIMIT 1) AS said
  FROM outbox WHERE id IN(SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{id:string;status:number|null;assertion:string|null;probes:string;said:string|null}>()).results
 return new Map(rows.map(({id,status,assertion,probes,said})=>{
  const seen=(JSON.parse(probes) as string[]).join(', ')
  const what=status?status<400?`HTTP ${status}, but the answer did not pass its checks`:`HTTP ${status}`:assertion==='timeout'?'no answer before the timeout':partResult(assertion,said)??'no answer that passed its checks'
  return [id,seen?`${seen}: ${what}.`:null]
 }))
}

// The IDs Lamp and Oncall gave are shown to the owner's own agent, as uptime.incidents.read shows Lamp's.
async function detailed(env:Bindings,access:Access,page:any[]){
 const shown=access.kind==='agent'&&access.role==='owner'&&!access.scopes.length
 const incidents=page.map(incident=>({id:incident.id,monitorId:incident.monitorId,key:incident.incidentKey}))
 // A scoped key gets states without reasons, here as in uptime.monitors.read.
 const open=page.filter(incident=>incident.endedAt===null&&incident.status!=='imported-inactive').map(incident=>incident.id as string)
 const [notices,reasons,linked,refused]=await Promise.all([access.kind==='agent'?incidentNotices(env,open,shown,{agentProjection:true}):null,access.kind==='agent'?failureReasons(env,incidents.map(incident=>incident.id)):null,
  shown?linkedRecords(env,incidents):null,shown?lampRefusals(env,incidents):null])
 return page.map(incident=>({...row(incident),name:incident.name,status:incident.response,version:incident.version,...(reasons?{reason:reasons.get(incident.id)??null}:{}),...(notices?.has(incident.id)?{notices:notices.get(incident.id)}:{}),
  ...(linked?.get(incident.id)??{}),...(refused?.has(incident.id)?{lampRefused:refused.get(incident.id)}:{})}))
}

const summary=({current:{state,reason,slow}}:MonitorState)=>({state,reason,slow})
const RECOVERED_FOR=86_400_000
// Only a recovery counts: an incident that a pause closed is not among them.
const recentlyRecovered=(env:Bindings,access:Access,monitorId:string|undefined,limit:number,now:number)=>nativeIncidentPage(env,
 new URLSearchParams({limit:String(limit),from:String(now-RECOVERED_FOR),...(monitorId===undefined?{}:{monitor:monitorId})}),now,access,'recovered')

async function openNow(env:Bindings,ctx:Context,monitorId:string|undefined,limit:number,cursor?:string){
 const access=await authority(env,ctx,'read',monitorId===undefined?[]:[monitorId]),now=Date.now()
 const {page,nextCursor}=await incidentPage(env,ctx,access,['open',monitorId],monitorId,new URLSearchParams({limit:String(limit)}),now,cursor,'open')
 // Like the other monitors that are not Healthy, what recovered is named once, on the first page.
 const recovered=cursor===undefined?await recentlyRecovered(env,access,monitorId,limit,now):null
 const affected=[...new Set(page.map(incident=>incident.monitorId as string))]
 const running=await readSchedule(env,now)
 const [schedule,items,rows,others,expiring]=await Promise.all([visibleSchedule(env,access,running,now),detailed(env,access,[...page,...recovered?.page??[]]),
  monitorRows(env,access,'m.id IN(SELECT value FROM json_each(?))',[JSON.stringify(affected)],affected.length),
  cursor===undefined?unhealthyMonitors(env,access,monitorId,now,50,running):null,
  cursor===undefined?expiringMonitors(env,access,monitorId,50):null])
 const states=new Map((await explainedStates(env,access,rows,now,running)).map(state=>[state.id,summary(state)]))
 return {asOf:now,schedule,limit,items:items.slice(0,page.length).map(item=>({...item,current:states.get(item.monitorId)??null})),nextCursor,
  ...(recovered?{recovered:items.slice(page.length).map(item=>({...item,durationSeconds:(item.endedAt-item.startedAt)/1000})),moreRecovered:recovered.more}:{}),
  ...(others?{withoutIncident:others.items.map(state=>({monitorId:state.id,name:state.name,current:summary(state)})),moreWithoutIncident:others.more}:{}),
  ...(expiring?{expiring:expiring.items,moreExpiring:expiring.more}:{})}
}

/** With no range, what is open now, what recovered in the last 24 hours and what else is not Healthy. */
export async function listIncidents(env:Bindings,ctx:Context,{monitorId,from,to,limit=50,cursor}:Partial<Range>){
 if(from===undefined&&to===undefined)return alertLabels(await openNow(env,ctx,monitorId,limit,cursor))
 const {access,page,answer}=await incidentRange(env,ctx,{monitorId,from:from??0,to:to??Date.now(),limit,cursor})
 return alertLabels({...answer,items:await detailed(env,access,page)})
}
