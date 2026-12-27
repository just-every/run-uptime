// @ts-ignore checked by family policy tests
import {validateDefinition} from '../policy.mjs'
import {grants,type Bindings} from '../control.server.ts'
import {assignRunners,staleMs,type Runner} from '../runner-registration.server.ts'
import {HOSTED_RUNNER_ID,hostedHttp,hostedRegions} from '../hosted-runner.ts'
import {externalCheck,externalCheckMode,type ExternalCheck} from '../external-check.server.ts'
import {activeFlow,activatesFlow,activeFlowLimit,capacityMessage} from '../flow-capacity.server.ts'
import {COMPARED_FIELDS,canonical,sha256,suppliedLeaves,SCHEMA_NOTES,captureOf} from './format.ts'
// @ts-ignore Shared catalog recognition; edition JavaScript.
import {followedMappingOf,followedPart} from '../service-catalog/match.mjs'
import {watchedTarget} from '../pingdom-move/watched.ts'
import type {Mapping,SourceEntry} from './importers/index.ts'

export type Action='create'|'unchanged'|'change'|'refused'|'unsupported'
export type SourceReport={sourceKind:string;sourceId:string;sourceProtocol?:string;sourcePath?:string;companionOf?:string;schemaNotes?:string[]}
export type PlanEntry=Partial<SourceReport>&{index:number;label:string;action:Action;name?:string;group?:string;reason?:string;monitorId?:string;revision?:number;
 /** The import door's expected target revision for a change: the import's own revision, or the native one. */
 expectedRevision?:string;changes?:{field:string;from:unknown;to:unknown}[];differences:string[];definition?:any}
type Marker={kit_revision:string;native_revision:number;retired:number;heldBy?:string}
// A reviewed replacement can supersede only a completed import. The same
// rule applies when a different batch starts undoing after review.
export const importMarkers=`SELECT t.monitor_id,t.kit_revision,t.native_revision,t.retired,j.state heldBy
 FROM uptime_business_import_targets t LEFT JOIN ik_provenance p ON p.target_kind='monitor' AND p.target_id=t.monitor_id AND p.reversed=0
 LEFT JOIN ik_jobs j ON j.id=p.job_id`
export const HELD_BY_IMPORT='An unfinished import holds this monitor. Check Past imports before changing it.'
/** Everything the planner reads, read once. Planning itself is synchronous and writes nothing. */
export type PlanState={local:number[];monitors:{id:string;revision:number;definition:any}[];runners:Runner[];first:string|null;
 tokens:Set<string>;external:ExternalCheck;markers:Map<string,Marker>;demo:boolean;origin?:string;
 /** PROBE-001: this installation checks from its own regions (src/domain/hosted-runner.ts hostedRegions), and how recent a
  * location's signed contact must be to verify its region (the installation's configured stale window, as an editor save uses). */
 hosted:boolean;staleMs:number;
 /** DEPENDENCY-002: the catalog parts this installation follows, and the monitors that follow them. */
 followed:{parts:Set<string>;monitors:Set<string>}}
export type PlanItem=SourceEntry&{mapping:Mapping;sourceId?:string;report?:SourceReport}

export const RELEASED='Imported before and released by undo or erasure; it stays in Uptime as its own monitor. Erase that monitor to import it again.'
export const NO_RUNNER='Open Locations to set up this installation’s first location before importing.'
const compared=(definition:any)=>canonical(Object.fromEntries(COMPARED_FIELDS.map(k=>[k,definition[k]])))
const storedView=(definition:any,local:number[])=>{try{return compared(validateDefinition(definition,local))}catch{return compared(definition)}}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const watched=(definition:any)=>definition.type==='tls'?`tls ${String(definition.tls?.host).toLowerCase()} ${definition.tls?.port}`:watchedTarget(definition)
const KEPT_SETTINGS:[string,string][]=[['name','name'],['intervalMs','interval'],['timeoutMs','timeout'],['heartbeat','period or grace'],['assertions','success rule'],['confirmSlots','number of failures before an outage'],['request','request'],['tls','warning days'],['regions','regions'],['slow','slow-response limit'],['tags','tags']]
const listed=(words:string[])=>words.length<2?words.join(''):words.slice(0,-1).join(', ')+' and '+words.at(-1)
const message=(error:unknown)=>error instanceof Error?error.message:'Invalid definition'

