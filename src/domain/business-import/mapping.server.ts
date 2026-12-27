import {betterStackMonitorImporter} from '../definitions/importers/betterstack-monitors.ts'
import type {Bindings} from '../control.server.ts'
import {uptimeRobotImporter} from '../definitions/importers/uptimerobot.ts'
import {pingdomImporter} from '../definitions/importers/pingdom.ts'
import {betterStackHeartbeatImporter} from '../definitions/importers/betterstack-heartbeats.ts'
import {site24x7Importer} from '../definitions/importers/site24x7.ts'
import {nativeImporter} from '../definitions/importers/native.ts'
import {HISTORY_SOURCE,type Importer} from '../definitions/importers/index.ts'
import {recogniseHistory} from '../definitions/history.ts'
import {planEntries,planState,type PlanEntry,type PlanItem,type PlanState} from '../definitions/plan.server.ts'
import {sha256} from '../../base/modules/import-kit/src/provenance/identity.ts'
import {credentialQueryKey,decodedCredentialText} from '../../base/modules/import-kit/src/provenance/credentials.ts'
import type {ImportMapping,Json,MappingResult,ParsedRecord} from '../../base/modules/import-kit/src/types.ts'
import type {ImportDoorSource} from '../../base/modules/import-kit/src/door/types.ts'
import {DOOR_KEY} from './context.server.ts'
import {captureOf,DefinitionFileError,jsonValues,SCHEMA_NOTES,canonical} from '../definitions/format.ts'
import {withholdValue} from '../definitions/withhold.ts'
import {credential,credentialNamed,withheldCredentials} from './credential-shapes.ts'

/** The server-owned allow-list of door namespaces, shared by the grant mount and
 * the owner's move-in screen: one per vendor source, plus one per reviewed Uptime
 * definition file (`uptime.monitors:<uuid>`, a fresh namespace for each preview,
 * since a definition file is this installation's own source, not an account whose
 * lineage a catch-up follows). Each reuses Uptime's own reader for that source. */
type Source={importer:Importer|null;mapping:string;prefix:string}
const unsupportedCapture=(source:string,label:string):Importer=>({source,label,detect:()=>false,entries:()=>[],map:()=>({unsupported:'Conversion is not implemented; no provider access, source code execution or outbound action occurs.'})})
const VENDORS:Record<string,Source>={
 'aws-synthetics':{importer:unsupportedCapture('aws-synthetics','AWS Synthetics synthetic capture'),mapping:'uptime-aws-capture-report-v1',prefix:'aws-synthetics'},
 'pingdom-pagespeed-transcription':{importer:unsupportedCapture('pingdom-pagespeed-transcription','Pingdom Page Speed operator proposal'),mapping:'uptime-pagespeed-proposal-v1',prefix:'pingdom-pagespeed'},
 uptimerobot:{importer:uptimeRobotImporter,mapping:'uptime-uptimerobot-definitions-v3',prefix:'uptimerobot'},
 pingdom:{importer:pingdomImporter,mapping:'uptime-pingdom-definitions-v1',prefix:'pingdom'},
 'betterstack-monitors':{importer:betterStackMonitorImporter,mapping:'uptime-betterstack-monitors-v1',prefix:'betterstack-monitors'},
 'betterstack-heartbeats':{importer:betterStackHeartbeatImporter,mapping:'uptime-betterstack-heartbeats-v1',prefix:'betterstack-heartbeats'},
 site24x7:{importer:site24x7Importer,mapping:'uptime-site24x7-definitions-v1',prefix:'site24x7'},
 [HISTORY_SOURCE]:{importer:null,mapping:'uptime-uptimerobot-log-v1',prefix:HISTORY_SOURCE},
}
const DEFINITION_FILE=/^uptime\.monitors:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DEFINITION_SOURCE:Source={importer:nativeImporter,mapping:'uptime-definition-file-v1',prefix:'uptime-monitors'}
export function sourceOf(namespace:string):Source|null{
 if(Object.hasOwn(VENDORS,namespace))return VENDORS[namespace]
 return DEFINITION_FILE.test(namespace)?DEFINITION_SOURCE:null
}
export const UNCHANGED='Unchanged: Uptime already holds this definition.'

