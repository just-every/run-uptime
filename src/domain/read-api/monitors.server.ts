import {credentialMonitorFilter} from '../api-keys/model.server.ts'
import type {Bindings} from '../control.server.ts'
import {flowUsage} from '../flow-capacity.server.ts'
import {availabilityOverview} from '../availability.server.ts'
import {attemptSnapshot} from '../attempt-checkpoint.server.ts'
import {projectRecentAttempts} from '../attempt-projection.ts'
import {ReportInputError} from '../reports/period.ts'
import {stateReason} from '../state-reason.ts'
import {listRunners} from '../runner-registration.server.ts'
import {setupNeeded} from '../check-setup.server.ts'
import {currentDefinition,readSchedule,scheduleFor,type Schedule} from '../scheduled-run.server.ts'

type MonitorRow = {id:string;revision:number;check_revision:number;definition:string;state:string}

// `explain` adds why each monitor is in its state and how each location's external check went.
// `schedule` is how Uptime's own scheduled run is doing: while checks do not run, an old result does not stand for the present.
export async function monitorSummaries(env:Bindings, rows:MonitorRow[], now:number, explain=false, schedule?:Schedule) {
 const running=schedule??await readSchedule(env,now)
 const monitors=rows.map(row=>({...row,definition:JSON.parse(row.definition),storedState:JSON.parse(row.state)}))
 const availability=await availabilityOverview(env.DB,monitors,now)
 const runners=explain?await listRunners(env):null
 const result=[]
 // Keep the read door free of checkpoint writes and bound in-flight D1 work.
 for(let offset=0;offset<monitors.length;offset+=2)result.push(...await Promise.all(monitors.slice(offset,offset+2).map(async row=>{
  const snapshot=await attemptSnapshot(env,row.id,row.check_revision,row.definition,now,undefined,true)
  let visible:any[]=[]
  const definition=currentDefinition(row.definition,running,row.id)
  const projection=projectRecentAttempts(definition,snapshot.slots,snapshot.observations,now,snapshot.checkpoint,{at(){},evidence:rows=>{visible=rows}})
  let state=projection.state
  if(row.storedState.notificationOpen&&projection.targetState==='Healthy'&&projection.recoveryStreak<row.definition.recoverSlots&&!projection.maintenance)state='Recovering'
  if(!row.definition.enabled)state='Paused'
  const why=explain?stateReason(definition,state,projection,visible,now):null
  if(why&&state==='Unknown'&&definition!==row.definition)why.reason=[why.reason,scheduleFor(running,now,id=>id===row.id).explanation].filter(Boolean).join(' ')
  // What keeps a check from running at all says more than its state does.
  const setup=runners&&await setupNeeded(env,row.id,row.definition,runners);if(why&&setup)why.reason=setup
  return {...await flowUsage(env,row.id,row.check_revision,row.definition,now),id:row.id,name:row.definition.name,type:row.definition.type,revision:row.revision,tags:row.definition.tags??[],enabled:row.definition.enabled,
   current:{state,lastCheckAt:availability.get(row.id)!.lastCheckAt,...(why?{reason:why.reason}:{}),
    coverage:{expected:row.definition.probes.length,observed:projection.regions.filter((region:any)=>region.state!=='Unknown').length,
     locations:projection.regions.map((region:any,index:number)=>({id:region.probe,state:region.state,...(why?{externalCheck:why.locations[index].externalCheck}:{})}))}}}
 })))
 return result
}

/** Stable keyset order over monitor IDs. Deleted records never shift a page. */
export async function monitoringMonitors(env:Bindings, params:URLSearchParams, now=Date.now()) {
 const limit=params.has('limit')?Number(params.get('limit')):50,cursor=params.get('cursor'),tag=params.get('tag')
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new ReportInputError('Monitor page size must be between 1 and 100')
 if(cursor!==null&&(!cursor||cursor.length>512||/[\x00-\x1f\x7f]/.test(cursor)))throw new ReportInputError('Invalid monitor cursor')
 const filter=credentialMonitorFilter(env),where:string[]=[filter.sql],values:(string|number|null)[]=[...filter.params]
 if(cursor!==null){where.push('id>?');values.push(cursor)}
 if(tag!==null){where.push("EXISTS(SELECT 1 FROM json_each(json_extract(definition,'$.tags')) WHERE value=?)");values.push(tag)}
 const rows=(await env.DB.prepare(`SELECT id,edit_revision AS revision,revision AS check_revision,edit_definition AS definition,state FROM checking_monitors monitors ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY id LIMIT ?`).bind(...values,limit+1).all<MonitorRow>()).results
 const page=rows.slice(0,limit)
 return {items:await monitorSummaries(env,page,now),nextCursor:rows.length>limit?page.at(-1)!.id:null,limit,generatedAt:now}
}

export async function monitoringMonitor(env:Bindings, id:string, now=Date.now()) {
 const filter=credentialMonitorFilter(env)
 const row=await env.DB.prepare(`SELECT id,edit_revision AS revision,revision AS check_revision,edit_definition AS definition,state FROM checking_monitors monitors WHERE id=? AND ${filter.sql}`).bind(id,...filter.params).first<MonitorRow>()
 return row?(await monitorSummaries(env,[row],now))[0]:null
}
