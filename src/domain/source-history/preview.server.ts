import type {Bindings} from '../control.server.ts'
import {boundDefinitionText,canonical,sha256} from '../definitions/format.ts'
import {sourceOf,targetIdFor} from '../business-import/mapping.server.ts'
import {BUSINESS_DESTINATION,DOOR_KEY} from '../business-import/context.server.ts'
import {parseHistoryCsv} from './csv.ts'
import {parseHistoryJson} from './json.ts'
import {capturedRows,eventId} from './intervals.ts'
import {union,type Span} from './segments.server.ts'
import {SOURCE,type HistoryRow} from './model.ts'
export type StoredHistoryRow={monitor_id:string;source:string;source_row_id:string;batch_id:string;kind:HistoryRow['kind'];started_at:number;ended_at:number|null;response_ms:number|null;source_duration_seconds:number|null;author:string;comments:string;root_cause:string;included:number}
export const rowValue=(row:HistoryRow,monitorId:string)=>({monitor_id:monitorId,source:SOURCE,source_row_id:row.sourceRowId,kind:row.kind,started_at:row.startedAt,ended_at:row.endedAt,response_ms:row.responseMs,source_duration_seconds:row.sourceDurationSeconds,author:row.author,comments:row.comments,root_cause:row.rootCause,included:Number(row.included)})
export async function historyPlan(env:Bindings,text:string,context:any={}){
 boundDefinitionText(text)
 const file=/^\s*[[{]/.test(text)?await parseHistoryJson(text,context):await parseHistoryCsv(text,context),fileDigest=await sha256(text)
 const monitors=(await env.DB.prepare('SELECT id,revision,definition FROM monitors ORDER BY id').all<{id:string;revision:number;definition:string}>()).results
 const provenance=(await env.DB.prepare("SELECT json_extract(p.record_json,'$.sourceId') source_id,p.target_id FROM ik_provenance p JOIN ik_door_plans d ON d.job_id=p.job_id WHERE p.destination=? AND p.target_kind='monitor' AND p.reversed=0 AND d.installation_id=? AND d.namespace='uptimerobot' ORDER BY source_id,p.target_id").bind(BUSINESS_DESTINATION,DOOR_KEY).all<{source_id:string;target_id:string}>()).results
 const retained=(await env.DB.prepare('SELECT source_monitor_id,monitor_id FROM source_history_batches WHERE source=? ORDER BY monitor_id,id').bind(SOURCE).all<{source_monitor_id:string;monitor_id:string}>()).results
 const old=(await env.DB.prepare(`SELECT r.*,${eventId} AS event_id,b.source_monitor_id,b.coverage_from,b.coverage_to
  FROM ${capturedRows} ORDER BY r.monitor_id,r.source,r.source_row_id`)
  .all<StoredHistoryRow & {event_id:string;source_monitor_id:string;coverage_from:number;coverage_to:number}>()).results
 const cutovers=(await env.DB.prepare('SELECT * FROM source_history_cutovers ORDER BY monitor_id').all()).results
 // All captures of one open event contain its start. Compare their extent only
 // after matching both the identity and the original source content.
 const known=new Map<string,{value:string;sourceMonitorId:string;from:number;to:number}>()
 // Observed time is the union of the batches that hold an event other than a response sample.
 const observed=new Map<string,Map<string,Span>>()
 for(const {batch_id,event_id,source_monitor_id,coverage_from,coverage_to,...row} of old){
  if(row.source!==SOURCE)continue
  if(row.kind!=='response')observed.set(row.monitor_id,(observed.get(row.monitor_id)??new Map<string,Span>()).set(batch_id,[coverage_from,coverage_to]))
  const key=JSON.stringify([row.monitor_id,event_id]),prior=known.get(key)
  if(prior){prior.from=Math.min(prior.from,coverage_from);prior.to=Math.max(prior.to,coverage_to)}
  else known.set(key,{value:JSON.stringify(canonical({...row,source_row_id:event_id})),sourceMonitorId:source_monitor_id,from:coverage_from,to:coverage_to})
 }
 const dates=new Map<string,{dateFrom:number;dateTo:number}>()
 for(const r of file.rows){
  const prior=dates.get(r.sourceMonitorId)
  dates.set(r.sourceMonitorId,{dateFrom:Math.min(prior?.dateFrom??Infinity,r.startedAt),dateTo:Math.max(prior?.dateTo??0,r.endedAt??r.startedAt)})
 }
 const coverage=new Map([...observed].map(([id,spans])=>[id,union([...spans.values()])]))
 const adds=(id:string,from:number,to:number)=>to>from&&!coverage.get(id)?.some(([a,b])=>a<=from&&to<=b)
 const seen=new Map<string,string>()
 const entries=file.rows.map(row=>{
  const migrated=provenance.filter(p=>p.source_id===row.sourceMonitorId).map(p=>p.target_id),portable=retained.filter(p=>p.source_monitor_id===row.sourceMonitorId).map(p=>p.monitor_id)
  const deterministic=targetIdFor(sourceOf('uptimerobot')!,'uptimerobot',row.sourceMonitorId)
  const ids=[...new Set(migrated.length?migrated:portable.length?portable:monitors.some(m=>m.id===deterministic)?[deterministic]:[])]
  const monitor=ids.length===1?monitors.find(m=>m.id===ids[0]):undefined
  const stored=monitor?known.get(JSON.stringify([monitor.id,row.sourceRowId])):undefined
  const key=JSON.stringify([row.sourceMonitorId,row.sourceRowId]),value=JSON.stringify(canonical(rowValue(row,monitor?.id??'')))
  const duplicate=seen.get(key)
  let action='create'
  if(duplicate)action=duplicate===value?'unchanged':'conflict'
  else if(!monitor)action='unmapped'
  else if(stored)action=stored.sourceMonitorId===row.sourceMonitorId&&stored.value===value?'unchanged':'conflict'
  seen.set(key,value)
  const {dateFrom,dateTo}=dates.get(row.sourceMonitorId)!
  const from=file.coverageExplicit?file.coverageFrom:dateFrom,to=file.coverageExplicit?file.coverageTo:dateTo
  const open=row.endedAt===null&&row.kind!=='up'
  const observation=monitor&&stored&&!duplicate&&action==='unchanged'&&row.kind!=='response'
   ?{from,to,extendsCoverage:open?from<stored.from||to>stored.to:adds(monitor.id,from,to)}:undefined
  return {...row,...(observation?{observation}:{}),monitorId:monitor?.id??null,monitorName:monitor?JSON.parse(monitor.definition).name:null,revision:monitor?.revision??null,action,
   ...(action==='unmapped'?{reason:row.sourceMonitorId?`Source monitor ${row.sourceMonitorId} (${row.name||'unnamed'}) was not migrated or has no unique retained mapping`:`${row.line}: ${row.name||'unnamed monitor'} has no source monitor ID`}:action==='conflict'?{reason:`${row.line}: source row ${row.sourceRowId} already exists with different content`}:{})}
 })
 // A replay needs no batch. If the monitor gets a batch, retain every outage in
 // the file so removing another batch cannot erase it from time this one observed.
 const changed=new Set(entries.filter(e=>e.action==='create'||e.observation?.extendsCoverage).map(e=>e.monitorId))
 // Known Up rows add no figure. Keep one only where the batch has no other event to hold its observed time.
 const held=new Set(entries.filter(e=>e.kind!=='response'&&(e.action==='create'||e.observation&&e.kind!=='up')).map(e=>e.monitorId))
 for(const e of entries)if(e.observation){
  if(!changed.has(e.monitorId)||e.kind==='up'&&held.has(e.monitorId))delete e.observation
  else held.add(e.monitorId)
 }
 const counts={create:entries.filter(e=>e.action==='create').length,unchanged:entries.filter(e=>e.action==='unchanged').length,unmapped:entries.filter(e=>e.action==='unmapped').length,conflict:entries.filter(e=>e.action==='conflict').length}
 const mapping=[...new Set(entries.map(e=>e.sourceMonitorId))].map(id=>{
  const rows=entries.filter(e=>e.sourceMonitorId===id),outages=rows.filter(r=>['down','incident'].includes(r.kind))
  return {sourceMonitorId:id,name:rows[0].name,monitorId:rows[0].monitorId,monitorName:rows[0].monitorName,rows:rows.length,...dates.get(id)!,outageCount:outages.length,totalDowntimeSeconds:outages.reduce((n,r)=>n+(r.endedAt===null?0:(r.endedAt-r.startedAt)/1000),0),sourceStatedDowntimeSeconds:outages.every(r=>r.sourceDurationSeconds!==null)?outages.reduce((n,r)=>n+r.sourceDurationSeconds!,0):null,unresolvedOutages:outages.filter(r=>r.endedAt===null).length}
 })
 const warnings=file.extractedAt===null?['Export or extraction time was not supplied; apply requires extractedAt context or an Exported At column.']:[]
 if(entries.some(e=>e.observation&&e.endedAt===null&&e.kind!=='up'))warnings.push('This batch retains additional observations of existing open outages. Their recovery times remain unknown.')
 if(entries.some(e=>e.observation?.extendsCoverage&&(e.endedAt!==null||e.kind==='up')))warnings.push('This file repeats known events over a longer period. The added period counts as observed time.')
 const digest=await sha256(JSON.stringify(canonical({fileDigest,capture:{extractedAt:file.extractedAt,coverageFrom:file.coverageFrom,coverageTo:file.coverageTo,explicit:file.coverageExplicit},monitors,provenance,retained,old,cutovers,entries})))
 return {kind:'history' as const,source:SOURCE,provenance:'UptimeRobot sourced history',stored:false,rows:entries.length,columns:file.columns,fileDigest,extractedAt:file.extractedAt,coverageFrom:file.coverageFrom,coverageTo:file.coverageTo,coverageExplicit:file.coverageExplicit,digest,reviewDigest:digest,counts,mapping,entries,warnings,note:'Sourced history is stored separately from monitoring evidence. No current state, incident, notification or follow-up is changed.'}
}
