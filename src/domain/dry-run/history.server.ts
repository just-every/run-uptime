import type {Bindings} from '../control.server.ts'
import {watchedTarget} from '../pingdom-move/watched.ts'
import {BUCKET_REACH,quietKeys} from '../quiet-checks.ts'
import {ReportInputError} from '../reports/period.ts'
import {refuse,sourceInstant,sourceText} from '../source-history/model.ts'
import {FAILURES,type Failed} from './failures.ts'

export const EVENT_LIMIT=300,PERIOD_DAYS=366
export type OldOutage={monitorIds:string[];address:string;from:number;to:number|null;alertedAt:number|null;note:string;
 /** The old service is known to have reached nobody, unlike an alert time that was not given. */
 toldNobody:boolean;
 /** What the old check found wrong, or all it may have been. Null when nobody said. */
 failed:Failed|null;
 /** How much older than its recorded start the outage can be, as the old service notices it late. */
 startLagMs:number;
 /** How many of the given events were this same outage. */
 listed:number}
export type Watched={id:string;definition:any;enabled:boolean;name:string;nextDue:number;firstCheckAt:number|null}
export type History={service:string;outages:OldOutage[];outside:number;
 /** What the imported history covers, by monitor. Null when the events were given with the request. */
 covered:Map<string,{from:number;to:number}>|null}

/** Monitors whose incidents this installation raises itself. Followed services raise dependency notices instead. */
export async function comparableMonitors(env:Bindings):Promise<Watched[]>{
 // Maintenance can pack even the first pass. Buckets of different widths can overlap, but no check
 // in the oldest bucket can be as late as its start plus BUCKET_REACH. Also include the pending tail.
 const firstBuckets=`b.starts_at<(SELECT MIN(starts_at) FROM availability_buckets WHERE monitor_id=watched.id)+${BUCKET_REACH}`
 const rows=await env.DB.prepare(`SELECT watched.id,watched.definition,watched.next_due,json_extract(watched.edit_definition,'$.name') AS name,json_extract(watched.edit_definition,'$.enabled') AS enabled,
   (SELECT MIN(due_at) FROM (
     SELECT (SELECT due_at FROM slots s INDEXED BY slots_monitor WHERE s.monitor_id=watched.id AND s.manual=0 ORDER BY s.due_at LIMIT 1) AS due_at
     UNION ALL SELECT due_at FROM (${quietKeys('watched.id',firstBuckets)})
   )) AS first_check
  FROM checking_monitors watched WHERE NOT EXISTS(SELECT 1 FROM followed_services f WHERE f.monitor_id=watched.id) ORDER BY watched.id`).all<any>()
 return rows.results.map(row=>({id:row.id,definition:JSON.parse(row.definition),enabled:Boolean(row.enabled),name:row.name,nextDue:row.next_due,firstCheckAt:row.first_check}))
}

