import {availabilityBucketReports} from '../availability-buckets.server.ts'
import {summarizeAvailability,type LatencySample} from '../availability-rollup.ts'
import {windowMetrics} from '../availability.server.ts'
import {latencySeries,type LatencyOptions} from './latency-series.ts'
import type {ReportPeriod} from './period.ts'

// A period's coverage and response times come from each check's stored availability record (availability_buckets.slots,
// one row per bucket of up to 360 checks), the same records the console overview and metrics scrape read. Rebuilding
// every check from its evidence instead read about 150 D1 rows per check, enough to overload D1 (fault #69).
async function read(db:D1Database,id:string,period:ReportPeriod,latency:boolean){
  const [evidence]=await availabilityBucketReports(db,[id],period.from,period.to,true,async data=>{
    const samples:LatencySample[]=[]
    const {totals:[total]}=await summarizeAvailability(data,period.from,period.to,'metrics',latency?sample=>{samples.push(sample)}:undefined)
    return {availability:windowMetrics(total.up,total.notPassing,period.to-period.from,total.paused,total.maintenance),samples}
  })
  return evidence
}

export async function periodAvailability(db:D1Database,id:string,period:ReportPeriod){
  return (await read(db,id,period,false)).availability
}

export async function periodEvidence(db:D1Database,id:string,period:ReportPeriod,options:LatencyOptions){
  const {availability,samples}=await read(db,id,period,true)
  return {availability,latency:latencySeries(samples,period,options)}
}
