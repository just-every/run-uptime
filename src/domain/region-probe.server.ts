import {DurableObject} from 'cloudflare:workers'
import type {Bindings} from './control.server.ts'
import type {ProbedSlot,ScheduledProbeTask} from './worker-probe-task.server.ts'
// @ts-ignore Shared managed-region vocabulary (PROBE-001).
import {HOSTED_REGIONS,regionLabel,regionOfColo,traceColo} from './region.mjs'

// PROBE-001: a hosted installation's own regional checks. Each region's checks run in one RegionProbe Durable Object created with the
// region's location hint, which Cloudflare honours only when it creates the object, and only as a best effort. So the object measures
// the data center it runs in (Cloudflare's trace) in the same invocation as the checks, after them, every time: a result is accepted
// only when that data center is one of the region's own (src/domain/region.mjs), and is stamped with it. Its egress address is
// Cloudflare's shared one and cannot be bound or published; the measured data center is the proof.
const TRACE='https://www.cloudflare.com/cdn-cgi/trace',TRACE_TIMEOUT_MS=5000
// The caller stops waiting for a region this long before the check's acceptance window closes, so the refusal of a region that has not
// returned is written while the check can still accept it, and the region reads Unknown at once rather than its older result.
const RESULT_MARGIN_MS=5000
export type RegionResult=ProbedSlot&{colo:string|null}

export class RegionProbe extends DurableObject<Bindings> {
 /** Run this region's probes of one claimed check with the shared Worker probe, then measure where they ran. */
 async check(monitorId:string,task:ScheduledProbeTask,capacity:number,previous:string[]):Promise<RegionResult>{
  const {probeLocally}=await import('./worker-probe-task.server.ts')
  // One subrequest of this invocation's own budget is kept for the trace.
  const probed=await probeLocally(this.env,monitorId,task,capacity-1,previous)
  return {...probed,spent:probed.spent+1,colo:await measuredColo()}
 }
}
async function measuredColo(){
 try{const response=await fetch(TRACE,{redirect:'manual',signal:AbortSignal.timeout(TRACE_TIMEOUT_MS)});return response.ok?traceColo((await response.text()).slice(0,4096)):null}
 catch{return null}
}

/** A region's part of this check that cannot count: one `vantage` error per probe, with the reason, written to the check's own slot
 * like any result. It is never a pass or a target failure, so the region reads Unknown for this check, confirms nothing and recovers
 * nothing, and its history says why. */
export function refusedAttempts(probes:string[],startedAt:number,reason:string){
 const completedAt=Math.max(Date.now(),startedAt)
 return probes.map(probe=>({id:crypto.randomUUID(),probe,attempt:0,startedAt,completedAt,durationMs:completedAt-startedAt,runnerVersion:'uptime-worker/0.1.0',
  outcome:'runner_error',checks:[{assertion:'vantage',pass:false,reason}]}))
}
const refusal=(region:string,colo:string|null,returned:boolean)=>!returned?`This check did not return from Cloudflare in ${regionLabel(region)}, so it has no result there and the data center it ran in is unknown.`:
 colo===null?`Cloudflare gave no data center for this check, so its result from ${regionLabel(region)} was refused.`:
 `This check ran in Cloudflare's ${colo} data center, outside ${regionLabel(region)}, so its result was refused.`

/** The region probes of a hosted task: each region's probes, sent to that region's object. Every result carries the measured colo;
 * a region whose colo is outside it, or that measured none, failed or did not return by its deadline, is refused here: its attempts are replaced by
 * refusedAttempts, and its next check goes to a new object, created with the hint again. Acceptance checks the colo once more
 * (src/domain/attempts.server.ts). */
export async function probeRegions(env:Bindings,monitorId:string,task:ScheduledProbeTask,byRegion:Map<string,string[]>,capacity:number,previous:string[]){
 const namespace=env.REGION_PROBE!,origin=env.UPTIME_ORIGIN
 const generations=new Map((await env.DB.prepare('SELECT region,generation FROM region_probes').all<{region:string;generation:number}>()).results.map(r=>[r.region,r.generation]))
 const results=await Promise.all([...byRegion].map(async([region,probes])=>{
  const generation=generations.get(region)??0,startedAt=Date.now()
  const stub=namespace.get(namespace.idFromName(`${origin}:${region}:${generation}`),{locationHint:HOSTED_REGIONS[region].hint}) as unknown as Pick<RegionProbe,'check'>
  let timer:ReturnType<typeof setTimeout>|undefined
  const deadline=new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),Math.max(0,task.acceptUntil-RESULT_MARGIN_MS-Date.now()))})
  const result=await Promise.race([stub.check(monitorId,{...task,probes},capacity,previous).catch(()=>null),deadline]).finally(()=>clearTimeout(timer))
  const colo=result?.colo??null,accepted=colo!==null&&regionOfColo(colo)===region
  await recordPlacement(env,region,generation,colo,accepted)
  if(accepted)return {...result!,attempts:result!.attempts.map(o=>({...o,colo}))}
  return {attempts:refusedAttempts(probes,startedAt,refusal(region,colo,Boolean(result))),spent:result?.spent??0,validated:result?.validated??[]}
 }))
 return {attempts:results.flatMap(r=>r.attempts),spent:results.reduce((sum,r)=>sum+r.spent,0),validated:[...new Set(results.flatMap(r=>r.validated))]}
}
// Written only when something changes, so a region checking steadily from one data center costs no D1 write. A refusal moves the
// region to a new generation once, however many checks of that generation report it.
function recordPlacement(env:Bindings,region:string,generation:number,colo:string|null,accepted:boolean){
 const now=Date.now()
 if(accepted)return env.DB.prepare(`INSERT INTO region_probes(region,generation,colo,refused,changed_at) VALUES(?1,?2,?3,NULL,?4)
  ON CONFLICT(region) DO UPDATE SET colo=excluded.colo,refused=NULL,changed_at=excluded.changed_at
  WHERE region_probes.generation=excluded.generation AND (region_probes.colo IS NOT excluded.colo OR region_probes.refused IS NOT NULL)`).bind(region,generation,colo,now).run()
 return env.DB.prepare(`INSERT INTO region_probes(region,generation,colo,refused,changed_at) VALUES(?1,?2+1,?3,?4,?5)
  ON CONFLICT(region) DO UPDATE SET generation=excluded.generation,colo=excluded.colo,refused=excluded.refused,changed_at=excluded.changed_at
  WHERE region_probes.generation=?2`).bind(region,generation,colo,colo===null?'unmeasured':'outside',now).run()
}