const target=(definition:any)=>watchedTarget(definition?.type==='keyword'||definition?.type==='http'?{...definition,method:'GET'}:definition)
/** What an old service's address can mean here: a web address as written, or a bare host or host and port. */
function targets(address:string){
 if(/^https?:\/\//i.test(address))return [target({type:'http',url:address})]
 const port=/^([^/:]+):(\d{1,5})$/.exec(address)
 return [...['https://','http://'].map(scheme=>target({type:'http',url:scheme+address})),target({type:'ping',ping:{host:address}}),
  ...(port?[target({type:'tcp',tcp:{host:port[1],port:Number(port[2])}})]:[])]
}
export const monitorAddress=(definition:any)=>definition.url||target(definition)?.replace(/^\w+ /,'')||definition.type

function given(input:any,monitors:Watched[],from:number,to:number):History{
 if(input.events.length>EVENT_LIMIT)refuse(`One dry run takes at most ${EVENT_LIMIT} events. Send a shorter period.`)
 const now=Date.now()
 let outside=0
 const outages=input.events.flatMap((event:any,index:number):OldOutage[]=>{
  const label=`Event ${index+1}`,start=sourceInstant(event.from,label+' from'),end=event.to==null?null:sourceInstant(event.to,label+' to')
  const alertedAt=event.alertedAt==null?null:sourceInstant(event.alertedAt,label+' alertedAt')
  if(end!==null&&end<start)refuse(`${label} ends before it starts`)
  if(end!==null&&end>now)refuse(`${label} ends in the future`)
  if(alertedAt!==null&&alertedAt<start)refuse(`${label} alerted before it started`)
  if((event.address===undefined)===(event.monitorId===undefined))refuse(`${label} needs either address or monitorId`)
  if(event.monitorId!==undefined&&!monitors.some(m=>m.id===event.monitorId))refuse(`${label} names a monitorId that is not in Uptime`)
  if(start>=to||(end!==null&&end<=from)){outside++;return []}
  const keys=event.address===undefined?[]:targets(event.address.trim())
  const found=event.address===undefined?monitors.filter(m=>m.id===event.monitorId):monitors.filter(m=>{const key=target(m.definition);return key!==null&&keys.includes(key)})
  return [{monitorIds:found.map(m=>m.id),address:event.address?.trim()??monitorAddress(found[0].definition),from:start,to:end,alertedAt,toldNobody:event.alertedAt===null,startLagMs:event.startLagMs??0,listed:1,
   failed:event.failures?.length?{failures:FAILURES.filter(f=>event.failures.includes(f)),slowerThanMs:event.slowerThanMs??null,expected:event.expectedText??null}:null,note:sourceText(event.note,label+' note').slice(0,300)}]
 })
 return {service:sourceText(input.service,'service').trim()||'the old service',outages:once(outages),outside,covered:null}
}
/** Overlapping pages of an export list one outage twice. The same address down from and to the same moments is one outage. */
function once(outages:OldOutage[]){
 const known=new Map<string,OldOutage>()
 for(const outage of outages){
  const key=JSON.stringify([outage.monitorIds.length?outage.monitorIds:outage.address,outage.from,outage.to]),first=known.get(key)
  if(!first){known.set(key,outage);continue}
  const alerts=[first.alertedAt,outage.alertedAt].filter(at=>at!==null)
  Object.assign(first,{listed:first.listed+1,alertedAt:alerts.length?Math.min(...alerts):null,toldNobody:first.toldNobody&&outage.toldNobody,failed:first.failed??outage.failed,startLagMs:Math.max(first.startLagMs,outage.startLagMs),note:[...new Set([first.note,outage.note])].filter(Boolean).join('; ').slice(0,300)})
 }
 return [...known.values()]
}

/** The outages an earlier import stored. An open Pingdom outage is known only up to the end of its capture. */
async function imported(env:Bindings,monitors:Watched[],from:number,to:number):Promise<History>{
 const batches=(await env.DB.prepare('SELECT source,monitor_id,MIN(coverage_from) AS covered_from,MAX(coverage_to) AS covered_to FROM source_history_batches GROUP BY source,monitor_id').all<any>()).results
 if(!batches.length)throw new ReportInputError('No history of an old service is imported here. Send its outages in events.','no_old_history')
 const rows=(await env.DB.prepare(`SELECT DISTINCT monitor_id,started_at,ended_at,root_cause FROM (
  SELECT r.monitor_id,r.started_at,COALESCE(r.ended_at,CASE WHEN r.source='Pingdom' THEN b.coverage_to END) AS ended_at,r.root_cause
  FROM source_history_rows r JOIN source_history_batches b ON b.id=r.batch_id AND b.monitor_id=r.monitor_id
  WHERE r.kind IN ('down','incident') AND r.started_at<?)
  WHERE ended_at IS NULL OR ended_at>? ORDER BY started_at LIMIT ?`).bind(to,from,EVENT_LIMIT+1).all<any>()).results
 if(rows.length>EVENT_LIMIT)throw new ReportInputError(`The imported history holds more than ${EVENT_LIMIT} outages in this period. Choose a shorter period.`,'period_too_long')
 const byId=new Map(monitors.map(m=>[m.id,m]))
 const outages=rows.filter(row=>byId.has(row.monitor_id)).map((row):OldOutage=>({monitorIds:[row.monitor_id],
  address:monitorAddress(byId.get(row.monitor_id)!.definition),from:row.started_at,to:row.ended_at,alertedAt:null,toldNobody:false,failed:null,startLagMs:0,listed:1,note:String(row.root_cause??'').slice(0,300)}))
 const covered:NonNullable<History['covered']>=new Map()
 for(const batch of batches){
  const known=covered.get(batch.monitor_id)
  covered.set(batch.monitor_id,{from:Math.min(known?.from??Infinity,batch.covered_from),to:Math.max(known?.to??0,batch.covered_to)})
 }
 return {service:[...new Set(batches.map(b=>b.source))].join(' and '),outages,outside:0,covered}
}

export async function oldHistory(env:Bindings,input:any,monitors:Watched[],from:number,to:number){
 const history=input.events===undefined?await imported(env,monitors,from,to):given(input,monitors,from,to)
 history.outages.sort((a,b)=>a.from-b.from)
 return history
}
