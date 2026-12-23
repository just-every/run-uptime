import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {accessFence} from '../domain/access.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {sealDrillCredential} from '../domain/monitor-drill-custody.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {unavailable} from './authority.server.ts'
import {disposableSelection} from './disposable-monitors.server.ts'
import {drillReadFence,drillWriteFence} from './drill-authority.server.ts'
import {drillParent} from './drill-parent.server.ts'
// @ts-ignore Canonical deployment endpoint shared with setup.
import {oncallHandoffUrl} from '../domain/oncall-handoff-url.mjs'

const selected=`FROM monitors m JOIN uptime_agent_disposable_monitors g ON g.monitor_id=m.id
 JOIN uptime_agent_revisions created ON created.monitor_id=m.id AND created.revision=1
 JOIN agent_door_relay company ON company.decision_id=json_extract(created.principal,'$.operationId')
 JOIN bs_settings business ON business.singleton=1 AND company.business=json_extract(business.document,'$.business')
 LEFT JOIN uptime_monitor_drills d ON d.monitor_id=m.id WHERE m.id=? AND g.operator_id=? AND g.creator_binding=?`
const columns=`m.id,m.revision AS version,json_extract(m.definition,'$.enabled') AS enabled,
 d.credential_sha256,d.route_id,d.alert_id,d.opened_at,d.recovered_at`
const jobOutcomes=`(SELECT json_group_object(j.kind,json_object('state',j.state,'attempts',j.attempts,'code',j.code))
 FROM uptime_monitor_drill_jobs j WHERE j.monitor_id=d.monitor_id) AS jobs`
type Selected={jobs?:string;id:string;version:number;enabled:number;credential_sha256:string|null;route_id:string|null;alert_id:string|null;opened_at:number|null;recovered_at:number|null}

async function selection(env:Bindings,ctx:ToolContext,id:string,version?:number){
 const {access,binding}=await disposableSelection(env,ctx,id)
 const native=accessFence(access),business=drillReadFence(env,ctx)
 const params=[id,ctx.person.id,binding]
 const projection=version===undefined?columns+','+jobOutcomes:columns
 const row=await env.DB.prepare(`SELECT ${projection} ${selected} AND ${native.sql} AND ${business.sql}`)
  .bind(...params,...native.params,...business.params).first<Selected>()
 if(!row)throw unavailable()
 if(version!==undefined){
  if(row.version!==version)throw new ToolRefusal('revision_conflict')
  if(row.enabled)throw new ToolRefusal('pause_required')
 }
 return {access,row,params}
}

export async function inspectDrill(env:Bindings,ctx:ToolContext,id:string){
 const {row}=await selection(env,ctx,id)
 if(!row.credential_sha256)throw unavailable()
 const {version,route_id,alert_id,opened_at,recovered_at}=row
 return {id,version,route_id,alert_id,opened_at,recovered_at,jobs:JSON.parse(row.jobs!),state:recovered_at!==null?'recovered':opened_at!==null?'opened':route_id?'bound':'prepared'}
}

// An existing ordinary page, pending job, or someone else's edit must never
// change meaning because a formerly ordinary monitor became a drill.
const inert=`json_extract(m.definition,'$.enabled')=0 AND json_extract(m.definition,'$.type')='http'
 AND json_extract(m.definition,'$.network')='public' AND coalesce(json_extract(m.definition,'$.method'),'GET') IN ('GET','HEAD')
 AND json_extract(m.definition,'$.request.credentialRef') IS NULL
 AND NOT EXISTS(SELECT 1 FROM revisions v LEFT JOIN uptime_agent_revisions a ON a.monitor_id=v.monitor_id AND a.revision=v.revision
  WHERE v.monitor_id=m.id AND (json_extract(v.definition,'$.enabled') IS NOT 0 OR json_extract(a.principal,'$.person.id') IS NOT g.operator_id
   OR json_extract(a.principal,'$.agent.id') IS NOT ? OR json_extract(a.principal,'$.clientId') IS NOT ? OR json_extract(a.principal,'$.consent') IS NOT ?))
 AND NOT EXISTS(SELECT 1 FROM slots WHERE monitor_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM outbox WHERE monitor_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM uptime_agent_handoffs WHERE monitor_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM incident_work WHERE monitor_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM uptime_agent_disposable_activity WHERE monitor_id=m.id)
 AND NOT EXISTS(SELECT 1 FROM alert_route_changes WHERE scope_kind='monitor' AND scope_value=m.id)
 AND NOT EXISTS(SELECT 1 FROM alert_routes WHERE scope_kind='monitor' AND scope_value=m.id)
 AND NOT EXISTS(SELECT 1 FROM notification_jobs WHERE json_extract(event,'$.monitorId')=m.id)
 AND NOT EXISTS(SELECT 1 FROM scheduled_reports sr
  WHERE sr.monitor_id=m.id OR json_extract(sr.report,'$.monitor.id')=m.id
   OR EXISTS(SELECT 1 FROM json_each(sr.report,'$.service.monitors') member WHERE json_extract(member.value,'$.id')=m.id)
   OR EXISTS(SELECT 1 FROM json_each(sr.report,'$.members') member WHERE json_extract(member.value,'$.monitor.id')=m.id))
 AND NOT EXISTS(SELECT 1 FROM report_recurrences WHERE monitor_id=m.id)`

