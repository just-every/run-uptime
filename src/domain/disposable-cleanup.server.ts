import type {Bindings} from './control.server.ts'
import {agentActorRef} from './agent-actor.ts'
import {mutationGuard} from './audit.server.ts'

export type DisposableCleanup={version:number;binding:string;operatorId:string;agentId:string;clientId:string;consent:string;replayBinding:string}

// A manager can remove the paused monitor and its own check/incident history.
// If native erasure discovers wider custody (deliveries, shared reports, grants,
// import records, etc.), leave it to the ordinary owner erasure operation.
const ownedTables=new Set(['monitors','revisions','slots','observations','runner_assignments',
 'attempt_checkpoints','failure_snapshots','evidence_generation','outbox','incident_timeline',
 'alert_routes','alert_route_changes','agent_door_events',
 'uptime_agent_handoffs','uptime_agent_revisions','uptime_agent_manual','uptime_agent_disposable_monitors'])

export class DisposableInUse extends Error {
 constructor(){super('This check has related records that require ordinary owner erasure.')}
}

export function checkDisposableRows(table:string,rows:Record<string,unknown>[],id:string){
 if(rows.length&&(!ownedTables.has(table)||rows.some(row=>'monitor_id' in row&&row.monitor_id!==id))){
  throw new DisposableInUse()
 }
}

export function disposableGuard(env:Bindings,id:string,cleanup:DisposableCleanup){
 return mutationGuard(env,`EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors d JOIN monitors m ON m.id=d.monitor_id
  WHERE m.id=? AND d.operator_id=? AND d.creator_binding=? AND m.revision=? AND json_extract(m.definition,'$.enabled')=0
  AND json_extract(m.definition,'$.type')='http' AND json_extract(m.definition,'$.network')='public'
  AND coalesce(json_extract(m.definition,'$.method'),'GET') IN ('GET','HEAD')
  AND json_extract(m.definition,'$.request.credentialRef') IS NULL)
  AND NOT EXISTS(SELECT 1 FROM revisions v LEFT JOIN uptime_agent_revisions a
   ON a.monitor_id=v.monitor_id AND a.revision=v.revision WHERE v.monitor_id=? AND (
    json_extract(a.principal,'$.person.id') IS NOT ? OR json_extract(a.principal,'$.agent.id') IS NOT ?
    OR json_extract(a.principal,'$.clientId') IS NOT ? OR json_extract(a.principal,'$.consent') IS NOT ?))
  AND NOT EXISTS(SELECT 1 FROM alert_route_changes WHERE scope_kind='monitor' AND scope_value=? AND actor_ref IS NOT ?)
  AND NOT EXISTS(SELECT 1 FROM incident_timeline WHERE monitor_id=? AND actor_id IS NOT NULL)
  AND NOT EXISTS(SELECT 1 FROM monitors m,json_each(m.definition,'$.dependencies') dep WHERE dep.value=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_targets WHERE monitor_id=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_writes WHERE monitor_id=?)`,
 [id,cleanup.operatorId,cleanup.binding,cleanup.version,id,cleanup.operatorId,cleanup.agentId,cleanup.clientId,cleanup.consent,
  id,agentActorRef(cleanup.agentId),id,id,id,id])
}
