import {disposableIncidentFence} from './disposable-incident.server.ts'
import type {Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'

export type DisposableCleanup={version:number;binding:string;operatorId:string;agentId:string;clientId:string;consent:string;replayBinding:string;decisionId:string;callKey:string}

// A manager can remove the paused monitor and its own check/incident history.
// If native erasure discovers wider custody (deliveries, shared reports, grants,
// import records, etc.), leave it to the ordinary owner erasure operation.
const ownedTables=new Set(['monitors','revisions','slots','observations','runner_assignments',
 'attempt_checkpoints','failure_snapshots','evidence_generation','outbox','incident_timeline','incident_work',
 'incident_comments','incident_comment_history',
 'alert_routes','alert_route_changes','uptime_agent_disposable_activity','agent_door_events','uptime_monitor_drill_jobs','uptime_monitor_drills',
 'uptime_agent_handoffs','uptime_agent_revisions','uptime_agent_manual','uptime_agent_disposable_monitors'])

export class DisposableInUse extends Error {
 constructor(){super('This check has related records that require ordinary owner erasure.')}
}

export function checkDisposableRows(table:string,rows:Record<string,unknown>[],id:string){
 if(rows.length&&(!ownedTables.has(table)||rows.some(row=>'monitor_id' in row&&row.monitor_id!==id))){
  throw new DisposableInUse()
 }
}

export async function disposableIncidentGuard(env:Bindings,id:string,cleanup:DisposableCleanup){
 const {sql,params}=disposableIncidentFence(id,cleanup)
 if(!await env.DB.prepare('SELECT 1 WHERE '+sql).bind(...params).first())throw new DisposableInUse()
 // Repeat the proof in the erasure batch. Counts and primary keys alone
 // cannot detect a changed incident owner, attribution or decision.
 return mutationGuard(env,sql,params)
}

// Work on the monitor that its creator's grant does not cover. Each takes the monitor ID, and the first also the creator.
const foreignRevision=`EXISTS(SELECT 1 FROM revisions v LEFT JOIN uptime_agent_revisions a
   ON a.monitor_id=v.monitor_id AND a.revision=v.revision WHERE v.monitor_id=? AND (
    json_extract(a.principal,'$.person.id') IS NOT ? OR json_extract(a.principal,'$.agent.id') IS NOT ?
    OR json_extract(a.principal,'$.clientId') IS NOT ? OR json_extract(a.principal,'$.consent') IS NOT ?))`
const foreignRoute=`EXISTS(SELECT 1 FROM alert_route_changes c WHERE c.scope_kind='monitor' AND c.scope_value=?
   AND NOT EXISTS(SELECT 1 FROM uptime_agent_disposable_activity a WHERE a.monitor_id=c.scope_value AND a.kind='route' AND a.activity_id=c.id))`
const foreignManual=`EXISTS(SELECT 1 FROM slots s WHERE s.monitor_id=? AND s.manual=1
   AND NOT EXISTS(SELECT 1 FROM uptime_agent_disposable_activity a WHERE a.monitor_id=s.monitor_id AND a.kind='manual' AND a.activity_id=s.id))`
type Creator=Pick<DisposableCleanup,'operatorId'|'agentId'|'clientId'|'consent'>
const revisionSubject=(id:string,creator:Creator)=>[id,creator.operatorId,creator.agentId,creator.clientId,creator.consent]

/** What someone other than the creator did to this monitor, so that only an owner may erase it. */
export async function sharedWork(env:Bindings,id:string,creator:Creator){
 const row=(await env.DB.prepare(`SELECT ${foreignRevision} AS edit,${foreignRoute} AS route,${foreignManual} AS manual`)
  .bind(...revisionSubject(id,creator),id,id).first<{edit:number;route:number;manual:number}>())!
 return [row.edit&&'edited the monitor',row.route&&'edited its alert route',row.manual&&'ran a manual check'].filter(Boolean) as string[]
}

export function disposableGuard(env:Bindings,id:string,cleanup:DisposableCleanup){
 return mutationGuard(env,`EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors d JOIN monitors m ON m.id=d.monitor_id
  WHERE m.id=? AND d.operator_id=? AND d.creator_binding=? AND m.revision=? AND json_extract(m.definition,'$.enabled')=0
  AND json_extract(m.definition,'$.type')='http' AND json_extract(m.definition,'$.network')='public'
  AND coalesce(json_extract(m.definition,'$.method'),'GET') IN ('GET','HEAD')
  AND json_extract(m.definition,'$.request.credentialRef') IS NULL)
  AND NOT EXISTS(SELECT 1 FROM uptime_monitor_drill_jobs WHERE monitor_id=? AND state='sending'
   AND claim_until>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))
  AND NOT ${foreignRevision}
  AND NOT ${foreignRoute}
  AND NOT ${foreignManual}
  AND NOT EXISTS(SELECT 1 FROM monitors m,json_each(m.definition,'$.dependencies') dep WHERE dep.value=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_targets WHERE monitor_id=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_writes WHERE monitor_id=?)`,
 [id,cleanup.operatorId,cleanup.binding,cleanup.version,id,...revisionSubject(id,cleanup),id,id,id,id,id])
}