export async function planState(env:Bindings):Promise<PlanState>{
 const [stored,registered,tokens,external,markers,followed]=await Promise.all([
  env.DB.prepare('SELECT id,revision,definition FROM monitors ORDER BY rowid').all<any>(),
  env.DB.prepare('SELECT * FROM runners ORDER BY registered_at,runner_id').all<Runner>(),
  liveHeartbeatTokens(env),externalCheck(env),
  env.DB.prepare(importMarkers).all<any>(),
  env.DB.prepare('SELECT monitor_id,entry_id,scope,component_key FROM followed_services').all<any>(),
 ])
 const runners=registered.results
 return {local:grants(env),monitors:stored.results.map(r=>({id:r.id as string,revision:r.revision as number,definition:JSON.parse(r.definition)})),
  runners,first:(runners.find(r=>r.legacy_key)??runners[0])?.runner_id??null,tokens,external,
  markers:new Map(markers.results.map(m=>[m.monitor_id,{kit_revision:m.kit_revision,native_revision:m.native_revision,retired:m.retired,heldBy:m.heldBy}])),
  demo:env.RER_DEMO==='1',origin:env.UPTIME_ORIGIN,hosted:hostedRegions(env),staleMs:staleMs(env),
  followed:{parts:new Set(followed.results.map(row=>followedPart(row))),monitors:new Set(followed.results.map(row=>row.monitor_id as string))}}
}

/** One source file's plan against the installation, in file order: each entry creates, changes or leaves one monitor,
 * or says why it is refused or unsupported. An entry matches the monitor its source record created before (`idFor`),
 * otherwise the monitor with its name. A monitor an earlier import released is never taken over. Without a registered
 * runner a read-only preview assumes the first one saving would create; an import refuses instead. */
