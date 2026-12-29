import {availabilityBucketReports,type AvailabilityBuckets} from '../availability-buckets.server.ts'
import {summarizeAvailability,type LatencySample,type ScheduledCheck} from '../availability-rollup.ts'
import {windowMetrics} from '../availability.server.ts'
import {latencyChecks} from './latency-checks.server.ts'
import {latencySeries,type LatencyOptions} from './latency-series.ts'
import type {ReportPeriod} from './period.ts'

// Coverage arrives newest first, even across pages: the rollup caps each
// check at the next completion. Merge in revision exclusions in the same
// order so only the right edge of the next gap and the winner need keeping.
function unknownWindows({revisions}:AvailabilityBuckets,{from,to}:ReportPeriod){
  const exclusions=revisions.flatMap(({definition,startsAt,endsAt,maintenance})=>
    definition.enabled===false?[{startsAt,endsAt}]:maintenance)
    .filter(span=>span.endsAt>span.startsAt&&span.endsAt>from)
  let edge=to,total=0
  let longest:{from:number;to:number;durationMs:number}|null=null
  function cover({startsAt,endsAt}:{startsAt:number;endsAt:number}){
    if(endsAt<edge){
      const durationMs=edge-endsAt
      total+=durationMs
      // A tie replaces the later window with the earlier one.
      if(!longest||durationMs>=longest.durationMs)longest={from:endsAt,to:edge,durationMs}
    }
    edge=Math.min(edge,startsAt)
  }
  function check({coverage}:ScheduledCheck){
    if(!coverage)return
    while(exclusions.length&&exclusions.at(-1)!.endsAt>=coverage.endsAt)cover(exclusions.pop()!)
    cover(coverage)
  }
  function finish(unknownMs:number){
    while(exclusions.length)cover(exclusions.pop()!)
    cover({startsAt:from,endsAt:from})
    // Never publish a partial window as the maximum for a different total.
    return total===unknownMs?longest:undefined
  }
  return {check,finish}
}

// A period's coverage and response times come from each check's stored availability record (availability_buckets.slots,
// one row per bucket of up to 360 checks), the same records the console overview and metrics scrape read. Rebuilding
// every check from its evidence instead read about 150 D1 rows per check, enough to overload D1 (fault #69).
async function read(db:D1Database,id:string,period:ReportPeriod,details:boolean){
  const [evidence]=await availabilityBucketReports(db,[id],period.from,period.to,true,async data=>{
    const samples:LatencySample[]=[]
    const windows=details?unknownWindows(data,period):undefined
    const {totals:[total]}=await summarizeAvailability(data,period.from,period.to,'metrics',
      details?sample=>{samples.push(sample)}:undefined,windows?.check)
    const availability=windowMetrics(total.up,total.notPassing,period.to-period.from,total.paused,total.maintenance)
    return {availability,samples,longestUnknown:windows?.finish(availability.unknownMs)}
  })
  return evidence
}

export async function periodAvailability(db:D1Database,id:string,period:ReportPeriod){
  return (await read(db,id,period,false)).availability
}

export async function periodEvidence(db:D1Database,id:string,period:ReportPeriod,options:LatencyOptions){
  const {availability,samples,longestUnknown}=await read(db,id,period,true)
  const latency=await latencySeries(samples,period,options,options.checks?
    chosen=>latencyChecks(db,id,chosen,options.bucket==='raw'):undefined)
  return {availability,longestUnknown,latency}
}
