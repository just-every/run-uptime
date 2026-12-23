import type {ClassAndFacts,ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authority} from './authority.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {createDestination,destinations} from '../domain/notification-destinations.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import {classifyStorage} from '../domain/storage-error.ts'

// uptime.destinations.connect_owner: the company owner's Business agent sends Uptime's alerts to the owner's own sign-in
// address. The console already saves that one address without a second factor (owner-alert-address.server.ts), because it
// gives nobody access they did not have. The caller never supplies an address, so nobody else can be named here.
export const connectOwnerInput={type:'object' as const,properties:{
 name:{type:'string',minLength:1,maxLength:100,description:'What Settings calls it. Defaults to Owner email.'},enabled:{type:'boolean'},
},required:[] as string[],additionalProperties:false}
// The answer names who is alerted. The door refuses an address sent here before anything runs.
const recipient="the owner's own sign-in address"
const nameOf=(a:any)=>typeof a.name==='string'?a.name:'Owner email'

async function ownersAgent(env:Bindings,c:ToolContext){
 if(c.door!=='mcp')throw new ToolRefusal('runner_protocol_required')
 const access=await authority(env,c,'secret_write',[],undefined,true)
 if(access.kind!=='agent'||access.role!=='owner'||access.nativeRole!=='owner')throw new ToolRefusal('owner_agent_required','Only the company owner\'s own agent sends alerts to the owner.')
 return access
}

export async function connectOwnerClasses(env:Bindings,c:ToolContext):Promise<ClassAndFacts[]>{
 await ownersAgent(env,c)
 return [{class:'external',facts:{measure:1,counterparty:'internal'}},{class:'live',facts:{measure:1,service:'alert-delivery'}}]
}

export async function connectOwnerSummary(a:any){
 return {target:{name:nameOf(a)},items:["Send Uptime's alerts to the owner's own sign-in address",'Destination name: '+nameOf(a),'Enabled: '+(a.enabled!==false)],recipients:[recipient]}
}

export async function connectOwner(env:Bindings,a:any,c:ToolContext){
 const access=await ownersAgent(env,c),active="SELECT email FROM oa_operators WHERE id=? AND role='owner' AND status='active'"
 const owner=await env.DB.prepare(active).bind(access.operatorId).first<{email:string}>()
 if(!owner)throw new ToolRefusal('sponsor_unavailable')
 const emails=(await destinations(env,{readOnly:true})).filter(row=>row.kind==='email')
 // One that is there stays as the owner left it, switched off included.
 const saved=emails.find(row=>row.address===owner.email)
 if(saved)return {id:saved.id,name:saved.name,kind:saved.kind,enabled:saved.enabled,recipient,existing:true}
 try{
  const made=await createDestination({...env,DB:authorizedDatabase(env,access)},{name:nameOf(a),kind:'email',enabled:a.enabled!==false,address:owner.email},undefined,
   mutationGuard(env,`EXISTS(${active} AND email=?) AND NOT EXISTS(SELECT 1 FROM notification_destinations
    WHERE kind='email' AND deleted_at IS NULL AND id NOT IN(SELECT value FROM json_each(?)))`,[access.operatorId,owner.email,JSON.stringify(emails.map(row=>row.id))]))
  c.emit('destination.created',`uptime://destinations/${made.id}`)
  return {id:made.id,name:made.name,kind:made.kind,enabled:made.enabled,recipient,existing:false}
 }catch(error){
  if(classifyStorage(error)?.class==='guard_conflict')throw new ToolRefusal('revision_conflict')
  throw error
 }
}