export function planEntries(state:PlanState,items:PlanItem[],{idFor,requireRunner,refusal,workerCadence,keepExisting}:{idFor?:(item:PlanItem)=>string;requireRunner?:boolean;
 /** Another product's file never makes again, or changes, a check that was made here by hand for the same address or job. */
 keepExisting?:boolean;
 /** Another product's faster interval becomes the Worker's minute where the Worker runs the check, and the entry says so. */
 workerCadence?:boolean;
 /** Why a definition this plan would write can never be stored, or null: such an entry is refused with that reason. */
 refusal?:(definition:any)=>string|null}={}):PlanEntry[]{
 const {local,monitors}=state
 const runners=state.runners.length||requireRunner?state.runners:[{runner_id:'self-first-runner',registered_at:0,network_label:'owner-network',key_ciphertext:null,legacy_key:1,revoked_at:null,last_contact_at:null} as Runner]
 const first=state.first??(runners[0]?.runner_id??null)
 const byName=new Map<string,typeof monitors>()
 for(const m of monitors){const name=String(m.definition.name);byName.set(name,[...(byName.get(name)??[]),m])}
 const seen=new Map<string,{label:string;url:string}>(),entries:PlanEntry[]=[],following=new Set<string>(state.followed.parts)
 // New imports are paused. A type change on an enabled monitor keeps its schedule.
 let active=monitors.filter(m=>activeFlow(m.definition)).length
 // What an entry's own earlier import made is that entry's, never another's.
 const taken=new Set(keepExisting&&idFor?items.map(idFor):[])
 const assign=(definition:any,input:any,previous?:any)=>assignRunners(runners,first!,definition,input,state.external,!state.demo,state.origin,{now:Date.now(),staleMs:state.staleMs,hosted:state.hosted},previous)
 for(const item of items){
  const {index,label,mapping}=item
  const differences=[...('differences' in mapping?mapping.differences??[]:[])]
  if('refused' in mapping){entries.push({index,label,action:'refused',reason:mapping.refused,differences});continue}
  if('unsupported' in mapping){entries.push({index,label,action:'unsupported',reason:mapping.unsupported,differences});continue}
  const input:any=mapping.definition
  let normalized:any
  try{normalized=validateDefinition({...input,enabled:false,maintenanceUntil:0,maintenanceWindows:[]},local)}catch(error){entries.push({index,label,action:'refused',reason:`${label}: ${message(error)}`,differences:[]});continue}
  const id=idFor?.(item),own=id===undefined?undefined:monitors.find(m=>m.id===id),distinct='distinctName' in mapping?mapping.distinctName:undefined
  const twin=seen.get(normalized.name)
  if(distinct&&(twin||own?.definition.name===distinct)){
   differences.unshift(`The file uses the name “${normalized.name}” more than once; this one becomes “${distinct}”.${twin&&twin.url===normalized.url?` It checks the same address as ${twin.label}: resume only one of them, or one outage alerts twice.`:''}`)
   normalized={...normalized,name:distinct}
  }
  const name=normalized.name
  if(seen.has(name)){
   // A duplicate has no proposed write. Keep its own validated group for the file review.
   entries.push({index,label,name,...(!keepExisting&&normalized.group?{group:normalized.group}:{}),action:'refused',reason:`${label}: duplicate name; ${seen.get(name)!.label} already uses “${name}”.`,differences})
   continue
  }
  seen.set(name,{label,url:normalized.url})
  const matches=own?[own]:byName.get(name)??[]
  if(own&&(byName.get(name)??[]).some(m=>m.id!==own.id)){entries.push({index,label,name,action:'refused',reason:`${label}: a monitor with this name already exists. Review it in Settings › Backup and files before importing a separate source.`,differences});continue}
  if(workerCadence&&normalized.type!=='heartbeat'&&normalized.intervalMs<60000&&hostedHttp(normalized)&&(matches.length?Object.values(matches[0].definition.assignments??{}):runners.filter(r=>r.revoked_at===null).map(r=>({runnerId:r.runner_id}))).some((a:any)=>a.runnerId===HOSTED_RUNNER_ID)){
   differences.unshift(`Cadence change: the source checked every ${normalized.intervalMs/1000} s. The Cloudflare Worker checks at most once a minute, so this becomes every 60 s. A private runner can keep ${normalized.intervalMs/1000} s.`)
   normalized={...normalized,intervalMs:60000,freshnessMs:Math.max(180000,normalized.freshnessMs)}
  }
  // A new monitor checks from the source's regions where this installation has them (its own, or a verified location in each).
  const places='places' in mapping?mapping.places:undefined
  if(places){
   let regional:any
   if(places.regions.length&&(!matches.length||matches[0].definition.regions))try{
    regional=validateDefinition({...normalized,probes:undefined,regions:places.regions,failureQuorum:Math.floor(places.regions.length/2)+1},local);assign(regional,{})
   }catch{regional=undefined}
   if(regional)normalized=regional
   differences.push(...(regional?[places.kept]:places.lost))
  }
  // A check made here by hand is not made again and keeps its settings: only its own page changes them.
  if(keepExisting&&!own){
   const target=watched(normalized),free=monitors.filter(m=>!taken.has(m.id)&&!state.markers.has(m.id)&&(normalized.type==='heartbeat'?m.definition.type==='heartbeat'&&m.definition.name===name:target!==null&&watched(m.definition)===target))
   const here=free.find(m=>m.definition.name===name)??free.find(m=>['bodyIncludes','bodyExcludes'].every(key=>normalized.assertions?.[key]===undefined||same(normalized.assertions[key],m.definition.assertions?.[key])))
   if(here){
    taken.add(here.id)
    const before=storedView(here.definition,local),after=compared(normalized),kept=KEPT_SETTINGS.filter(([field])=>!same(before[field],after[field])).map(([,word])=>word)
    entries.push({index,label,name,action:'unchanged',monitorId:here.id,revision:here.revision,differences:[`${normalized.type==='heartbeat'?`The job “${here.definition.name}” is already here`:`“${here.definition.name}” already checks this address`}. Nothing is created, and it stays as it is, ${here.definition.enabled?'running':'paused'}.${kept.length?` The file has another ${listed(kept)}; change that on its page if you want it.`:''}`,...differences]});continue
   }
   if(free.length)differences.unshift(`“${free[0].definition.name}” already checks this address, but not for this text. Resume only the one you want to keep, or one outage alerts twice.`)
  }
  if(matches.length>1){entries.push({index,label,name,action:'refused',reason:`${label}: ${matches.length} monitors in this installation are named “${name}”. Rename them in the console first.`,differences});continue}
  if(!matches.length){
   if(!first){entries.push({index,label,name,action:'refused',reason:`${label}: ${NO_RUNNER}`,differences});continue}
   let definition
   try{definition=assign(normalized,{})}catch(error){entries.push({index,label,name,action:'refused',reason:`${label}: ${message(error)}`,differences});continue}
   const refused=refusal?.(definition);if(refused){entries.push({index,label,name,action:'refused',reason:`${label}: ${refused}`,differences});continue}
   // DEPENDENCY-002: one monitor follows each catalog part; a second never becomes an unfollowed copy.
   const part=followedMappingOf(definition)
   if(part&&following.has(followedPart(part))){entries.push({index,label,name,action:'refused',reason:`${label}: this installation already follows that catalog part. Review it on its followed service's monitor page.`,differences});continue}
   if(part)following.add(followedPart(part))
   if(input.enabled===true)differences.push('The file marks this monitor enabled; files never enable monitors, so it arrives paused.')
   entries.push({index,label,name,action:'create',...(id?{monitorId:id}:{}),differences,definition});continue
  }
  const current=matches[0],before=storedView(current.definition,local),after=compared(normalized),marker=state.markers.get(current.id)
  if(typeof input.enabled==='boolean'&&input.enabled!==current.definition.enabled)differences.push(`The file marks this monitor ${input.enabled?'enabled':'paused'}; it stays ${current.definition.enabled?'enabled':'paused'} because files never change that.`)
  if(input.maintenanceWindows!==undefined&&JSON.stringify(input.maintenanceWindows)!==JSON.stringify(current.definition.maintenanceWindows??[]))differences.push('The file lists planned maintenance; files never change maintenance schedules.');
  if(input.maintenanceUntil!==undefined&&input.maintenanceUntil!==(current.definition.maintenanceUntil??0))differences.push('The file sets a different maintenance end; the monitor keeps its current maintenance.')
  // A monitor this source record imported stays its target even when unchanged, so a catch-up keeps the same target set.
  const imported=Boolean(own&&marker&&!marker.retired),unchanged=same(before,after)
  if(unchanged&&!imported){entries.push({index,label,name,group:current.definition.group,action:'unchanged',monitorId:current.id,revision:current.revision,differences});continue}
  // A successor can only replace the exact revision held by a completed
  // import. Report this row now rather than stopping its entire batch later.
  if(!keepExisting&&marker?.heldBy&&(marker.heldBy!=='completed'||marker.native_revision!==current.revision)){
   const reason=marker.native_revision!==current.revision?'Edited since import. This file cannot replace the local revision. Keep the edit or review the monitor separately.':HELD_BY_IMPORT
   entries.push({index,label,name,group:current.definition.group,action:'refused',monitorId:current.id,revision:current.revision,reason:`${label}: ${reason}`,differences});continue
  }
  if(!first){entries.push({index,label,name,action:'refused',reason:`${label}: ${NO_RUNNER}`,differences});continue}
  if(marker?.retired){entries.push({index,label,name,action:'refused',reason:`${label}: ${RELEASED}`,differences});continue}
  // A file never carries the installation-local external check: the monitor keeps following Settings, or keeps its own URL.
  const mode=externalCheckMode(current.definition,state.external.legacyUrl)
  const kept={...normalized,enabled:current.definition.enabled,maintenanceUntil:current.definition.maintenanceUntil??0,...(current.definition.maintenanceWindows?{maintenanceWindows:current.definition.maintenanceWindows}:{}),...(mode?{externalCheck:mode}:{})}
  const token=tokenNote(current.definition,kept,state.tokens.has(current.id)).trim();if(token)differences.push(token)
  let definition
  try{definition=assign(kept,{assignments:keptAssignments(current.definition,kept)},current.definition)}catch(error){entries.push({index,label,name,action:'refused',reason:`${label}: ${message(error)}`,differences});continue}
  const refused=refusal?.(definition);if(refused){entries.push({index,label,name,action:'refused',reason:`${label}: ${refused}`,differences});continue}
  if(followedMappingOf(definition)&&!state.followed.monitors.has(current.id))differences.push('This changes an existing monitor, which stays an ordinary monitor and does not become a followed service. Follow the provider from the catalog to receive dependency notices.')
  if(activatesFlow(definition,current.definition)){
   if(active>=activeFlowLimit){entries.push({index,label,name,action:'refused',reason:`${label}: ${capacityMessage}`,differences});continue}
   active++
  }
  entries.push({index,label,name,action:unchanged?'unchanged':'change',monitorId:current.id,revision:current.revision,
   expectedRevision:marker&&marker.native_revision===current.revision?marker.kit_revision:`native:${current.revision}`,differences,definition,
   changes:COMPARED_FIELDS.filter(k=>!same(before[k],after[k])).map(field=>({field,from:before[field],to:after[field]}))})
 }
 return entries.map((entry,i)=>({...items[i].report,...entry}))
}
export function planCounts(entries:{action:Action}[]){
 const counts={create:0,unchanged:0,change:0,refused:0,unsupported:0} as Record<Action,number>
 for(const e of entries)counts[e.action]++
 return counts
}
/** A native review also binds the file. Two inputs can normalize to identical
 * writes while the review says different things, even for an unchanged row. */
