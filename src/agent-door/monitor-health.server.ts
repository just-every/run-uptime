import type {Bindings} from '../domain/control.server.ts'
import {accessFence,type AgentAccess} from '../domain/access.server.ts'
import {credentialMonitorFilter,memberMonitorScope,type CredentialAuthority} from '../domain/api-keys/model.server.ts'
import {monitorSummaries} from '../domain/read-api/monitors.server.ts'
import {incidentOpen} from '../domain/incidents.server.ts'
import {scheduleFor,type Schedule} from '../domain/scheduled-run.server.ts'
import {openSlowEvents} from '../domain/slow-config.server.ts'
import {openExpiryEvents} from '../domain/expiry-notices.server.ts'

type Access=AgentAccess|CredentialAuthority
type Row={id:string;revision:number;definition:string;state:string;check_revision:number;principal:string|null}

/** The monitors a caller can see, as SQL over `monitors m`. */
export function visibleMonitors(env:Bindings,access:Access){
 if(access.kind==='credential')return credentialMonitorFilter({...env,readCredential:access},'m')
 const fence=accessFence(access)
 return {sql:`${fence.sql} AND ${memberMonitorScope('m')}`,params:[...fence.params,access.operatorId]}
}
export async function monitorRows(env:Bindings,access:Access,where:string,values:unknown[],limit:number){
 const visible=visibleMonitors(env,access)
 return (await env.DB.prepare(`SELECT m.id,m.revision,m.definition,m.state,r.principal,COALESCE(r.check_revision,m.revision) AS check_revision FROM monitors m
  LEFT JOIN uptime_agent_revisions r ON r.monitor_id=m.id AND r.revision=m.revision
  WHERE ${visible.sql} AND ${where} ORDER BY m.id LIMIT ?`).bind(...visible.params,...values,limit).all<Row>()).results
}
/** Each monitor's present state with the reason for it. Slow and an expiry warning are beside the state, because
 * they never change one. A monitoring key reads no evidence, so it gets no reason. */
export async function explainedStates(env:Bindings,access:Access,rows:Row[],now:number,schedule:Schedule){
 const ids=rows.map(row=>row.id)
 const [summaries,slow,expiry]=await Promise.all([monitorSummaries(env,rows,now,access.kind==='agent',schedule),openSlowEvents(env,ids),openExpiryEvents(env,ids)])
 return summaries.map(summary=>({...summary,current:{...summary.current,slow:slow.get(summary.id)??null,expiry:expiry.get(summary.id)??null}}))
}
/** How Uptime's own scheduled run is doing, as the caller may see it: a failing check of a monitor they cannot see is left out. */
export async function visibleSchedule(env:Bindings,access:Access,schedule:Schedule,now:number){
 const named=schedule.failing.flatMap(row=>row.monitorId===undefined?[]:[row.monitorId])
 const visible=new Set(named.length?(await monitorRows(env,access,'m.id IN(SELECT value FROM json_each(?))',[JSON.stringify(named)],named.length)).map(row=>row.id):[])
 return scheduleFor(schedule,now,id=>visible.has(id))
}
export type MonitorState=Awaited<ReturnType<typeof explainedStates>>[number]

// Projecting a monitor takes several reads, so first drop every monitor whose latest saved result already settles it:
// Healthy, still fresh, and with no later check that ran out of time without a result. While checks do not run, a result is fresh
// for one interval only (scheduled-run.server.ts, currentDefinition).
const undecided=`json_extract(m.definition,'$.enabled')=1 AND NOT COALESCE(json_extract(m.state,'$.state')='Healthy'
 AND json_array_length(m.state,'$.regions')>0
 AND NOT EXISTS(SELECT 1 FROM json_each(m.state,'$.regions') r WHERE COALESCE(json_extract(r.value,'$.observedAt'),0)<?-MIN(json_extract(m.definition,'$.freshnessMs'),
  CASE WHEN ? OR m.id IN(SELECT value FROM json_each(?)) THEN json_extract(m.definition,'$.intervalMs') ELSE json_extract(m.definition,'$.freshnessMs') END))
 AND NOT EXISTS(SELECT 1 FROM slots s WHERE s.monitor_id=m.id AND s.manual=0 AND s.due_at>json_extract(m.state,'$.evaluatedAt') AND s.lease_until<=?)
 AND COALESCE((SELECT kind FROM outbox WHERE monitor_id=m.id AND kind IN ('slow','slow_recovery') AND status<>'imported-inactive' ORDER BY rowid DESC LIMIT 1),'')<>'slow',0)`

/** Running monitors whose certificate or domain is about to end. They read Healthy until it does. */
export async function expiringMonitors(env:Bindings,access:Access,monitorId:string|undefined,limit:number){
 const rows=await monitorRows(env,access,`json_extract(m.definition,'$.enabled')=1 AND COALESCE((SELECT kind FROM outbox WHERE monitor_id=m.id AND kind IN ('expiry','renewal') AND status<>'imported-inactive'
  ORDER BY rowid DESC LIMIT 1),'')='expiry'${monitorId===undefined?'':' AND m.id=?'}`,monitorId===undefined?[]:[monitorId],limit+1)
 const open=await openExpiryEvents(env,rows.slice(0,limit).map(row=>row.id))
 return {items:rows.slice(0,limit).map(row=>({monitorId:row.id,name:JSON.parse(row.definition).name as string,...open.get(row.id)!})),more:rows.length>limit}
}

const noOpenIncident=`NOT EXISTS(SELECT 1 FROM outbox o WHERE o.monitor_id=m.id AND o.kind='trigger' AND o.status<>'imported-inactive'
 AND ${incidentOpen('o')})`

/** Running monitors with no open incident that are not Healthy, or are Slow. Planned maintenance is left out. */
export async function unhealthyMonitors(env:Bindings,access:Access,monitorId:string|undefined,now:number,limit:number,schedule:Schedule){
 const failing=schedule.failing.flatMap(row=>row.monitorId===undefined?[]:[row.monitorId])
 const rows=await monitorRows(env,access,`${undecided} AND ${noOpenIncident}${monitorId===undefined?'':' AND m.id=?'}`,
  [now,Number(schedule.checksStopped),JSON.stringify(failing),now,...(monitorId===undefined?[]:[monitorId])],limit+1)
 const states=await explainedStates(env,access,rows.slice(0,limit),now,schedule)
 return {items:states.filter(row=>row.current.slow||!['Healthy','Maintenance','Paused'].includes(row.current.state)),more:rows.length>limit}
}
