import {ToolRefusal,type ToolContext} from '../base/modules/agent-door/index.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {agentActorRef} from '../domain/agent-actor.ts'
import {get,save,type Bindings} from '../domain/control.server.ts'
import {DisposableInUse} from '../domain/disposable-cleanup.server.ts'
import {erase} from '../domain/erasure.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {authority,unavailable} from './authority.server.ts'
import {monitorRead} from './reads.server.ts'
import {delegation} from './work.server.ts'

const actor=(ctx:ToolContext)=>({kind:'feature' as const,ref:agentActorRef(ctx.agent.id),delegation:delegation(ctx)})
async function creatorBinding(env:Bindings,ctx:ToolContext){
 if(!ctx.consent||!env.RER_OWNER_CLAIM_INSTALLATION_ID||!env.RER_OWNER_CLAIM_ISSUER)throw new ToolRefusal('native_permission_required')
 return sha(JSON.stringify([env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,ctx.origin,ctx.person.id,ctx.agent.id,ctx.clientId,ctx.consent]))
}

export async function createDisposable(env:Bindings,ctx:ToolContext,definition:Record<string,unknown>){
 const access=await authority(env,ctx,'owner',[],definition,true)
 const binding=await creatorBinding(env,ctx)
 const db=authorizedDatabase(env,access)
 const monitor=await save({...env,DB:db},{...definition,type:'http',network:'public',enabled:false},undefined,actor(ctx),undefined,{operatorId:ctx.person.id,binding})
 ctx.emit('monitor.created',`uptime://monitors/${monitor!.id}`)
 return monitorRead(env,ctx,monitor!.id)
}

export async function disposableSelection(env:Bindings,ctx:ToolContext,id:string){
 const access=await authority(env,ctx,'owner',[id],undefined,true)
 const binding=await creatorBinding(env,ctx)
 const owned=await env.DB.prepare('SELECT 1 FROM uptime_agent_disposable_monitors WHERE monitor_id=? AND operator_id=? AND creator_binding=?').bind(id,ctx.person.id,binding).first()
 if(!owned)throw unavailable()
 return {access,binding}
}

const receiptBinding=(binding:string,id:string,version:number)=>sha(JSON.stringify([binding,id,version]))

export async function admitDisposableReplay(env:Bindings,ctx:ToolContext,id:string,version:number){
 await authority(env,ctx,'owner',[],undefined,true)
 const replay=await receiptBinding(await creatorBinding(env,ctx),id,version)
 const receipt=await env.DB.prepare('SELECT 1 FROM uptime_agent_disposable_receipts WHERE replay_binding=? AND operator_id=?').bind(replay,ctx.person.id).first()
 if(!receipt)throw unavailable()
}

export async function dispose(env:Bindings,ctx:ToolContext,id:string,version:number){
 const {access,binding}=await disposableSelection(env,ctx,id)
 const monitor=await get(env,id)
 if(!monitor)throw unavailable()
 if(monitor.revision!==version)throw new ToolRefusal('revision_conflict')
 if(monitor.definition.enabled)throw new ToolRefusal('pause_required')
 try{
  const replayBinding=await receiptBinding(binding,id,version)
  const result=await erase({...env,DB:authorizedDatabase(env,access)},'monitor',id,actor(ctx),monitor.definition.name,{version,binding,operatorId:ctx.person.id,replayBinding})
  ctx.emit('monitor.erased',`uptime://erasures/${result.receipt.id}`)
  return {id,removed:true,receiptId:result.receipt.id}
 }catch(error){
  if(error instanceof DisposableInUse)throw new ToolRefusal('disposable_in_use',error.message)
  throw error
 }
}
