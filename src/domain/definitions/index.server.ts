import {DEFINITION_FORMAT,DefinitionFileError,boundDefinitionText,jsonValues,captureOf} from './format.ts'
import {recogniseHistory} from './history.ts'
import {withholdText} from './withhold.ts'
import {HISTORY_SOURCE,selectImporter,type Importer} from './importers/index.ts'
import {planCounts,planDigest,fieldReport,type PlanEntry} from './plan.server.ts'
import {reviewedSettings} from './apply.server.ts'
// @ts-ignore Shared immutable runner definition digest.
import {flowDigest} from '../flow.mjs'
export {undoBatch,listBatches} from './apply.server.ts'
export {exportDefinitions} from './export.server.ts'

/** Which source a file is, refusing what no importer reads with the reason. Writes nothing.
 * The move-in screen and the local command name this source to the import door. */
export function recogniseSource(text:string,source='auto'):string{
 boundDefinitionText(text)
 const capture=captureOf(text,source)
 if(capture)return capture.source
 const importer=selectImporter(text,source)
 if(!importer){
  if((source==='auto'||source===HISTORY_SOURCE)&&recogniseHistory(text))return HISTORY_SOURCE
  // A JSON file no importer recognises: name the JSON error first, if there is one.
  if(source==='auto'&&/^\s*[[{]/.test(text))jsonValues(text,'file')
  throw new DefinitionFileError(source===HISTORY_SOURCE?'This is not a recognised UptimeRobot log export (CSV with a date or time column and an event column).':'This file is not a supported monitor export. For UptimeRobot monitors, save the JSON response from API v3 GET /monitors (https://api.uptimerobot.com/v3/monitors?limit=200), including every nextLink page; a Friendly Name,URL/IP,Type,Interval (min) CSV is not supported. See /docs/moving-from-uptimerobot. For Uptime, Pingdom, Better Stack and Site24x7, use the saved JSON formats listed under Import a file. URL lists and CSV with a url header belong in New monitor › Paste many URLs or a CSV. Only UptimeRobot event-log CSV is read here, as history only.')
 }
 importer.entries(text)
 return importer.source
}
/** A chosen file's source and its text with request secrets withheld (see withhold.ts): the text the move-in screen and
 * the local command upload to the import door. Writes nothing. */
export function recogniseFile(file:string,source='auto'){
 const text=withholdText(boundDefinitionText(file))
 return {source:recogniseSource(text,source),text}
}
const outcomeCounts=(entries:{action:string;differences:string[]}[])=>({
 importable:entries.filter(e=>['create','unchanged','change'].includes(e.action)&&!e.differences.length).length,
 withDifferences:entries.filter(e=>['create','unchanged','change'].includes(e.action)&&e.differences.length).length,
 unsupported:entries.filter(e=>e.action==='unsupported').length,
 refused:entries.filter(e=>e.action==='refused').length,
})
// List pages keep their source order, even when names or IDs repeat. Only
// the original data rows have positions. Generated checks consume no row.
function listPositions(documents:unknown[],entries:PlanEntry[]){
 const array=documents.length===1&&Array.isArray(documents[0])?documents[0]:null
 const pages=array??documents
 if(!pages.every(page=>Array.isArray(page?.data)))return []
 const rows=pages.flatMap((page,p)=>{
  const root=array?`/${p}`:pages.length>1?`/documents/${p}`:''
  return Array.from({length:page.data.length},(_,i)=>({
   sourcePath:`${root}/data/${i}`,sourcePosition:pages.length>1?`Page ${p+1}, row ${i+1}`:`Row ${i+1}`,
  }))
 })
 if(rows.length!==entries.filter(entry=>!entry.companionOf).length)return []
 let row=0
 return entries.map(entry=>entry.companionOf?undefined:rows[row++])
}
/** The preview the move-in screen and the local command show: counts, then each entry. */
export async function definitionView(importer:Importer,entries:PlanEntry[],monitorCount:number,digest?:string,documents:unknown[]=[]){
 const report=importer.source==='pingdom'||documents.some((doc:any)=>doc?.format==='uptime.incumbent-capture.v1')?fieldReport(documents,entries):undefined
 const reported=entries.map(entry=>{const fields=report?.fields.filter(f=>f.sourceId===entry.sourceId&&['unsupported','withheld','lossy','refused'].includes(f.disposition))??[];return {...entry,differences:[...entry.differences,...(fields.length?[`Field dispositions: ${fields.map(f=>`${f.path} (${f.disposition})`).join('; ')}. See the field report for reasons and targets.`]:[])]}})
 const native=importer.source===DEFINITION_FORMAT
 const positions=native||report?[]:listPositions(documents,entries)
 const reviewDigest=await planDigest(importer.source,monitorCount,entries,native?documents:undefined)
 return {kind:'definitions' as const,source:importer.source,sourceLabel:importer.label,digest:digest??reviewDigest,
  fieldReport:report,reviewDigest,counts:planCounts(entries),outcomes:outcomeCounts(entries),
  entries:await Promise.all(reported.map(async({definition,expectedRevision,...entry},i)=>({...entry,...positions[i],...(definition?{target:{
   ...(native?reviewedSettings(definition):{}),
   type:definition.type,network:definition.network,privateGrantRef:definition.privateGrantRef??null,assertions:definition.assertions,url:definition.url||null,service:definition.service??null,intervalMs:definition.intervalMs,probes:definition.probes,credentialRef:definition.request?.credentialRef??null,tlsTrust:definition.tlsTrust??null,...(definition.heartbeat?{heartbeat:definition.heartbeat}:{}),...(definition.flow?{flow:{digest:await flowDigest(definition.flow),intent:definition.flow.intent,browser:definition.flow.browser,device:definition.flow.device,steps:definition.flow.steps.length,outcomes:definition.flow.outcomes.length}}:{})}}:{})})))}
}
