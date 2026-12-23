import type {ClassAndFacts,ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authority} from './authority.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {lampIntakeDestination} from '../domain/lamp-destination.server.ts'
import {createDestination} from '../domain/notification-destinations.server.ts'
import type {AuditActor} from '../domain/audit.server.ts'

// uptime.destinations.connect_lamp: the company owner's Business agent joins Uptime's alerts to the company's own Lamp
// without the owner's second factor. The rule is the narrowest that covers the join: only the owner's own agent on the
// Business door, only a new webhook, only to a Lamp intake address on the origin the deploy names in LAMP_INTAKE_ORIGIN
// (setting that needs the hosting account), only in Uptime's default signed JSON. Any other URL, format, kind, change,
// rotate or erase keeps its step-up through uptime.destinations.update or the console.
export const connectLampInput={type:'object' as const,properties:{
 url:{type:'string',minLength:1,maxLength:2048,description:"The address Lamp's Connected tools › Uptime made (lamp.alerts.connect_uptime returns it)."},
 name:{type:'string',minLength:1,maxLength:100},enabled:{type:'boolean'},
},required:['url'],additionalProperties:false}

const lampOnly='Only the address Lamp made for Uptime, on the Lamp origin this deploy names (LAMP_INTAKE_ORIGIN), joins here; add any other destination in Settings › Alerts with a second factor.'
function destinationInput(a:any){return {name:typeof a.name==='string'?a.name:'Lamp',kind:'webhook',enabled:a.enabled!==false,url:a.url}}

async function ownersAgent(env:Bindings,c:ToolContext,a:any){
 if(c.door!=='mcp')throw new ToolRefusal('runner_protocol_required')
 const access=await authority(env,c,'secret_write',[],undefined,true)
 if(access.kind!=='agent'||access.role!=='owner'||access.nativeRole!=='owner')throw new ToolRefusal('owner_agent_required','Only the company owner\'s own agent joins Uptime to Lamp.')
 if(!lampIntakeDestination(env,destinationInput(a)))throw new ToolRefusal('lamp_address_required',lampOnly)
 return access
}

export async function connectLampClasses(env:Bindings,a:any,c:ToolContext):Promise<ClassAndFacts[]>{
 await ownersAgent(env,c,a)
 return [{class:'external',facts:{measure:1,counterparty:'internal'}},{class:'live',facts:{measure:1,service:'alert-delivery'}}]
}

// The saved summary names the Lamp origin only: the address's key stays in Uptime's sealed credential custody.
export async function connectLampSummary(a:any){
 const input=destinationInput(a);let origin='not a Lamp address'
 try{origin=new URL(input.url).origin}catch{}
 return {target:{name:input.name},items:["Join Uptime's alerts to the company's own Lamp",'Lamp origin: '+origin,'Destination name: '+input.name,'Enabled: '+input.enabled],recipients:['webhook destination: '+input.name]}
}

export async function connectLamp(env:Bindings,a:any,c:ToolContext,actor:AuditActor){
 const access=await ownersAgent(env,c,a)
 const result=await createDestination({...env,DB:authorizedDatabase(env,access)},destinationInput(a),{actor,action:'step_up_exempt_lamp'})
 c.emit('destination.created',`uptime://destinations/${result.id}`)
 // Lamp's address carries its own key; Uptime's signing secret is not needed there and never leaves the console.
 const {signingSecret,...safe}=result as any
 return safe
}
