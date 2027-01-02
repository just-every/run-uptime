import type {AgentArtifactMap} from '../base/modules/agent-door/index.ts'

// Bind values to exact native monitor/destination/operator ids, linked child
// ids and an operator's exact email, never a common display name or caller SQL.
// agent_door_state is retired, not matched: the erased operator's policy references
// (operatorPolicyRefs) become the erasure marker in the unsigned local policy and its stored copies.
// This inventory describes custody. Uptime's native erasure transaction remains
// authoritative for product deletion and its deliberate audit/history retention;
// declaring a match does not authorize deleting retained decision evidence.
// A text subject value (the operator's id or exact email) selects a record only where it stands as a whole token in a decoded
// string value, never as a bare substring (erasing al@example.com must leave sal@example.com's records alone; Base 0.2.101) and
// never as the `person:<id>` policy reference that every decision's policy evidence carries (the recipe in agent-door ADOPTING).
// JSON keys and numbers are not mentions. A period ends a sentence only when its outward neighbour cannot continue an identifier.
const strictTokenCharacter="'[A-Za-z0-9_@.+/:-]'",separatorTokenCharacter="'[A-Za-z0-9_@.+-]'",minimumSeparatorLength=8
const textValue='CAST(subject.value AS TEXT)'
const tokenCharacter=`CASE WHEN length(${textValue})<${minimumSeparatorLength} AND instr(${textValue},'@')=0 THEN ${strictTokenCharacter} ELSE ${separatorTokenCharacter} END`
const boundary=(position:string,outward:number)=>{
 const char=`substr(text,${position},1)`,next=`substr(text,(${position})+(${outward}),1)`
 return `(${char} NOT GLOB token OR (${char}='.' AND ${next} NOT GLOB token))`
}
// Dispatch keys join fields with NUL. SQLite instr can see a match beyond it, but substr
// cannot check its neighbours there. Search each field separately, leaving the stored key intact.
const textValues=(column:string)=>{
 const original=`CASE WHEN json_valid(${column}) THEN ${column} ELSE json_quote(${column}) END`
 if(column!=='agent_door_calls.key')return original
 // Protect literal backslashes before splitting the NUL escapes emitted by json_quote.
 const fields=String.raw`'['||replace(replace(json_quote(${column}),'\\','\u005c'),'\u0000','","')||']'`
 return `CASE WHEN instr(${column},char(0))>0 THEN ${fields} ELSE ${original} END`
}
const textMention=(column:string)=>`EXISTS(
 WITH RECURSIVE hits(text,source,pos,token) AS (
  SELECT content.value,${textValue},instr(content.value,${textValue}),(${tokenCharacter})
  FROM json_tree(${textValues(column)}) content
  WHERE content.type='text' AND instr(content.value,${textValue})>0
  UNION ALL
  SELECT text,source,pos+instr(substr(text,pos+1),source),token FROM hits
  WHERE pos>0 AND instr(substr(text,pos+1),source)>0
 )
 SELECT 1 FROM hits WHERE pos>0
  AND ${boundary('pos-1',-1)}
  AND ${boundary('pos+length(source)',1)}
  AND NOT (pos>7 AND substr(text,pos-7,7)='person:')
)`
const mentions=(table:string,columns:string[])=>`EXISTS(SELECT 1 FROM json_each(?1) subject WHERE subject.type='text' AND length(subject.value)>0 AND (${columns.map(column=>textMention(`${table}.${column}`)).join(' OR ')}))`
const calls=mentions('agent_door_calls',['key','outcome']),approvals=mentions('agent_door_approvals',['saved','approvals','result']),reviews=mentions('agent_door_reviews',['saved','marked_by']),audits=mentions('agent_door_audit',['row','evidence'])
const decisions=`SELECT decision_id FROM agent_door_calls WHERE ${calls} UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_approvals WHERE ${approvals} UNION SELECT json_extract(saved,'$.decision_id') FROM agent_door_reviews WHERE ${reviews} UNION SELECT id FROM agent_door_audit WHERE ${audits}`
const match=(sql:string)=>({sql,params:['values']})
export const uptimeAgentArtifacts:AgentArtifactMap={artifacts:[
 {table:'agent_door_access_revocations',columns:['issuer','origin','business','installation_id','token_id','token_exp'],unrelated:'Token denial metadata has no person or monitor reference. Keep it through erasure until the grant expires.'},
 {table:'agent_door_relay',columns:['sequence','decision_id','business'],unrelated:'Value-free decision ids and installation Business id only; current projections come from the erasure-aware audit.'},
 {table:'agent_door_installer_grants',columns:['id','token_hash','request_jti','kid','agent','agent_name','job','scopes','sponsor','issued_at','expires_at','revoked_at','revoked_by','revoked_person'],unrelated:'Native operator erasure deletes installer grants and the agent keys that person made in the same edition transaction.'},
 {table:'agent_door_standing_approvals',columns:['id','business','installation','owner','native_owner','surface','rule','classes','granted_at','granted_by_approval','revoked_at','revoked_by'],unrelated:'Uptime offers no lasting yes to a tool. The one row kept here is the owner\u2019s choice to turn imports off, which names no person.'},
 {table:'agent_door_state',columns:['id','envelope','local_document','local_revision','local_paused','decision_lock','decision_until'],retire:{refs:'policyRefs'}},
 {table:'agent_door_agents',columns:['id','name','specialist','sponsor','sponsor_name','revoked','window','requests','tombstone'],match:match(mentions('agent_door_agents',['sponsor']))},
 {table:'agent_door_calls',columns:['agent','key','digest','decision_id','created_at','state','outcome','expires_at'],match:match(`decision_id IN (${decisions})`)},
 {table:'agent_door_audit',columns:['sequence','id','at','agent','classes','row','evidence'],match:match(`id IN (${decisions}) OR json_extract(row,'$.decision_id') IN (${decisions}) OR json_extract(row,'$.replay_of') IN (${decisions})`)},
 {table:'agent_door_approvals',columns:['id','state','saved','approvals','result','version'],match:match(`json_extract(saved,'$.decision_id') IN (${decisions}) OR ${approvals}`)},
 {table:'agent_door_reviews',columns:['id','state','saved','marked_by','marked_at','version'],match:match(`json_extract(saved,'$.decision_id') IN (${decisions}) OR ${reviews}`)},
 {table:'agent_door_events',columns:['sequence','id','uri','event'],match:match(`${mentions('agent_door_events',['uri','event'])} OR json_extract(event,'$.decision_id') IN (${decisions})`)},
 {table:'agent_door_usage',columns:['decision_id','at','seed','specialist','agent','classes'],match:match(`decision_id IN (${decisions}) OR ${mentions('agent_door_usage',['classes'])}`)},
 {table:'agent_door_retired_refs',columns:['digest','marker'],unrelated:'Value-free suppression digests and erasure markers preserve retirement across restore.'},
 {table:'agent_door_replay_aliases',columns:['agent','alias','call_id','tombstone'],unrelated:'Installation-private value-free replay aliases; fixed call expiry, excluded from export and restore.'},
]}
// This is an external custody declaration, not a provider or outbound sender.
// The relay stays pull-only and dark without the existing owner-claim trust.
export const businessDecisionCustody={
 store:'Business-held decision projections',
 contents:'Bounded public decision fields only; no native arguments, personal summaries or replay aliases.',
 purge:'Tombstone pulls redact projections; stop, unpairing, authority loss, unsupported route, cursor rewind or 30 days without a successful pull purges the installation copy.',
} as const