export async function planDigest(source:string,monitorCount:number,entries:PlanEntry[],file?:unknown[]){
 return sha256(JSON.stringify(canonical({plan:'uptime.definitions',version:file?3:2,source,file,monitors:monitorCount,
  entries:entries.map(e=>({index:e.index,sourceId:e.sourceId??null,action:e.action,monitorId:e.action==='create'?null:e.monitorId??null,revision:e.revision??null,definition:e.definition?compared(e.definition):null,enabled:e.definition?.enabled??null,reason:e.reason??null}))})))
}
// Monitors whose heartbeat token is live: issued for the monitor's current revision.
export async function liveHeartbeatTokens(env:Bindings){return new Set((await env.DB.prepare('SELECT a.monitor_id FROM heartbeat_authority a JOIN checking_monitors m ON m.id=a.monitor_id AND m.revision=a.revision').all<any>()).results.map(r=>r.monitor_id as string))}
// A file never carries or rotates a heartbeat token, so a heartbeat that stays a heartbeat keeps it. A token changes only
// with the monitor's type: leaving heartbeat retires it, becoming one needs a new one.
export function tokenNote(current:any,next:any,live:boolean){
 if(current.type==='heartbeat'&&next.type!=='heartbeat'&&live)return ' This retires its heartbeat token: pings from your jobs are refused afterwards.'
 if(current.type!=='heartbeat'&&next.type==='heartbeat')return ' This makes it a heartbeat with no token: issue one on the monitor page and point your jobs at it.'
 return ''
}
// A change keeps the monitor's installation-local runner assignments and canaries for the probes it still uses.
export function keptAssignments(current:any,next:any){return Object.fromEntries(Object.entries(current.assignments??{}).filter(([probe])=>next.probes.includes(probe)))}

