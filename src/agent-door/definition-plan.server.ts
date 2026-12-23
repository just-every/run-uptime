import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import {previewDefinitions} from '../domain/business-import/plan-view.server.ts'
import {recogniseFile} from '../domain/definitions/index.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authority,unavailable} from './authority.server.ts'

// Whoever holds an old heartbeat URL can still report that job as run: the owner's preview shows it, the agent's plan does not.
const HEARTBEAT_URL=/(heartbeat\.uptimerobot\.com\/m\d+-)\S+/g
const next=(source:string)=>`Nothing was created. The owner applies this same file under Settings › Backup and files, where they see this plan again and can undo it. Every monitor arrives paused. See /docs/${source.startsWith('betterstack-')?'migrating-betterstack':'moving-from-uptimerobot'} for the order of a switch-over.`

/** A definition file as recognised, or another product's saved monitors as the plan its import would follow. Read-only:
 * applying a plan stays the owner's decision. A note that many entries share is given once, with their indexes. */
export async function previewFile(env:Bindings,ctx:ToolContext,text:string){
 const {source,text:file}=recogniseFile(text)
 if(source==='uptime.monitors')return {source,text:file}
 // The plan names every monitor it would change, so it needs the whole workspace.
 const access=await authority(env,ctx,'read')
 if(access.kind==='credential'||access.scopes.length)throw unavailable()
 const plan:any=await previewDefinitions(env,file,source)
 if(plan.kind==='history')throw new ToolRefusal('native_operation_refused','history',{reason:'This is saved history, not a monitor list. The owner previews and applies it as labelled source history: see /docs/definitions#uptimerobot-source-history-api-and-cli.'})
 const notes=new Map<string,number[]>()
 const entries=plan.entries.map(({index,name,label,action,reason,monitorId,changes,differences,target}:any)=>{
  for(const said of differences){
   const note=said.replace(HEARTBEAT_URL,'$1…')
   notes.set(note,[...(notes.get(note)??[]),index])
  }
  return {index,name:name??label,action,...(reason?{reason}:{}),...(monitorId?{monitorId}:{}),...(changes?.length?{changes}:{}),
   ...(target?{type:target.type,url:target.url,intervalMs:target.intervalMs,...(target.credentialRef?{credentialRef:target.credentialRef}:{})}:{})}
 })
 return {kind:'plan',source,applied:false,reviewDigest:plan.reviewDigest,counts:plan.counts,next:next(source),entries,notes:[...notes].map(([note,indexes])=>({note,entries:indexes}))}
}
