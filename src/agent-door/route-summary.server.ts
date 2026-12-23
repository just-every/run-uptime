import type {ApprovalSummary} from '../base/modules/agent-door/types.ts'
import type {Bindings} from '../domain/control.server.ts'
import type {prepareAlertRouteAssignment} from '../domain/alert-routes.server.ts'
import type {ContactSettings} from '../domain/contact-schedule.ts'
type Prepared=Awaited<ReturnType<typeof prepareAlertRouteAssignment>>
const kinds:Record<string,string>={email:'email',slack:'Slack',webhook:'webhook'}
const joined=(items:string[])=>items.length<2?items.join(''):`${items.slice(0,-1).join(', ')} and ${items.at(-1)}`
/** What a route change does, for the person who approves it: which checks, who is told, who was told before, and each setting that
 * differs from a plain message. Settings without words of their own stay as exact fields. */
export async function routeSummary(env:Bindings,prepared:Prepared,fields:(value:unknown,prefix:string)=>string[]):Promise<ApprovalSummary>{
 const {current,previous,monitor,value}=prepared,{scope}=current
 const saved=new Map((await env.DB.prepare('SELECT id,name,kind,enabled FROM notification_destinations WHERE deleted_at IS NULL').all<{id:string;name:string;kind:string;enabled:number}>()).results.map(d=>[d.id,d]))
 const teams=new Map((await env.DB.prepare('SELECT id,name FROM alert_teams').all<{id:string;name:string}>()).results.map(t=>[t.id,t.name]))
 const name=(id:string)=>{const d=saved.get(id);return d?`${d.name} (${kinds[d.kind]??d.kind})`:`a deleted destination (${id})`}
 const told=(p:typeof previous)=>p.mode==='all'?'every destination that is switched on':p.mode==='inherit'?null:joined([...p.destinationIds.map(name),...p.teamIds.map(id=>`the team ${teams.get(id)??id}`)])||'nobody'
 const checks=scope==='monitor'?`For the check “${monitor.definition.name}” only`:scope==='installation'?'For every check without a choice of its own, or of its group or service':`For every check in the ${scope} “${value}” without a choice of its own`
 const now=told(current),before=told(previous),items=[now===null?`${checks}: no choice here any more; the wider choice applies`:`${checks}: tell ${now}`,before===null?'Until now: no choice here; the wider choice applied':`Until now: ${before}`]
 for(const id of current.destinationIds)if(saved.get(id)?.enabled===0)items.push(`${name(id)} is switched off. It is told nothing until it is switched on`)
 for(const [id,s] of Object.entries(current.contactSettings) as [string,ContactSettings][]){
  if(s.delayMinutes)items.push(`${name(id)}: told after ${s.delayMinutes} minutes`)
  if(s.repeatMinutes)items.push(`${name(id)}: told again every ${s.repeatMinutes} minutes${s.maxRepeats?`, at most ${s.maxRepeats} times`:''}${s.stopOnAck?', until someone acknowledges':''}`)
  if(!s.recovery)items.push(`${name(id)}: no message when the check works again`)
  if(s.quietHours)items.push(...fields(s.quietHours,`${name(id)}: quiet hours`))
 }
 if(current.fallback.destinationIds.length)items.push(`If a message fails, tell ${joined(current.fallback.destinationIds.map(name))} next, after ${current.fallback.deadlineSeconds} seconds without an answer`)
 if(Object.keys(current.filters).length)items.push(...fields(current.filters,'Only alerts with'))
 if(current.quietHours)items.push(...fields(current.quietHours,'Quiet hours'))
 return {items}
}
