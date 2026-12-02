import type {Bindings} from '../control.server.ts'
import {mutationGuard} from '../audit.server.ts'
import {destinations,endpointFor,prepareDestination} from '../notification-destinations.server.ts'
import {ensureNotificationCustody} from '../notification-credentials.server.ts'
import {canonical,sha256} from './format.ts'
// @ts-expect-error The existing saved-contact parser is shared with the webhook preview.
import {previewUptimeRobotContacts} from '../webhook-contact-import.mjs'

const REFUSALS={invalid:'The email address or destination name cannot be represented in Uptime.',changed:'The prior destination differs from this source. Review it in Settings › Alerts; the import leaves it as saved.'}
type Entry={sourceId:number|null;index:number;action:'create'|'unchanged'|'refused';targetId?:ReturnType<typeof crypto.randomUUID>;reason:string}
const knownId=(id:unknown): id is number=>typeof id==='number'&&Number.isSafeInteger(id)&&id>0

export async function importUptimeRobotContacts(env:Bindings,input:any,apply:boolean){
 const preview=previewUptimeRobotContacts({type:'AllAlertContacts',data:input.data})
 if(!Array.isArray(preview.entries))throw Object.assign(Error(preview.error??'Invalid saved UptimeRobot contacts'),{status:400})
 const saved=preview.entries as {id:number|null;index:number;kind:string;reason:string;destination?:{address?:string}}[]
 const raw=input.data.flatMap((seat:any)=>seat.alertContacts)
 const existing=new Map((await destinations(env,{readOnly:true})).map(destination=>[destination.id,destination]))
 const reviewed:{entry:Entry;name?:string;address?:string}[]=[],seen=new Map<number,string>()
 const conflicts=new Set<number>()
 for(const contact of raw){
  if(!knownId(contact?.id))continue
  const content=JSON.stringify(canonical(contact)),old=seen.get(contact.id)
  if(old!==undefined&&old!==content)conflicts.add(contact.id)
  seen.set(contact.id,content)
 }
 seen.clear()
 for(const {id,index,kind,reason,destination} of saved){
  const entry:Entry={sourceId:id,index,action:'refused',reason}
  reviewed.push({entry})
  if(!knownId(id)){entry.reason='Missing stable UptimeRobot contact ID.';continue}
  if(conflicts.has(id)){entry.reason='Conflicting rows for this source contact ID.';continue}
  if(seen.has(id)){entry.reason='Duplicate row for this source contact ID; only its first occurrence is eligible.';continue}
  seen.set(id,'')
  if(kind!=='Email'||!destination?.address)continue
  const address=destination.address,name=raw[index].name
  if(typeof name!=='string'||name!==name.trim()||!name||name.length>100||/[\x00-\x1f\x7f]/.test(name)){entry.reason=REFUSALS.invalid;continue}
  const hash=await sha256('uptimerobot/email-contact/'+id)
  const targetId=`${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}` as ReturnType<typeof crypto.randomUUID>
  const current=existing.get(targetId)
  if(current&&(current.kind!=='email'||current.name!==name||current.address!==address||current.enabled)){entry.reason=REFUSALS.changed;continue}
  // Validate via the ordinary destination editor before any writes are allowed.
  // The explicitly disabled record grants no authority to deliver or log in.
  if(!current){
   try{
    await endpointFor('email',{address})
   }catch(error){
    if(!(error instanceof Error)||error.message!=='Enter a single email address')throw error
    entry.reason=REFUSALS.invalid;continue
   }
  }
  entry.targetId=targetId
  entry.action=current?'unchanged':'create'
  entry.reason='Email address and name retained as a disabled destination. Source verification, notification selections, delay and repeat do not carry.'
  Object.assign(reviewed.at(-1)!,{name,address})
 }
 const entries=reviewed.map(r=>r.entry)
 const digest=await sha256(JSON.stringify(canonical({data:input.data,entries})))
 if(apply&&input.digest!==digest)throw Object.assign(Error('The contacts file or installation changed. Preview it again.'),{status:409})
 const creates=reviewed.filter(row=>row.entry.action==='create')
 if(apply&&creates.length){
  await ensureNotificationCustody(env)
  const groups=await Promise.all(creates.map(async({entry,name,address})=>{
   const {statements}=await prepareDestination(env,{kind:'email',name,address,enabled:false},entry.targetId!)
   return [mutationGuard(env,'NOT EXISTS(SELECT 1 FROM notification_destinations WHERE id=?)',[entry.targetId!]),...statements]
  }))
  await env.DB.batch(groups.flat())
 }
 const seats=preview.seats.map((seat:any)=>({sourceId:seat.id,index:seat.index,notifyOnly:seat.notifyOnly,action:'refused',
  reason:seat.notifyOnly?'Notify-only seats have no local seat equivalent. Their contact rows are accounted for individually.':'The saved seat has no verified login address, role, scope or membership state. No local sign-in is granted.'}))
 return {digest,entries,seats}
}