/** One NDJSON line of a bundle as source text. The move-in screen sends the owner's
 * whole file as one JSON string, exactly as chosen; Business sends saved pages. */
const lineText=(value:Json)=>typeof value==='string'?value:JSON.stringify(value)
const fallbackId=(line:number,index:number)=>`#${line}.${index}`
function sourceId(value:any,line:number,index:number,native:boolean){
 const id=native?undefined:value?.id
 return (typeof id==='string'&&id.trim()&&id.length<=256)||(typeof id==='number'&&Number.isSafeInteger(id)&&id>=0)?String(id):fallbackId(line,index)
}
/** Each entry of one bundle line, as the planner and the kit both see it. */
export function lineEntries(source:Source,value:Json,line:number):(PlanItem&{sourceId:string})[]{
 const importer=source.importer!,text=lineText(value),capture=captureOf(text,importer.source)
 if(capture){
  const seen=new Map<string,string>(),grouped=new Set<string>(),scope=sha256(JSON.stringify(canonical(capture.scope))).slice(0,24),items:(PlanItem&{sourceId:string})[]=[]
  for(const original of capture.rows){
   let row=original
   if(original.kind==='results'){
    const parent=original.path.slice(0,original.path.indexOf('/response')+9)
    if(grouped.has(parent))continue
    grouped.add(parent)
    const ordinal=Number(parent.split('/')[2]);row={...original,path:parent,value:capture.document.records[ordinal].response}
   }
   const single=['tms-detail','canary-code-input','canary-run-config-input','page-speed-transcription','summary-average','summary-performance','results'].includes(row.kind)
   const id=single?sha256(JSON.stringify(canonical(row.request))):row.value.id??row.value.Id??row.value.AlarmArn??row.value.Name??row.value.time??row.value.timefrom??row.value.starttime??row.value.from??sha256(JSON.stringify(canonical(row.value)))
   const sourceId=[scope,row.kind,row.sourceId,id].join(':')
   const content=JSON.stringify(canonical(row.value))
   if(seen.has(sourceId)){if(seen.get(sourceId)!==content)throw new DefinitionFileError('Capture has conflicting content for one source identity.');continue}
   seen.set(sourceId,content)
   const report={sourceKind:row.kind,sourcePath:row.path,sourceId,...(row.kind==='check-detail'?{sourceProtocol:Object.keys(row.value.type)[0]}:{})}
   if(row.kind==='check-detail'){
    const mapped=importer.entries(JSON.stringify({check:row.value}))
    for(const entry of mapped){
     const mapping=importer.map(entry),http=row.value.type?.http
     // A documented positive check cannot request both mutually exclusive keywords.
     const checked=http?.shouldcontain&&http?.shouldnotcontain?{refused:'Pingdom shouldcontain and shouldnotcontain are mutually exclusive in the documented check shape.'}:mapping
     items.push({...entry,index:items.length,mapping:checked,sourceId:entry.value.certificateSource?sourceId+':tls':sourceId,
      report:{...report,sourceId:entry.value.certificateSource?sourceId+':tls':sourceId,...(entry.value.certificateSource?{companionOf:sourceId}:{}),schemaNotes:SCHEMA_NOTES}})
    }
   }else{
    const reason=row.kind==='checks-list'?'Summary only: complete check details are required; no protocol settings or current health are inferred.':row.kind==='tms-detail'?'Pingdom transaction script/recording conversion is unsupported; steps are withheld and never executed.':`${row.kind}: source fields are reported only. Conversion, contact routing, history and provider extraction are not implemented for this resource.`
    items.push({index:items.length,label:`${row.kind} ${String(row.value.name??row.value.Name??row.sourceId??id).slice(0,100)}`,value:row.value,sourceId,mapping:{unsupported:reason},report})
   }
  }
  if(!items.length)items.push({index:0,label:'Empty capture',sourceId:scope+':empty',value:capture.document,mapping:{unsupported:'Empty source collections: no resource records or monitor effects to import.'},report:{sourceKind:'capture-metadata',sourceId:scope+':empty',sourcePath:'/records'}})
  return items
 }
 // Native rows already have an exact position. Searching the document by name
 // loses the second occurrence of a duplicate and fails for non-object rows.
 if(importer===nativeImporter)return importer.entries(text).map(entry=>{
  const id=sourceId(entry.value,line,entry.index,true)
  return {...entry,mapping:importer.map(entry),sourceId:id,report:{sourceKind:'legacy',sourcePath:`/monitors/${entry.index}`,sourceId:id}}
 })
 const docs=jsonValues(text,'file')
 const location=(entry:any)=>{
  const wanted=entry.value.certificateSource?String(entry.value.id).replace(/:tls$/,''):entry.value.id
  const visit=(value:any,path:string):string|undefined=>{
   if(value&&typeof value==='object'){
    if(!Array.isArray(value)&&(wanted!==undefined?String(value.id)===String(wanted):value.name&&value.name===entry.value.name||value.friendlyName&&value.friendlyName===entry.value.friendlyName))return path
    for(const [key,child] of Object.entries(value)){const found=visit(child,path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1'));if(found!==undefined)return found}
   }
  }
  for(const [i,doc] of docs.entries()){const found=visit(doc,docs.length===1?'':`/documents/${i}`);if(found!==undefined)return found}
 }
 return importer.entries(text).map(entry=>{
  const missing=importer===pingdomImporter&&entry.value.id===undefined
  const id=missing?'missing:'+sha256(JSON.stringify(canonical(entry.value))):sourceId(entry.value,line,entry.index,importer===nativeImporter),mapping=missing?{refused:'Pingdom details require a stable source id. For a TMS response without id, use a capture with its request/list sourceId.'}:importer.map(entry)
  return {...entry,mapping,sourceId:id,report:{sourceKind:'legacy',sourcePath:location(entry),sourceId:id,...(importer===pingdomImporter?{sourceProtocol:typeof entry.value.type==='string'?entry.value.type:Object.keys(entry.value.type??{})[0]}:{}),...(entry.value.certificateSource?{companionOf:id.replace(/:tls$/,'')}:{})}}
 })
}
export function historyRecord(value:Json){
 const history=recogniseHistory(lineText(value))
 if(!history)throw Error('This is not a recognised UptimeRobot log export.')
 return history
}
/** A source record's payload as the kit retains and hashes it: its request secrets withheld, and any other credential-named
 * field or credential-bearing URL withheld as well (an authorization header, a password, a URL with userinfo or a token
 * query). Uptime refuses such entries with their reason, read from the source itself; no credential becomes durable
 * import data, so the door keeps the upload the preview reads. The move-in screen and command upload the withheld file. */
export const payloadOf=(value:Json):Json=>withheldCredentials(withholdValue(value))
/** The monitor a source record creates: stable for its namespace and source id. */
export const targetIdFor=(source:Source,namespace:string,id:string)=>`${source.prefix}-`+sha256(JSON.stringify([DOOR_KEY,namespace,id]))
/** The first value in a definition that the import kit reads as a credential, and where it is. */
function credentialAt(value:unknown,path:string[]):{path:string[];text?:string}|null{
 if(Array.isArray(value)){for(const [i,child] of value.entries()){const found=credentialAt(child,[...path,String(i)]);if(found)return found}return null}
 if(value&&typeof value==='object'){
  for(const [key,child] of Object.entries(value)){
   if(credentialNamed(key))return {path:[...path,key]}
   const found=credentialAt(child,[...path,key]);if(found)return found
  }
  return null
 }
 return typeof value==='string'&&credential(value)?{path,text:value}:null
}
/** Why the import door can never store this definition, in plain words, or null when it can. The import kit treats a URL
 * with a user name or password, or with a query parameter whose name names a credential by its whole parts (`api_key`,
 * `access_token`, `sig`; never `keyword` or `author`), as a credential, and an import never stores one. Such an entry is
 * refused on its own; the rest of the file previews and applies. */
export function credentialRefusal(definition:unknown):string|null{
 if(!credential(definition))return null
 const found=credentialAt(definition,[])
 const path=(found?.path??[]).filter(part=>!/^\d+$/.test(part)),field=path.join('.'),place=field==='url'?'its URL':field?`its “${field.slice(0,60)}” value`:'it'
 const after='an import treats that as a credential and never stores it. Add or change this monitor in the editor instead.'
 if(!found?.text)return field?`its “${field.slice(0,60)}” field is named like a credential; ${after}`:`it carries a credential; ${after}`
 let url:URL|null=null
 try{url=new URL(found.text,'https://credential-check.invalid')}catch{/* Not a URL: described as a value below. */}
 if(url&&(url.username||url.password))return `${place} carries a user name or password; ${after}`
 const key=url&&[...url.search.slice(1).split('&'),...decodedCredentialText(url.search).slice(1).split('&')].map(pair=>pair.split('=')[0]).find(key=>credentialQueryKey(key))
 if(key!==undefined&&key!==null)return `${place} has a query parameter named “${decodedCredentialText(key).slice(0,40)}”, which names a credential; ${after}`
 return `${place} reads as a credential; ${after}`
}
/** A read-only preview of an installation with no runner yet assumes the first one an apply establishes. */
export function planned(state:PlanState,source:Source,namespace:string,items:PlanItem[],requireRunner=true){
 return planEntries(state,items,{requireRunner,workerCadence:source!==DEFINITION_SOURCE,keepExisting:source!==DEFINITION_SOURCE,idFor:item=>targetIdFor(source,namespace,item.sourceId!),refusal:credentialRefusal})
}
function result(entry:PlanEntry):MappingResult{
 const unmapped=entry.differences.map(reason=>({reason}))
 if(entry.action==='refused'||entry.action==='unsupported')return {effects:[],rejection:entry.reason,unmapped}
 if(!entry.definition)return {effects:[],unmapped:[{reason:UNCHANGED},...unmapped]}
 return {effects:[{targetKind:'monitor',targetId:entry.monitorId!,value:entry.definition,...(entry.expectedRevision?{expectedRevision:entry.expectedRevision}:{})}],unmapped}
}
/** A fresh parser and mapping for a listed namespace, or null. The mapping plans the
 * whole bundle together, as the move-in screen always has: names, limits and flows
 * count across every entry. Parsing a bundle again starts a fresh plan. */
export async function importSource(env:Bindings,namespace:string):Promise<ImportDoorSource|null>{
 const source=sourceOf(namespace)
 if(!source)return null
 if(!source.importer)return {parse(value){const history=historyRecord(value);return {kind:'history',sourceId:'log',payload:{provenance:history.provenance,rows:history.rows,columns:history.columns}}},
  mapping:{version:source.mapping,map(record){const rows=Number((record.payload as any)?.rows);return {effects:[],unmapped:[{reason:`${rows.toLocaleString('en-US')} rows, provenance: UptimeRobot log export, not stored as evidence. History never becomes Uptime checks, incidents or uptime figures.`}]}}}}
 const state=await planState(env),items=new Map<string,PlanItem>()
 let entries:Map<string,PlanEntry>|null=null
 const mapping:ImportMapping={version:source.mapping,map(record){
  if(!entries){const list=[...items.values()],planned_=planned(state,source,namespace,list);entries=new Map(list.map((item,i)=>[item.sourceId!,planned_[i]]))}
  const entry=entries.get(record.sourceId)
  if(!entry)return {effects:[],rejection:'This record was not read from the uploaded source.'}
  return result(entry)
 }}
 return {mapping,parse(value:Json,line:number):ParsedRecord[]{
  if(line===0){items.clear();entries=null}
  return lineEntries(source,value,line).map(item=>{items.set(item.sourceId,item);return {kind:'monitor',sourceId:item.sourceId,payload:payloadOf(item.value),pointer:`/${line}/${item.index}`}})
 }}
}