async function drillMutation(env:Bindings,ctx:ToolContext,id:string,version:number,tool:string){
 const {access,row,params}=await selection(env,ctx,id,version)
 const live=drillWriteFence(env,ctx,tool,id)
 const condition=`EXISTS(SELECT 1 ${selected} AND m.revision=? AND ${inert})`
 const values=[...params,version,ctx.agent.id,ctx.clientId,ctx.consent]
 if(!await env.DB.prepare('SELECT 1 WHERE '+condition).bind(...values).first())throw new ToolRefusal('disposable_in_use')
 return {row,db:authorizedDatabase(env,access),guards:[mutationGuard(env,live.sql,live.params),mutationGuard(env,condition,values)]}
}

export async function prepareDrill(env:Bindings,ctx:ToolContext,id:string,version:number){
 const {db,row,guards}=await drillMutation(env,ctx,id,version,'uptime.drills.prepare')
 if(!row.credential_sha256){
  const parent=await drillParent(env)
  const bearer=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
  const [digest,ciphertext]=await Promise.all([sha(bearer),sealDrillCredential(env,id,bearer)])
  guards.push(mutationGuard(env,parent.fence.sql,parent.fence.params),
   env.DB.prepare(`INSERT INTO uptime_monitor_drills(monitor_id,credential_sha256,ciphertext,parent_credential_id,origin,service,environment)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(monitor_id) DO NOTHING`).bind(id,digest,ciphertext,parent.id,parent.origin,parent.service,parent.environment))
 }
 const result=await db.batch([...guards,env.DB.prepare('SELECT credential_sha256 FROM uptime_monitor_drills WHERE monitor_id=?').bind(id)])
 const {credential_sha256}=result.at(-1)!.results[0] as {credential_sha256:string}
 return {id,version,credential_sha256}
}

export async function bindDrill(env:Bindings,ctx:ToolContext,id:string,version:number,routeId:string){
 const {row,db,guards}=await drillMutation(env,ctx,id,version,'uptime.drills.bind')
 if(!row.credential_sha256)throw unavailable()
 if(row.route_id&&row.route_id!==routeId)throw new ToolRefusal('drill_already_bound')
 const endpoint=oncallHandoffUrl(env.ONCALL_HANDOFF_URL)
 if(!endpoint)throw new ToolRefusal('oncall_handoff_unavailable')
 await db.batch([...guards,mutationGuard(env,`EXISTS(SELECT 1 FROM uptime_monitor_drills d
  JOIN notification_destinations parent ON parent.credential_id=d.parent_credential_id
  JOIN notification_credentials c ON c.id=parent.credential_id AND c.destination_id=parent.id
  WHERE d.monitor_id=? AND d.credential_sha256=? AND d.origin=? AND (d.route_id IS NULL OR d.route_id=?)
  AND parent.deleted_at IS NULL AND parent.enabled=1 AND c.retired_at IS NULL AND c.unavailable_at IS NULL
  AND json_extract(parent.webhook_template,'$.template.source')=?)`,
  [id,row.credential_sha256,endpoint.origin,routeId,endpoint.pathname.slice('/api/ingress/'.length)]),
  env.DB.prepare('UPDATE uptime_monitor_drills SET route_id=?,bind_decision_id=? WHERE monitor_id=? AND (route_id IS NULL OR route_id=?)').bind(routeId,ctx.operationId,id,routeId)])
 return {id,version,route_id:routeId,state:'bound'}
}

export async function drillEffects(env:Bindings,ctx:ToolContext,id:string,version:number){
 await selection(env,ctx,id,version)
}
