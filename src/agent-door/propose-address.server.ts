import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {createDestination,destinations} from '../domain/notification-destinations.server.ts'
import {proposedPrefix} from '../domain/owner-alert-address.server.ts'
import {authority} from './authority.server.ts'

// uptime.destinations.propose: an agent names an email address that alerts should go to, and a person confirms it. The
// address is saved switched off, so nothing is sent to it. Only a signed-in person with a fresh second factor switches it
// on (confirmsProposal, owner-alert-address.server.ts), as adding any other address by hand asks for.
export const proposeInput={type:'object' as const,properties:{
 address:{type:'string',minLength:3,maxLength:320,description:'One email address, such as ops@example.com.'},
 name:{type:'string',minLength:1,maxLength:100,description:'What Settings calls it. Defaults to Proposed email.'},
},required:['address'],additionalProperties:false}
const nameOf=(a:any)=>typeof a.name==='string'?a.name:'Proposed email'
const confirm='Ask the owner to open Settings › Alerts, choose Edit on this destination, tick Enabled and save. That needs their second factor. Nothing is sent to it before then.'

export async function proposeAddress(env:Bindings,a:any,c:ToolContext){
 const access=await authority(env,c,'secret_write',[],undefined,true)
 const saved=(await destinations(env,{readOnly:true})).find(row=>row.kind==='email'&&row.address===a.address)
 const answer=(row:{id:string;name:string;enabled:boolean},existing:boolean)=>({id:row.id,name:row.name,kind:'email',enabled:row.enabled,existing,
  ...(row.enabled?{}:{handoff:new URL('/app/settings/alerts',c.origin).href,next:confirm})})
 // One that is there stays as the owner left it, switched off included.
 if(saved)return answer(saved,true)
 const made=await createDestination({...env,DB:authorizedDatabase(env,access)},{name:nameOf(a),kind:'email',enabled:false,address:a.address},undefined,undefined,proposedPrefix)
 c.emit('destination.created',`uptime://destinations/${made.id}`)
 return answer(made,false)
}

export const proposeSummary=async(a:any)=>({target:{name:nameOf(a)},items:['Propose an email address for alerts. It stays switched off until a person confirms it','Address: '+a.address]})

/** A test or a drill is a message, so an agent sends neither to an address nobody has confirmed. */
export async function confirmedDestination(env:Bindings,id:string){
 if(!id.startsWith(proposedPrefix)||await env.DB.prepare('SELECT 1 FROM notification_destinations WHERE id=? AND enabled=1 AND deleted_at IS NULL').bind(id).first())return
 throw new ToolRefusal('owner_confirmation_required',undefined,{reason:'An agent proposed this address and nobody has confirmed it. '+confirm})
}
