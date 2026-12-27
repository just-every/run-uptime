import type {Bindings} from '../control.server.ts'
import {credentialMonitorFilter} from '../api-keys/model.server.ts'
import {ReportInputError} from '../reports/period.ts'
import {sha256} from '../definitions/format.ts'
import {periodRows} from './intervals.ts'
/** A separate cursor space over source rows. No source incident acquires native follow-up authority. */
export async function sourceIncidentList(env:Bindings,params:URLSearchParams,now:number){
 const source=params.get('source')??'UptimeRobot'
 const limit=params.has('limit')?Number(params.get('limit')):50,cursor=params.get('cursor')
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new ReportInputError('Incident page size must be between 1 and 100')
 if(cursor!==null&&(!/^[1-9][0-9]*$/.test(cursor)||!Number.isSafeInteger(Number(cursor))))throw new ReportInputError('Invalid incident cursor')
 const instant=(value:string|null,fallback:number)=>value===null?fallback:/^\d+$/.test(value)?Number(value):Date.parse(value)
 const from=instant(params.get('from'),0),to=instant(params.get('to'),now),state=params.get('state')
 if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||from>=to||to>now)throw new ReportInputError('Incident range must satisfy 0 <= from < to <= now')
 if(state&&!['open','resolved'].includes(state))throw new ReportInputError(`Source “${source}” has no response state “${state}”`,'source_unavailable')
 if(params.has('rootCause'))throw new ReportInputError(`Source “${source}” root causes are source text, without Uptime category IDs`,'source_unavailable')
 const filter=credentialMonitorFilter(env,'m'),conditions=[filter.sql,'r.source=?'],values:unknown[]=[...filter.params,source]
 if(params.has('monitor')){conditions.push('r.monitor_id=?');values.push(params.get('monitor'))}
 if(params.has('tag')){conditions.push("EXISTS(SELECT 1 FROM json_each(json_extract(m.definition,'$.tags')) WHERE value=?)");values.push(params.get('tag'))}
 // Pingdom captures complete state intervals, including periods with zero outages.
 // Earlier adapters only establish incident availability with actual incident rows.
 const availabilityTable=source==='Pingdom'?'source_history_batches':'source_history_rows'
 const incidentKinds="r.kind IN ('down','incident')"
 const availabilityFilters=source==='Pingdom'?conditions:[...conditions,incidentKinds]
 const available=await env.DB.prepare(`SELECT 1 FROM ${availabilityTable} r JOIN monitors m ON m.id=r.monitor_id WHERE ${availabilityFilters.join(' AND ')} LIMIT 1`).bind(...values).first()
 if(!available)throw new ReportInputError(`Source “${source}” incidents are unavailable for the selected monitors`,'source_unavailable')
 conditions.push(incidentKinds)
 if(state)conditions.push(state==='open'?'r.ended_at IS NULL':'r.ended_at IS NOT NULL')
 const rows=(await env.DB.prepare(`${periodRows(conditions.join(' AND '),true)}
  ${cursor?'AND position<?':''} ORDER BY position DESC LIMIT ?`)
  .bind(...values,to,from,from,...(cursor?[Number(cursor)]:[]),limit+1).all<any>()).results,page=rows.slice(0,limit)
 const items=await Promise.all(page.map(async r=>{
  // A point needs a nonempty link window. The extra millisecond is only
  // the exclusive query bound, never observed time or a source recovery.
  const detailTo=r.ended_at??Math.min(to,Math.max(r.started_at+1,r.observed_end))
  const query=new URLSearchParams({from:String(r.started_at),to:String(detailTo),source,bucket:'1d'})
  return {
   id:'source:'+await sha256(JSON.stringify([r.monitor_id,r.source,r.event_id])),key:r.event_id,
   monitorId:r.monitor_id,monitorName:r.monitor_name,startedAt:r.started_at,endedAt:r.ended_at,
   durationSeconds:r.ended_at===null?null:(r.ended_at-r.started_at)/1000,cause:r.root_cause,failedLocations:[],
   state:r.ended_at===null?'open':'resolved',ownerId:null,rootCause:{categoryId:null,categoryLabel:null,text:r.root_cause},
   source:r.source,label:`source: ${r.source}`,author:r.author,comments:r.comments,sourceRowId:r.event_id,batchId:r.batch_id,
   detailUrl:`/api/v1/monitors/${encodeURIComponent(r.monitor_id)}/report?`+query,
  }
 }))
 return {items,nextCursor:rows.length>limit?String(page.at(-1).position):null,limit,from,to}
}