export type FieldDisposition={path:string;disposition:string;reason:string;sourceId?:string;target?:string}
const FIELD_TARGETS:Record<string,string>={tags:'tags','type/ping':'ICMP type (explicit adapter convention)',id:'source identity',name:'name',hostname:'protocol host / URL',resolution:'intervalMs',status:'paused creation; existing local state retained',sendnotificationwhendown:'confirmSlots',responsetime_threshold:'slow.thresholdMs (non-outage Slow)',
 'type/http/url':'url','type/http/port':'url port','type/http/encryption':'url scheme','type/http/verify_certificate':'tlsTrust','type/http/ssl_down_days_before':'separate TLS monitor',
 'type/http/shouldcontain':'assertions.bodyIncludes','type/http/shouldnotcontain':'assertions.bodyExcludes','type/tcp/port':'tcp.port','type/tcp/stringtoexpect':'tcp.bannerIncludes',
 'type/smtp/port':'mail.port','type/smtp/encryption':'mail.security (inferred TLS mode)','type/dns/nameserver':'dns.nameserver (TCP 53)','type/dns/expectedip':'dns.expect (includes)',
}
/** A report contains paths and fixed explanations only, never source values. Unknown keys are explicit unsupported leaves.
 * Empty arrays/objects count as leaves; companion monitors share a source but never double-count its fields. */
