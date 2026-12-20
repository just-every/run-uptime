import type {Scope} from '../access.server.ts'
export type Resources={mode:'workspace'|'selection';monitorIds:string[];tags:string[]}
export type CredentialAuthority={kind:'credential';installer?:{monitor:string; kids:string[]; installation:string; issuer:string};id:string;namespace:string;tokenId:string;workspaceId:string;issuerId:string;issuerVersion:number;issuerRole:string;roleRevision:number;revision:number;resources:Resources;environment:string|null;tokenScopes:string[];requiredScope:string;scopes:Scope[];role:'read-only';action:string;monitorIds:string[]}
export type CredentialEnvironment={DB:D1Database;readCredential?:CredentialAuthority}
export class CredentialError extends Error {status:number;constructor(status:number,message:string){super(message);this.status=status}}
export const credentialLimit=60
export const incidentNoteScope='incidents:note'
export function noteResponderTarget(resources:Resources){
 return resources.mode==='selection'&&resources.monitorIds.length===1&&!resources.tags.length?resources.monitorIds[0]:null
}
// A durable live ceiling, shared by allowed-use admission and later mutation fences.
export function credentialFence(authority:CredentialAuthority){
 const installer=authority.installer
 // Keep the two independently indexed predicates shallow. D1 also embeds
 // this fence inside the incident actor guard at commit.
 const binding=installer?` AND EXISTS(SELECT 1 FROM agent_door_installer_grants i
 JOIN uptime_credential_grants g ON g.installer_id=i.id JOIN integration_tokens t ON t.namespace=g.namespace
 JOIN agent_door_agents a ON a.id=i.agent JOIN oa_bootstrap b ON b.claim_id=i.sponsor AND b.singleton=1
 WHERE (g.id,i.id,g.installer_installation,g.installer_issuer)=(?,?,?,?)
 AND g.resources=json_object('mode','selection','monitorIds',json_array(?),'tags',json_array())
 AND (i.token_hash,i.sponsor,i.job,i.scopes,i.expires_at)=(t.token_hash,g.issuer_id,'incident-note',json_array('incidents:note'),t.expires_at)
 AND (a.revoked,a.sponsor,g.issuer_role)=(0,i.sponsor,'owner') AND i.revoked_at IS NULL
 AND i.kid IN (SELECT value FROM json_each(?))
 AND NOT EXISTS(SELECT 1 FROM uptime_member_scopes WHERE operator_id=g.issuer_id))`:''
 return {sql:`EXISTS(SELECT 1 FROM uptime_credential_grants g JOIN uptime_credential_workspace w ON w.id=g.workspace_id AND w.singleton=1
 JOIN integration_tokens t ON t.namespace=g.namespace JOIN oa_operators o ON o.id=g.issuer_id JOIN uptime_member_roles r ON r.operator_id=o.id
 WHERE (g.id,g.namespace,g.workspace_id,g.revision,t.id)=(?,?,?,?,?) AND ? IN(SELECT value FROM json_each(t.scopes))
 AND g.environment IS ? AND t.revoked_at IS NULL AND t.expires_at>(CAST(strftime('%s','now') AS INTEGER)*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))
 AND (o.status,o.version,o.role,r.base_version,r.base_role,r.role,r.revision)=('active',?,?,o.version,o.role,g.issuer_role,?)
 AND (o.version,o.role,r.revision)=(g.issuer_version,g.issuer_role,g.role_revision) AND g.installer_id IS ${installer?'g.id':'NULL'})${binding}`,
 params:[authority.id,authority.namespace,authority.workspaceId,authority.revision,authority.tokenId,authority.requiredScope,authority.environment,
 authority.issuerVersion,authority.issuerRole,authority.roleRevision,
 ...(installer?[authority.id,authority.id,installer.installation,installer.issuer,installer.monitor,JSON.stringify(installer.kids)]:[])]}
}
// Alias is a source-code identifier, never request input. Selection=[] stays empty.
export const memberMonitorScope=(alias:string)=>`NOT EXISTS(SELECT 1 FROM uptime_member_scopes s WHERE s.operator_id=? GROUP BY s.kind HAVING MAX(CASE WHEN s.kind='service' AND s.value=json_extract(${alias}.definition,'$.service') OR s.kind='team' AND s.value=json_extract(${alias}.definition,'$.group') THEN 1 ELSE 0 END)=0)`
export function credentialMonitorFilter(env:CredentialEnvironment,alias='monitors'){
 const a=env.readCredential;if(!a)return {sql:'1',params:[] as (string|number)[]}
 const live=credentialFence(a),r=a.resources,conditions:string[]=[],values:string[]=[]
 if(r.mode==='selection'){
  if(r.monitorIds.length){conditions.push(`${alias}.id IN(SELECT value FROM json_each(?))`);values.push(JSON.stringify(r.monitorIds))}
  if(r.tags.length){conditions.push(`EXISTS(SELECT 1 FROM json_each(json_extract(${alias}.definition,'$.tags')) mt WHERE mt.value IN(SELECT value FROM json_each(?)))`);values.push(JSON.stringify(r.tags))}
  if(!conditions.length)conditions.push('0')
 }
 return {sql:`${live.sql} AND (${conditions.join(' AND ')||'1'}) AND ${memberMonitorScope(alias)}`,params:[...live.params,...values,a.issuerId]}
}
export function monitoringCapability(request:Request){const p=new URL(request.url).pathname;return ['GET','HEAD'].includes(request.method)&&(/^\/api\/v1\/(?:monitors|uptime|incidents|metrics|services\/report)$/.test(p)||/^\/api\/v1\/monitors\/[^/]+(?:\/(?:uptime|report|response-times))?$/.test(p)||/^\/api\/v1\/incidents\/[^/]+$/.test(p))}
