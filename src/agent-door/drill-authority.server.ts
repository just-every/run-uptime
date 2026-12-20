import type {ToolContext} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
// @ts-ignore Canonical deployment endpoint shared with setup.
import {oncallHandoffUrl} from '../domain/oncall-handoff-url.mjs'

const liveBusiness=`s.local_paused=0 AND b.stopped=0 AND json_extract(s.envelope,'$.paused')=0
 AND json_extract(s.envelope,'$.exp')>unixepoch()
 AND json_extract(s.envelope,'$.business')=json_extract(b.document,'$.business')
 AND json_extract(s.envelope,'$.iss')=? AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.aud')=?`
const installation=(env:Bindings)=>[env.RER_OWNER_CLAIM_ISSUER??null,env.RER_OWNER_CLAIM_INSTALLATION_ID??null,env.UPTIME_ORIGIN??null]
const liveAgent=`native.revoked=0 AND o.status='active' AND o.role='owner'
 AND role.base_role=o.role AND role.base_version=o.version AND role.role='owner'
 AND NOT EXISTS(SELECT 1 FROM uptime_member_scopes WHERE operator_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=native.id)`
const principals=`JOIN oa_operators o ON o.id=native.sponsor JOIN uptime_member_roles role ON role.operator_id=o.id
 JOIN agent_door_state s ON s.id=1 JOIN bs_settings b ON b.singleton=1`
const admissions=`FROM agent_door_audit a JOIN agent_door_relay relay ON relay.decision_id=a.id
 JOIN agent_door_agents native ON native.id=a.agent ${principals}`
// Keep the independent policy and role predicates grouped within D1's expression-depth limit.
const liveAdmission=`(${liveBusiness}) AND (${liveAgent}) AND relay.business=json_extract(s.envelope,'$.business')
 AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision')
 AND json_extract(a.row,'$.sponsor.id')=o.id AND json_extract(a.row,'$.consent') IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(a.row,'$.consent'))`

export function drillReadFence(env:Bindings,ctx:ToolContext){
 return {sql:`EXISTS(SELECT 1 FROM agent_door_agents native ${principals} WHERE ${liveBusiness} AND ${liveAgent}
  AND native.id=? AND native.sponsor=? AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?))`,
  params:[...installation(env),ctx.agent.id,ctx.person.id,ctx.consent??null]}
}

export function drillWriteFence(env:Bindings,ctx:ToolContext,tool:string,id:string){
 return {sql:`EXISTS(SELECT 1 ${admissions} WHERE ${liveAdmission} AND a.id=? AND a.agent=? AND o.id=?
  AND json_extract(a.row,'$.client_id')=? AND json_extract(a.row,'$.consent')=?
  AND json_extract(a.row,'$.tool')=? AND json_extract(a.row,'$.resource.id')=?)`,
  params:[...installation(env),ctx.operationId,ctx.agent.id,ctx.person.id,ctx.clientId??null,ctx.consent??null,tool,id]}
}

// A bind admission authorizes a single child of one immutable parent credential.
// Check both alongside current policy and creator ownership at dispatch.
export function drillDeliveryFence(env:Bindings,monitorId:string){
 const handoff=oncallHandoffUrl(env.ONCALL_HANDOFF_URL)
 return {sql:`EXISTS(SELECT 1 ${admissions}
  JOIN uptime_monitor_drills drill ON drill.bind_decision_id=a.id
  JOIN uptime_agent_disposable_monitors grantRow ON grantRow.monitor_id=drill.monitor_id AND grantRow.operator_id=o.id
  JOIN checking_monitors m ON m.id=grantRow.monitor_id
  JOIN notification_destinations parent ON parent.credential_id=drill.parent_credential_id
  JOIN notification_credentials c ON c.id=parent.credential_id AND c.destination_id=parent.id
  WHERE (${liveAdmission}) AND (drill.monitor_id=? AND drill.route_id IS NOT NULL AND drill.origin=?)
  AND json_extract(a.row,'$.tool')='uptime.drills.bind' AND json_extract(a.row,'$.resource.id')=m.id
  AND (json_extract(a.row,'$.outcome')='done' OR
   EXISTS(SELECT 1 FROM agent_door_audit execution WHERE json_extract(execution.row,'$.decision_id')=a.id
    AND json_extract(execution.row,'$.outcome')='done' AND json_extract(execution.row,'$.tool')='uptime.drills.bind'))
  AND json_extract(m.definition,'$.enabled')=1
  AND EXISTS(SELECT 1 FROM uptime_agent_revisions revision
   WHERE revision.monitor_id=m.id AND revision.revision=m.revision
   AND json_extract(revision.principal,'$.person.id')=o.id AND json_extract(revision.principal,'$.agent.id')=a.agent
   AND json_extract(revision.principal,'$.consent')=json_extract(a.row,'$.consent')
   AND json_extract(revision.principal,'$.clientId')=json_extract(a.row,'$.client_id'))
  AND (parent.deleted_at IS NULL AND parent.enabled=1 AND parent.kind='webhook')
  AND (c.retired_at IS NULL AND c.unavailable_at IS NULL AND c.ciphertext IS NOT NULL)
  AND json_extract(parent.webhook_template,'$.mode')='oncall'
  AND json_extract(parent.webhook_template,'$.template.source')=?
  AND json_extract(parent.webhook_template,'$.template.service')=drill.service
  AND json_extract(parent.webhook_template,'$.template.environment')=drill.environment)`,
  params:[...installation(env),monitorId,handoff?.origin??null,handoff?.pathname.slice('/api/ingress/'.length)??null]}
}
