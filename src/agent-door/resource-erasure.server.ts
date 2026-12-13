import type {AgentArtifactMap} from '../base/modules/agent-door/index.ts'
import {uptimeAgentArtifacts} from './erasure.server.ts'

// Use native identities only. A key, display name or string in another
// monitor's definition is not evidence that the decision belongs to this one.
export function resourceArtifacts(kind:'monitor'|'destination'):AgentArtifactMap{
 const uri="'uptime://"+kind+"s/'||?1"
 const target=(column:string,path:string)=>`(json_extract(${column},'${path}.kind')='${kind}' AND json_extract(${column},'${path}.id')=?1)`
 // Creation has no target at admission. Its first revision was written with
 // the original operation in the same transaction, even on a lost response.
 const created=kind==='monitor'?`UNION SELECT json_extract(principal,'$.operationId') FROM uptime_agent_revisions WHERE monitor_id=?1 AND revision=1`:''
 const decisions=`SELECT id FROM agent_door_audit WHERE (json_extract(row,'$.operation_id') IS NOT ?2 OR ?2 IS NULL)
  AND (${target('row','$.resource')} OR json_extract(row,'$.resource')=${uri} OR instr(json_extract(row,'$.resource'),${uri}||'/')=1)
  UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals
   WHERE json_extract(saved,'$.decision_id') IS NOT ?2 AND ${target('saved','$.summary.nativeTarget')}
  UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_reviews WHERE ${target('saved','$.summary.nativeTarget')}
  ${created}`
 const links:Record<string,string>={
  agent_door_calls:'decision_id',
  agent_door_approvals:"json_extract(saved,'$.decision_id')",
  agent_door_reviews:"json_extract(saved,'$.decision_id')",
  agent_door_events:"json_extract(event,'$.decision_id')",
  agent_door_usage:'decision_id',
 }
 return {artifacts:uptimeAgentArtifacts.artifacts.map(({table,columns,unrelated})=>{
  const sql=table==='agent_door_audit'?`id IN (WITH selected AS (${decisions}) SELECT id FROM agent_door_audit
   WHERE id IN selected OR json_extract(row,'$.decision_id') IN selected OR json_extract(row,'$.replay_of') IN selected)`
   :links[table]?`${links[table]} IN (${decisions})`:null
  return sql?{table,columns,match:{sql,params:['id','erasingOperation']}}
   :{table,columns,unrelated:unrelated??'Resource erasure does not retire an operator, agent or policy.'}
 })}
}
