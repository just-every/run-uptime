import type {BulkUptime} from './bulk.server.ts'
import {NO_IMPORT,cutoverWords,sourceWords} from '../source-history/figure-source.ts'
import type {ReadSource} from '../source-history/read-selection.ts'
import type {incidentList} from '../incident-list.server.ts'

function cell(value:unknown) {
 let text=value===null||value===undefined?'':typeof value==='object'?JSON.stringify(value):String(value)
 if(typeof value==='string'&&/^\s*[=+@-]/.test(text))text="'"+text
 return /[",\r\n]/.test(text)?'"'+text.replaceAll('"','""')+'"':text
}
const csv=(rows:unknown[][])=>rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'

/** Export exactly this cursor page; handlers expose nextCursor in a Link header. */
export function incidentListCsv(page:Awaited<ReturnType<typeof incidentList>>) {
 return csv([['id','monitor_id','monitor_name','started_at','ended_at','duration_seconds','cause','failed_locations','state','owner_id','root_cause_category_id','root_cause_category','root_cause','source','history_through','source_state'],
  ...page.items.map(row=>[row.id,row.monitorId,row.monitorName,row.startedAt,row.endedAt,row.durationSeconds,row.cause,row.failedLocations,row.state,row.ownerId,row.rootCause.categoryId,row.rootCause.categoryLabel,row.rootCause.text,row.source,'historyThrough' in row?row.historyThrough:null,'sourceState' in row?row.sourceState:null])])
}

export function bulkUptimeCsv(result:BulkUptime) {
 // Two rows can both read Uptime: all its checks, and those from the cutover on. Only then do the last two columns exist.
 const imported=result.monitors.some(row=>row.figureSource)
 const sourceRows=result.monitors.flatMap(row=>{const h=row.sourceHistory;if(!h)return []
  const names=h.segments.map(s=>s.source),cutover=cutoverWords(h.cutover,result.period.timeZone)
  const segments=[...h.segments.map(s=>({...s,words:sourceWords(s.source as ReadSource,names)})),{...h.uptimeSegment,words:sourceWords('Uptime',names)},...(h.blended?[{...h.blended,words:sourceWords('blended',names)}]:[])]
  return segments.map(s=>[row.monitor.id,row.monitor.name,result.period.from,result.period.to,result.period.timeZone,s.uptimePercent,s.denominatorMs/1000,s.upMs/1000,s.notPassingMs/1000,'','','','','','',h.policy,s.label,s.words,cutover])})
 return csv([['monitor_id','monitor_name','from','to','time_zone','availability_percent','observed_seconds','up_seconds','down_seconds','unknown_seconds','paused_seconds','maintenance_seconds','slow_seconds','incident_count','incident_duration_seconds','denominator_policy','source',...(imported?['figure_source','cutover']:[])],
  ...result.monitors.map(row=>[row.monitor.id,row.monitor.name,result.period.from,result.period.to,result.period.timeZone,row.availability.uptimePercent,
   row.seconds.observed,row.seconds.up,row.seconds.down,row.seconds.unknown,row.seconds.paused,row.seconds.maintenance,row.seconds.slow,row.incidentSummary.count,row.incidentSummary.durationInPeriodMs/1000,row.denominatorPolicy,result.source,...(imported?[(row.figureSource??NO_IMPORT).source,(row.figureSource??NO_IMPORT).cutover]:[])]),...sourceRows])
}