export function fieldReport(documents:unknown[],entries:PlanEntry[]){
 const records=entries.filter(e=>!e.companionOf),containers:{path:string;disposition:string;reason:string}[]=[],fields:FieldDisposition[]=[]
 for(const [documentIndex,doc] of documents.entries()){
  const root=documents.length===1?'':`/documents/${documentIndex}`
  const visit=(value:any,path:string)=>{if(value&&typeof value==='object'){containers.push({path:path||'/',disposition:'accounted',reason:'Container and nested records accounted for by their exact descendant field dispositions; no unlisted operative mapping.'});for(const [key,child] of Object.entries(value))visit(child,path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1'))}}
  visit(doc,root)
  for(const path of suppliedLeaves(doc)){
   const fullPath=root+path,owner=records.filter(e=>e.sourcePath!==undefined&&(fullPath===e.sourcePath||fullPath.startsWith(e.sourcePath+'/'))).sort((a,b)=>b.sourcePath!.length-a.sourcePath!.length)[0]
   const parts=path.split('/').slice(1).map(p=>p.replace(/~1/g,'/').replace(/~0/g,'~')),value=parts.reduce((v:any,k)=>v?.[k],doc)
   const base={path:root+path,...(owner?.sourceId?{sourceId:owner.sourceId}:{})}
   if(typeof value==='string'&&value.includes('[withheld]')){fields.push({...base,disposition:'withheld',reason:'Secret or executable payload withheld before upload; local review/re-entry required.'});continue}
   if(owner){
    if(['refused','unsupported'].includes(owner.action)){fields.push({...base,disposition:owner.action,reason:owner.reason??'This source record has no imported target.'});continue}
    const relative=fullPath.slice(owner.sourcePath!.length+1)
    if(relative==='responsetime_threshold'&&owner.sourceProtocol!=='http'){fields.push({...base,disposition:'unsupported',reason:'Pingdom response-time down thresholds are not converted for this protocol. Review a native latency-failure policy before enabling.'});continue}
    const target=FIELD_TARGETS[relative]??(/^tags\/\d+\/name$/.test(relative)?'tags':undefined)
    if(target){const lossy=['status','sendnotificationwhendown','responsetime_threshold','type/http/verify_certificate','type/http/ssl_down_days_before','type/smtp/encryption','type/dns/expectedip','type/dns/nameserver'].includes(relative)
     fields.push({...base,disposition:lossy?'lossy':'mapped',target,reason:lossy?`Reviewed adapter difference: ${target}. Source semantics are not claimed equivalent.`:`Mapped to ${target}.`});continue}
   }
   const metadata=/^\/(format|source|synthetic|seed|capturedAt|scope|schemaNotes)(\/|$)/.test(path)||/^\/records\/\d+\/(id|kind|sourceId|request|pagination)(\/|$)/.test(path)
   fields.push({...base,disposition:metadata?'metadata':'unsupported',reason:metadata?'Capture provenance only; grants no authority and changes no product state.':'No adapter mapping for this supplied field; it is not carried into an operative monitor, route or source history.'})
  }
 }
 const summary=Object.fromEntries(['mapped','lossy','withheld','metadata','unsupported','refused'].map(key=>[key,fields.filter(f=>f.disposition===key).length]))
 const captures=documents.filter((doc:any)=>doc?.format==='uptime.incumbent-capture.v1') as any[]
 const captureRows=captures.flatMap(doc=>captureOf(JSON.stringify(doc))!.rows)
 const recordLedger=captures.length?captureRows.map(row=>{const entry=records.find(e=>e.sourcePath!==undefined&&(row.path===e.sourcePath||row.path.startsWith(e.sourcePath+'/')));return {path:row.path,kind:row.kind,sourceId:entry?.sourceId,disposition:entry?.action??'unsupported',reason:entry?.reason??'Source metadata only; no operative mapping.'}}):records.map(e=>({sourceId:e.sourceId,path:e.sourcePath,kind:e.sourceKind,disposition:e.action,reason:e.reason??'Reviewed monitor definition; creation is paused and local operational state is preserved.'}))
 const uniqueChecks=new Set<string>()
 for(const doc of captures)for(const record of doc.records){
  if(record.kind==='check-detail')uniqueChecks.add('uptime:'+record.sourceId)
  if(record.kind==='checks-list')for(const check of record.response.checks)uniqueChecks.add('uptime:'+check.id)
  if(record.kind==='tms-detail')uniqueChecks.add('tms:'+record.sourceId)
  if(record.kind==='tms-list')for(const check of record.response.checks)uniqueChecks.add('tms:'+check.id)
 }
 return {version:1,counts:{sourceChecks:captures.length?uniqueChecks.size:records.length,sourceRecords:recordLedger.length,nativeEntries:captures.length?entries.filter(e=>e.sourceKind==='check-detail').length:entries.length,tlsCompanions:entries.filter(e=>e.companionOf).length,leaves:fields.length},summary,
  records:recordLedger,
  captures:captures.flatMap(doc=>doc.records.map((r:any,i:number)=>({path:`/records/${i}`,kind:r.kind,disposition:'accounted',reason:'Every resource leaf is listed below; request/provenance metadata grants no authority.'}))),
  schemaNotes:captures.length?SCHEMA_NOTES:[],containers,fields}
}
