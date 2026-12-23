import type {Bindings} from '../domain/control.server.ts'
import type {ToolDefinition} from '../base/modules/agent-door/index.ts'
import {ToolRefusal,isRefusal} from './refusal.server.ts'

// An incident is known by its opening event's ID. Uptime also shows its key and its recovery event's ID, so the incident
// tools take those as well.
async function openingEvent(env:Bindings,id:string){
 const row=id.startsWith('incident:')
  ?await env.DB.prepare("SELECT id,monitor_id FROM outbox WHERE id=? AND kind='trigger' AND json_extract(event,'$.incidentKey')=?").bind(id.slice('incident:'.length)+':trigger',id).first<{id:string;monitor_id:string}>()
  :id.endsWith(':recovery')
  ?await env.DB.prepare(`SELECT opened.id,opened.monitor_id FROM outbox closed JOIN outbox opened ON opened.monitor_id=closed.monitor_id AND opened.kind='trigger'
    AND json_extract(opened.event,'$.incidentKey')=json_extract(closed.event,'$.incidentKey') WHERE closed.id=? AND closed.kind='recovery'`).bind(id).first<{id:string;monitor_id:string}>()
  :id.endsWith(':trigger')?await env.DB.prepare("SELECT id,monitor_id FROM outbox WHERE id=? AND kind='trigger'").bind(id).first<{id:string;monitor_id:string}>():null
 return row??null
}
const slowNotice=(id:string)=>id.startsWith('slow:')||id.endsWith(':slow')||id.endsWith(':slow_recovery')
const incidentShaped=(id:string)=>id.startsWith('incident:')||id.endsWith(':trigger')||id.endsWith(':recovery')

// These say what kind of ID was given, never whether a record that the caller cannot see exists.
function incidentHint(id:string){
 if(slowNotice(id))return 'This is a slow notice. It opens no incident. Read current.slow in uptime.monitors.read.'
 return 'You can see no incident with this ID. Use id from uptime.incidents.list. A monitor ID goes there as monitorId.'
}
// A monitor in full view can still hold snapshots that this caller has no grant for.
function evidenceHint(id:string){
 if(slowNotice(id))return monitorHint(id)
 return 'You can read no snapshots with this ID. Use a monitor or incident that you can see. Anyone but an owner also needs a snapshot grant for its monitor.'
}
function monitorHint(id:string){
 if(incidentShaped(id)||slowNotice(id))return 'This is an event ID, not a monitor ID. Use monitorId from uptime.incidents.list.'
 return 'You can see no monitor with this ID. Use id from uptime.monitors.list, or monitorId from uptime.incidents.list.'
}

type Resolve=(args:Record<string,unknown>)=>Promise<Record<string,unknown>>
function wrapped(tool:ToolDefinition,field:string,resolve:Resolve,hint:(id:string)=>string):ToolDefinition{
 // Classification and the run that follows get the same arguments object, and must keep getting one.
 const kept=new WeakMap<object,Promise<Record<string,unknown>>>()
 const resolved=(args:Record<string,unknown>)=>{
  let next=kept.get(args)
  if(!next){next=resolve(args);kept.set(args,next);next.catch(()=>kept.delete(args))}
  return next
 }
 const step=(run:any)=>async(args:Record<string,unknown>,...rest:unknown[])=>{
  try{return await run(await resolved(args),...rest)}
  catch(error){
   if(isRefusal(error)&&error.code==='not_found'&&!error.details.reason&&typeof args[field]==='string')throw new ToolRefusal(error.code,error.message,{...error.details,reason:hint(args[field])})
   throw error
  }
 }
 return {...tool,...Object.fromEntries((['classify','run','committedResult','revision','summary','target','authority'] as const)
  .flatMap(name=>typeof tool[name]==='function'?[[name,step(tool[name])]]:[]))}
}

/** Let each tool take every ID an agent is shown for the record it needs, or say which one to use. */
export function acceptShownIds(env:Bindings,tool:ToolDefinition):ToolDefinition{
 const name=tool.name.slice('uptime.'.length),unchanged:Resolve=async args=>args
 const opening=(use:(event:{id:string;monitor_id:string})=>string):Resolve=>async args=>{
  if(typeof args.id!=='string')return args
  const event=await openingEvent(env,args.id),id=event?use(event):args.id
  return id===args.id?args:{...args,id}
 }
 if(name==='incidents.list')return wrapped(tool,'monitorId',unchanged,monitorHint)
 if(name.startsWith('incidents.'))return wrapped(tool,'id',opening(event=>event.id),incidentHint)
 // Snapshots are kept by monitor, so an incident stands for the monitor it is about.
 if(name==='evidence.read')return wrapped(tool,'id',opening(event=>event.monitor_id),evidenceHint)
 if(/^(?:monitors|reports|maintenance|checks|routes|grants)\./.test(name)&&(tool.inputSchema.properties as any)?.id)return wrapped(tool,'id',unchanged,monitorHint)
 return tool
}
