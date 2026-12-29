import {verifyJws} from '../base/modules/agent-door/credentials.ts'
import {operationKey} from '../base/modules/agent-door/operation.ts'
import {SHORT_BEARER_SECONDS,IAT_SKEW_SECONDS} from '../base/modules/agent-door/bearer-lifetime.ts'
import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import type {SavedPrincipal} from './work.server.ts'

// Keep the original Business, sponsor and consent attached to delegated work. Base
// decides policy. This fence rejects a stop or replacement before native commit.
// Each dispatch has its own policy decision, independent of the saved revision.
export function monitorAdmission(env:Bindings,who:SavedPrincipal|ToolContext,flow:boolean,dispatch?:{item:string}|{revision:number|null}){
 const revision=!dispatch?"AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision')":
  'item' in dispatch?`AND EXISTS(SELECT 1 FROM agent_door_calls c JOIN agent_door_audit d ON d.id=c.decision_id
   WHERE c.agent=a.agent AND c.key=? AND json_extract(d.row,'$.operation_id')=a.id
   AND json_extract(d.row,'$.revision')=json_extract(s.envelope,'$.revision'))`:
  "AND json_extract(s.envelope,'$.revision')=?"
 return {sql:`EXISTS(SELECT 1 FROM agent_door_audit a JOIN agent_door_relay relay ON relay.decision_id=a.id
  JOIN agent_door_agents agent ON agent.id=a.agent JOIN agent_door_state s ON s.id=1 JOIN bs_settings b ON b.singleton=1
  WHERE a.id=? AND agent.id=? AND agent.sponsor=? AND agent.revoked=0
  AND json_extract(a.row,'$.sponsor.id')=agent.sponsor AND json_extract(a.row,'$.consent')=?
  AND (?=0 OR json_extract(a.row,'$.tool')='uptime.checks.run' OR EXISTS(
   SELECT 1 FROM uptime_member_roles WHERE operator_id=agent.sponsor AND role IN ('owner','admin')))
  AND json_extract(a.row,'$.client_id') IS ? AND relay.business=json_extract(b.document,'$.business')
  AND relay.business=json_extract(s.envelope,'$.business') AND json_extract(s.envelope,'$.iss')=?
  AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.aud')=?
  AND b.stopped=0 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
  AND json_extract(s.envelope,'$.exp')>unixepoch()
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=agent.id)
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=json_extract(a.row,'$.consent'))
  ${revision})`,
  params:[who.operationId??null,who.agent.id,who.person.id,who.consent??null,Number(flow),who.clientId??null,
   env.RER_OWNER_CLAIM_ISSUER??null,env.RER_OWNER_CLAIM_INSTALLATION_ID??null,env.UPTIME_ORIGIN??null,
   ...(dispatch?['item' in dispatch?operationKey(who.operationId!,'uptime.checks.dispatch',who.idempotencyKey!,dispatch.item):dispatch.revision]:[])]}
}

// Base authenticates the call. Its ToolContext omits token identity. Recover
// only the signed fields needed for a further refusal at immediate MCP commit.
// Approval execution and scheduled work have their own admission, no bearer.
async function bearerGuard(env:Bindings,request:Request){
 const bearer=request.headers.get('authorization')?.match(/^Bearer[ \t]+(\S+)$/i)?.[1]
 const claims=bearer&&env.RER_OWNER_CLAIM_PUBLIC_KEYS?await verifyJws(bearer,'at+jwt',JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS)):null
 if(!claims||typeof claims.jti!=='string'||typeof claims.iat!=='number'||typeof claims.exp!=='number')throw new ToolRefusal('unauthenticated')
 const long=claims.exp-claims.iat>SHORT_BEARER_SECONDS
 return mutationGuard(env,`EXISTS(SELECT 1 FROM agent_door_state s WHERE s.id=1
  AND json_extract(s.envelope,'$.business')=? AND unixepoch('subsec')<?
  AND (?=0 OR coalesce((SELECT unixepoch(json_extract(event,'$.at')) FROM agent_door_events
    WHERE uri=?||'/agents/policy/'||json_extract(s.envelope,'$.seq') ORDER BY sequence LIMIT 1),json_extract(s.envelope,'$.iat'))+?<?)
  AND NOT EXISTS(SELECT 1 FROM agent_door_access_revocations
   WHERE issuer=? AND origin=? AND business=? AND installation_id=? AND token_id=? AND token_exp=?))`,
  [claims.business,claims.exp,Number(long),env.UPTIME_ORIGIN,IAT_SKEW_SECONDS,Math.floor(claims.iat),
   env.RER_OWNER_CLAIM_ISSUER,env.UPTIME_ORIGIN,claims.business,env.RER_OWNER_CLAIM_INSTALLATION_ID,claims.jti,claims.exp])
}

export async function monitorDatabase(env:Bindings,mcp:Request|undefined,ctx:ToolContext,access:Parameters<typeof authorizedDatabase>[1],definition:any,extra:D1PreparedStatement[]=[],oneReceipt=false){
 const flow=definition.type==='flow'
 // A key made in Uptime carries no Business consent. It saves ordinary monitors under the native fence alone.
 if(!ctx.consent){
  if(flow)throw new ToolRefusal('business_link_required')
  return authorizedDatabase(env,access,()=>extra,[],oneReceipt)
 }
 const checks=mcp?[await bearerGuard(env,mcp)]:[]
 const fence=monitorAdmission(env,ctx,flow,ctx.continuationItemId?{item:ctx.continuationItemId}:undefined)
 return authorizedDatabase(env,access,()=>extra,[...checks,mutationGuard(env,fence.sql,fence.params)],oneReceipt)
}
