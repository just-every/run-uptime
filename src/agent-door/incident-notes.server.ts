import type {Bindings} from '../domain/control.server.ts'
import {get} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {addComment,changeComment} from '../domain/incident-work/comments.server.ts'
import {findIncident,IncidentWorkError} from '../domain/incident-work/common.server.ts'
import {commentOrigin,savedAgentComment,type CommentOrigin} from '../domain/incident-work/comment-origin.server.ts'
import type {ToolContext,ClassAndFacts,JsonSchemaObject} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import {authority} from './authority.server.ts'

const id={type:'string',minLength:1,maxLength:512}
// Preserve the original add request. Explicit edit and delete variants keep
// narrative text and caller claims from selecting the operation.
export const incidentNoteSchema:JsonSchemaObject={type:'object',properties:{
 id,text:{type:'string',minLength:1,maxLength:5000},action:{enum:['edit','delete']},comment_id:id,version:{type:'integer',minimum:1},
},required:['id'],additionalProperties:false,oneOf:[
 {required:['text'],not:{anyOf:[{required:['action']},{required:['comment_id']},{required:['version']}]}},
 {properties:{action:{const:'delete'}},required:['action','comment_id','version'],not:{required:['text']}},
 {properties:{action:{const:'edit'}},required:['action','comment_id','version','text']},
]}

export function incidentNotes(env:Bindings){
 async function current(a:Record<string,any>,c:ToolContext,completed=false,checkVersion=true){
  const incident=await findIncident(env,a.id),access=await authority(env,c,a.action?'respond':'incident_note_add',[incident.monitor_id])
  if(!a.action)return {incident,access,comment:null}
  const comment=await env.DB.prepare('SELECT id,author_id,version,deleted_at FROM incident_comments WHERE id=? AND incident_id=? AND monitor_id=?').bind(a.comment_id,a.id,incident.monitor_id).first<{id:string;author_id:string;version:number;deleted_at:number|null}>()
  if(!comment||comment.deleted_at!==null&&(a.action==='edit'||!completed))throw new ToolRefusal('not_found',undefined,{reason:'This incident has no such comment, or it was deleted. Use a comment ID from uptime.incidents.read.'})
  if(comment.author_id!==c.person.id&&!['owner','admin'].includes(access.role))throw new ToolRefusal('native_permission_required')
  if(checkVersion&&!completed&&comment.version!==a.version)throw new ToolRefusal('revision_conflict')
  return {incident,access,comment}
 }
 async function origin(a:Record<string,any>,c:ToolContext){
  if(!c.idempotencyKey)throw new ToolRefusal('idempotency_key_required')
  return commentOrigin({agentId:c.agent.id,principalId:c.person.id,clientId:c.clientId??null,idempotencyKey:c.idempotencyKey},c.operationId,a.text)
 }
 async function replay(a:Record<string,any>,origin:CommentOrigin,retainedClaim=false){
  const saved=await savedAgentComment(env,origin)
  if(!saved)return null
  const prior:CommentOrigin=JSON.parse(saved.agent_origin)
  if(retainedClaim&&prior.operationId!==origin.operationId)return null
  if(saved.incident_id!==a.id||prior.principalId!==origin.principalId||prior.clientId!==origin.clientId||prior.textHash!==origin.textHash)throw new ToolRefusal('idempotency_conflict')
  return {incidentId:a.id,id:saved.id,version:1}
 }
 return {
  async classify(a:Record<string,unknown>,c:ToolContext,completed?:readonly ClassAndFacts[]):Promise<ClassAndFacts[]>{
   const {comment}=await current(a,c,Boolean(completed))
   // Exact-key replay retains the original facts after current native scope
   // and author or administrator checks, including deletion tombstones.
   if(completed)return [...completed]
   return [{class:'standard',facts:{measure:1}},...(a.action==='delete'&&comment?[{class:'destructive' as const,facts:{measure:1}}]:[])]
  },
  async run(a:Record<string,any>,c:ToolContext){
   const {access}=await current(a,c),native={...env,DB:authorizedDatabase(env,access)}
   const actor={id:c.person.id,displayName:c.person.name,access,preparedBy:c.actor,approvers:c.approvers.map(person=>({...person}))}
   if(!a.action){
    const source=await origin(a,c),prior=await replay(a,source)
    if(prior)return prior
    try{
     const result=await addComment(native,a.id,{text:a.text},actor,source)
     c.emit('incident.updated',`uptime://incidents/${a.id}`)
     return {incidentId:a.id,...result}
    }catch(error){
     if(error instanceof IncidentWorkError&&error.code==='incident_not_open')throw new ToolRefusal(error.code,error.message)
     throw error
    }
   }
   if(access.kind==='credential')throw new ToolRefusal('insufficient_scope')
   const result=a.action==='delete'
    ?await changeComment(native,a.id,a.comment_id,{version:a.version},{...actor,access},true)
    :await changeComment(native,a.id,a.comment_id,{text:a.text,version:a.version,mentions:[]},{...actor,access})
   c.emit('incident.updated',`uptime://incidents/${a.id}`)
   return {incidentId:a.id,...result}
  },
  async committedResult(a:Record<string,unknown>,c:ToolContext){
   return a.action?null:replay(a,await origin(a,c),true)
  },
  async revision(a:Record<string,unknown>,c:ToolContext){return (await current(a,c,false,false)).comment?.version??null},
  async summary(a:Record<string,any>){
   const incident=await findIncident(env,a.id),monitor=await get(env,incident.monitor_id)
   return {target:{id:a.id,name:'Incident for '+monitor?.definition.name},items:a.action==='delete'
    ?['Delete one internal comment and its edit history irreversibly','Comment: '+a.comment_id,'Expected comment version: '+a.version]
    :a.action==='edit'
    ?['Edit one internal comment and retain its edit history','Comment: '+a.comment_id,'Expected comment version: '+a.version,'Text: '+a.text]
    :['Add an internal incident note','Text: '+a.text]}
  },
 }
}
