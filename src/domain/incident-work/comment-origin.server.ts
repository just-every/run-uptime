import type {Bindings} from '../control.server.ts'
import {sha256} from '../../base/modules/integrations/core/crypto.ts'

export type CommentIdentity={agentId:string;principalId:string;clientId:string|null;idempotencyKey:string}
export type CommentOrigin=CommentIdentity&{operationId:string;textHash:string}

export async function commentOrigin(identity:CommentIdentity,operationId:string,text:string):Promise<CommentOrigin>{
 return {...identity,operationId,textHash:await sha256(text)}
}

export async function savedAgentComment(env:Bindings,{agentId,idempotencyKey}:CommentIdentity){
 return env.DB.prepare(`SELECT id,incident_id,agent_origin FROM incident_comments WHERE agent_origin IS NOT NULL
  AND json_extract(agent_origin,'$.agentId')=? AND json_extract(agent_origin,'$.idempotencyKey')=?`)
  .bind(agentId,idempotencyKey).first<{id:string;incident_id:string;agent_origin:string}>()
}

export function projectedCommentOrigin(serialized:string):CommentIdentity{
 const {agentId,principalId,clientId,idempotencyKey}:CommentOrigin=JSON.parse(serialized)
 return {agentId,principalId,clientId,idempotencyKey}
}
