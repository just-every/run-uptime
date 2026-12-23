import {ToolRefusal} from './refusal.server.ts'
import type {ToolContext} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {proposeWatcher,readWatcher,watcherAddress} from '../domain/outside-watcher.server.ts'
import {InputError} from '../domain/request-boundary.ts'
import {authority} from './authority.server.ts'

// uptime.watcher.read and uptime.watcher.propose: whether somebody outside notices when Uptime itself stops. The agent names an
// address; Uptime calls it only after the owner said yes in Settings with a second factor. Answers hold host names, never an address.
export const proposeWatcherInput={type:'object' as const,properties:{
 address:{type:'string',minLength:9,maxLength:2048,description:'The public https:// address that a heartbeat service outside Uptime gave you.'},
},required:['address'],additionalProperties:false}
const allowed=(env:Bindings,c:ToolContext)=>authority(env,c,'secret_write',[],undefined,true)
const handoff=(c:ToolContext)=>new URL('/app/settings/alerts#outside-watcher',c.origin).href
const confirm='Ask the owner to open Settings › Alerts, When Uptime itself stops, and choose Use it. That needs their second factor. Uptime does not call the address before then.'

export async function watcherRead(env:Bindings,c:ToolContext){
 await allowed(env,c);const view=await readWatcher(env)
 return {...view,...(view.proposed?{handoff:handoff(c),next:confirm}:view.state==='missing'?{next:'Create a check for Uptime at a heartbeat service that runs elsewhere, with a grace of at least 20 minutes, and propose its address with uptime.watcher.propose.'}:{})}
}
export async function watcherPropose(env:Bindings,a:any,c:ToolContext){
 const access=await allowed(env,c)
 try{
  const {saved}=await proposeWatcher({...env,DB:authorizedDatabase(env,access)},a.address)
  return {...await readWatcher(env),...(saved?{handoff:handoff(c),next:confirm}:{next:'Uptime already calls this address.'})}
 }catch(error){if(error instanceof InputError)throw new ToolRefusal('invalid_address',undefined,{reason:error.message});throw error}
}
export async function watcherProposeSummary(env:Bindings,a:any){
 let host='an address';try{host=new URL(watcherAddress(a.address,env.UPTIME_ORIGIN)).hostname}catch{/* The call itself refuses it with a reason. */}
 return {target:{name:'When Uptime itself stops'},items:['Propose the outside service that notices when Uptime itself stops. Uptime does not call it until the owner says yes','Service: '+host]}
}
export const watcherAuthority=allowed
