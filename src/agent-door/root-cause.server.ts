import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {rootCause} from '../domain/incident-work/actions.server.ts'
import {findIncident,IncidentWorkError} from '../domain/incident-work/common.server.ts'
import {authority} from './authority.server.ts'

type Input={id:string;version:number;category_id:string|null;text:string}

/** Its own version, so recording a cause does not collide with an acknowledgment or a new owner. */
export async function rootCauseVersion(env:Bindings,id:string){
 return (await env.DB.prepare('SELECT root_version FROM incident_work WHERE incident_id=?').bind(id).first<{root_version:number}>())?.root_version??0
}
export async function rootCauseAccess(env:Bindings,ctx:ToolContext,id:string){
 const access=await authority(env,ctx,'respond',[(await findIncident(env,id)).monitor_id])
 if(access.kind==='credential')throw new ToolRefusal('insufficient_scope')
 return access
}
export async function setRootCause(env:Bindings,ctx:ToolContext,{id,version,category_id,text}:Input){
 const access=await rootCauseAccess(env,ctx,id)
 const editor={id:ctx.person.id,displayName:ctx.person.name,access,preparedBy:ctx.actor,approvers:ctx.approvers.map(person=>({...person}))}
 try{
  const saved=await rootCause({...env,DB:authorizedDatabase(env,access)},id,{version,categoryId:category_id,text},editor)
  ctx.emit('incident.updated',`uptime://incidents/${id}`)
  return {id,rootCause:{version:saved.version,categoryId:category_id,text}}
 }catch(error){
  // These messages are written for the person who fills in the same field.
  if(error instanceof IncidentWorkError&&error.status===400)throw new ToolRefusal('native_operation_refused',error.message,{reason:error.message})
  throw error
 }
}
