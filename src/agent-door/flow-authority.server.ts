import type {ToolContext} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import type {SavedPrincipal} from './work.server.ts'

// Keep the original Business, sponsor and consent attached to a flow. Base
// decides policy. This fence rejects a stop or replacement before native commit.
// Each dispatch has its own policy decision, independent of the saved revision.
export function flowAdmission(env:Bindings,who:SavedPrincipal|ToolContext,dispatch?:{revision?:number|null}){
 const revision=!dispatch?"AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision')":
  dispatch.revision===undefined?'':"AND json_extract(s.envelope,'$.revision')=?"
 return {sql:`EXISTS(SELECT 1 FROM agent_door_audit a JOIN agent_door_relay relay ON relay.decision_id=a.id
  JOIN agent_door_agents agent ON agent.id=a.agent JOIN agent_door_state s ON s.id=1 JOIN bs_settings b ON b.singleton=1
  WHERE a.id=? AND agent.id=? AND agent.sponsor=? AND agent.revoked=0
  AND json_extract(a.row,'$.sponsor.id')=agent.sponsor AND json_extract(a.row,'$.consent')=?
  AND (json_extract(a.row,'$.tool')='uptime.checks.run' OR EXISTS(
   SELECT 1 FROM uptime_member_roles WHERE operator_id=agent.sponsor AND role IN ('owner','admin')))
  AND json_extract(a.row,'$.client_id') IS ? AND relay.business=json_extract(b.document,'$.business')
  AND relay.business=json_extract(s.envelope,'$.business') AND json_extract(s.envelope,'$.iss')=?
  AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.aud')=?
  AND b.stopped=0 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
  AND json_extract(s.envelope,'$.exp')>unixepoch()
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=agent.id)
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(a.row,'$.consent'))
  ${revision})`,
  params:[who.operationId??null,who.agent.id,who.person.id,who.consent??null,who.clientId??null,
   env.RER_OWNER_CLAIM_ISSUER??null,env.RER_OWNER_CLAIM_INSTALLATION_ID??null,env.UPTIME_ORIGIN??null,
   ...(dispatch?.revision===undefined?[]:[dispatch.revision])]}
}

export function monitorDatabase(env:Bindings,ctx:ToolContext,access:Parameters<typeof authorizedDatabase>[1],definition:any,extra:D1PreparedStatement[]=[]){
 if(definition.type!=='flow')return authorizedDatabase(env,access,()=>extra)
 const fence=flowAdmission(env,ctx,ctx.continuationItemId?{}:undefined)
 return authorizedDatabase(env,access,()=>[...extra,mutationGuard(env,fence.sql,fence.params)])
}
