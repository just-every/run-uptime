import type { AvailabilityBuckets } from './availability-buckets.server.ts'
// @ts-ignore Shared region names for assignments pinned to a region.
import { regionLabel } from './region.mjs'
import type { LatencyStatistics } from './reports/latency-series.ts'

const DAY = 86_400_000
const noSamples:LatencyStatistics = {count:0,minMs:null,meanMs:null,p50Ms:null,p95Ms:null,p99Ms:null,maxMs:null}

type Histogram=Map<number,number>
function addSample(values:Histogram,value:number){
  values.set(value,(values.get(value)??0)+1)
}

/** One counted response time: the final result of a selected check location in a valid scheduled check. */
export type LatencySample={
  slot:string;revision:number;dueAt:number;intervalMs:number;slotPassed:boolean
  probe:string;at:number;duration:number;locationLabel?:string
}

/** Nearest-rank statistics of a list of response times. */
export function durationStatistics(durations:Iterable<number>):LatencyStatistics{
  const values:Histogram=new Map()
  for(const duration of durations)addSample(values,duration)
  return statistics(values)
}

function statistics(values:Histogram):LatencyStatistics{
  if(!values.size)return noSamples
  const sorted=[...values.entries()].sort((a,b)=>a[0]-b[0])
  const count=sorted.reduce((sum,[,frequency])=>sum+frequency,0)
  const ranks=[Math.ceil(count/2),Math.floor((95*count+99)/100),Math.floor((99*count+99)/100)]
  const percentiles:number[]=[]
  let sum=0,seen=0
  for(const [value,frequency]of sorted){
    sum+=value*frequency
    seen+=frequency
    while(percentiles.length<ranks.length&&ranks[percentiles.length]<=seen)percentiles.push(value)
  }
  return {count,minMs:sorted[0][0],meanMs:sum/count,p50Ms:percentiles[0],p95Ms:percentiles[1],
    p99Ms:percentiles[2],maxMs:sorted[sorted.length-1][0]}
}

type Span={startsAt:number;endsAt:number}
const overlap=(start:number,end:number,spans:Span[])=>{
  let total=0
  for(const span of spans)total+=Math.max(0,Math.min(end,span.endsAt)-Math.max(start,span.startsAt))
  return total
}

export type ScheduledCheck={
  slotId:string; revision:number; dueAt:number; completedAt:number|null; intervalMs:number
  result:'passing'|'not_passing'|'unknown'; expiresAt:number|null; coverage:Span|null
}

/** `sample`, in metrics mode, receives each response time the latency statistics count. */
export async function summarizeAvailability(buckets:AvailabilityBuckets,from:number,to:number,mode:'overview'|'day'|'metrics',sample?:(value:LatencySample)=>void,check?:(value:ScheduledCheck)=>void){
  const recent=mode!=='metrics'
  const starts=mode==='overview'?[to-DAY,from]:[from]
  const totals=starts.map(()=>({up:0,notPassing:0,paused:0,maintenance:0}))
  const revisions=new Map(buckets.revisions.map(r=>[r.revision,r]))
  const maintenance=buckets.revisions.flatMap(r=>r.maintenance)
  const pauses=buckets.revisions.filter(r=>r.definition.enabled===false)
  let nextCompleted=Infinity,lastCheckAt:number|null=null,responseDurationMs:number|null=null
  const allSamples:Histogram=new Map(),byProbe=new Map<string,Histogram>()
  for await(const page of buckets.pages)for(const [id,dueAt,revisionNumber,status,enabled,interval,evidence] of page){
    const revision=revisions.get(revisionNumber)
    if(!revision)continue
    const [completedAt,duration,expiresAt,latestHeartbeat,latestAttempt,passing,isValid,heartbeatExpires,,probes]=evidence
    const completion=completedAt??-Infinity
    // isValid already requires every configured canary to pass. Its clock
    // can follow both the last target and the report end. Target completions
    // place samples and start coverage. Check attempts against the actual
    // next revision because endsAt is clipped to the report.
    const evidenceThrough=Math.max(to,completion)
    const validSlot=isValid&&completion>=dueAt&&
      (latestAttempt??-Infinity)<=Math.min(evidenceThrough,revision.nextRevisionAt??Infinity)&&
      (latestHeartbeat??-Infinity)<=evidenceThrough
    const validAtEnd=validSlot&&completion<=to
    if(id===buckets.latest){
      if(Number.isSafeInteger(completion)&&completion<=to)lastCheckAt=completion
      if(validAtEnd&&duration!==null&&Number.isSafeInteger(duration)&&duration>=0)responseDurationMs=duration
    }
    const activeFrom=enabled!==0?revision.startsAt:revision.endsAt
    const coverageStart=Math.max(completion,activeFrom)
    const expiry=Math.min(completion+interval,expiresAt??Infinity,passing?heartbeatExpires??Infinity:Infinity)
    const coverageEnd=Math.min(to,revision.endsAt,nextCompleted,expiry)
    if(completedAt!==null)nextCompleted=Math.min(nextCompleted,completion)
    // Intake validates the canary against the claim. Coverage begins at actual completion,
    // so evidence from a late claim still leaves its preceding gap Unknown.
    if(check&&dueAt<to){
      const usable=validAtEnd&&status==='complete'&&completion<to
      const startsAt=Math.max(from,coverageStart)
      check({slotId:id,revision:revisionNumber,dueAt,intervalMs:interval,
        completedAt:completion<to?completedAt:null,
        result:usable?(passing?'passing':'not_passing'):'unknown',
        expiresAt:usable?expiry:null,
        coverage:usable&&coverageEnd>startsAt?{startsAt,endsAt:coverageEnd}:null})
    }
    if(!validSlot||status!=='complete')continue
    if(validAtEnd&&coverageEnd>coverageStart){
      for(const [index,start]of starts.entries()){
        const clipped=Math.max(coverageStart,start)
        // The arbitrary-period report measures maintenance over its full
        // underlying span before clipping. Overview clips both at its edge.
        const excluded=overlap(recent?clipped:coverageStart,coverageEnd,maintenance)
        const duration=Math.max(0,coverageEnd-clipped-excluded)
        totals[index][passing?'up':'notPassing']+=duration
      }
    }
    if(recent)continue
    for(const [probe,at,elapsed] of probes){
      if(at<from||at>=to||at<activeFrom||maintenance.some(span=>at>=span.startsAt&&at<span.endsAt))continue
      let values=byProbe.get(probe)
      if(!values){values=new Map();byProbe.set(probe,values)}
      addSample(values,elapsed);addSample(allSamples,elapsed)
      if(sample){
        // A probe ID can be reassigned. Only its own check revision names this sample.
        const assigned=revision.definition.assignments?.[probe]
        sample({slot:id,revision:revisionNumber,dueAt,intervalMs:interval,slotPassed:!!passing,
          probe,at,duration:elapsed,locationLabel:assigned?.region?regionLabel(assigned.region):assigned?.networkLabel})
      }
    }
  }
  for(const [index,start]of starts.entries()){
    totals[index].paused=overlap(start,to,pauses)
    totals[index].maintenance=overlap(start,to,maintenance)
  }
  return {totals,lastCheckAt,responseDurationMs,latency:statistics(allSamples),
    locations:new Map([...byProbe].map(([probe,values])=>[probe,statistics(values)]))}
}
