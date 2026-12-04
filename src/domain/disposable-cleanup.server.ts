import type {Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'

export type DisposableCleanup={version:number;binding:string;operatorId:string;replayBinding:string}

// A manager can remove the paused monitor and its own check/incident history.
// If native erasure discovers wider custody (deliveries, shared reports, grants,
// import records, etc.), leave it to the ordinary owner erasure operation.
const ownedTables=new Set(['monitors','revisions','slots','observations','runner_assignments',
 'attempt_checkpoints','failure_snapshots','evidence_generation','outbox','incident_work','incident_timeline',
 'incident_comments','incident_comment_history','alert_routes','alert_route_changes','agent_door_events',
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
  WHERE m.id=? AND d.operator_id=? AND d.creator_binding=? AND m.revision=? AND json_extract(m.definition,'$.enabled')=0)
  AND NOT EXISTS(SELECT 1 FROM monitors m,json_each(m.definition,'$.dependencies') dep WHERE dep.value=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_targets WHERE monitor_id=?)
  AND NOT EXISTS(SELECT 1 FROM uptime_business_import_writes WHERE monitor_id=?)`,
 [id,cleanup.operatorId,cleanup.binding,cleanup.version,id,id,id])
}
