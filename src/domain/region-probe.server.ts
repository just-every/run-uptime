import {DurableObject} from 'cloudflare:workers'
import type {Bindings} from './control.server.ts'
import type {ProbedSlot,ScheduledProbeTask} from './worker-probe-task.server.ts'
// @ts-ignore Shared managed-region vocabulary (PROBE-001).
import {HOSTED_REGIONS,regionOfColo,traceColo} from './region.mjs'

// PROBE-001: a hosted installation's own regional checks. Each region's checks run in one RegionProbe Durable Object created with the
// region's location hint, which Cloudflare honours only when it creates the object, and only as a best effort. So the object measures
// the data center it runs in (Cloudflare's trace) in the same invocation as the checks, after them, every time: a result is accepted
// only when that data center is one of the region's own (src/domain/region.mjs), and is stamped with it. Its egress address is
// Cloudflare's shared one and cannot be bound or published; the measured data center is the proof.
const TRACE='https://www.cloudflare.com/cdn-cgi/trace'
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
 try{const response=await fetch(TRACE,{redirect:'manual'});return response.ok?traceColo((await response.text()).slice(0,4096)):null}
 catch{return null}
}

/** The region probes of a hosted task: each region's probes, sent to that region's object. Every result carries the measured colo;
 * a region whose colo is outside it is refused here (its attempts dropped, so it stays Unknown and recovers nothing) and its next
 * check goes to a new object, created with the hint again. Acceptance checks the colo once more (src/domain/attempts.server.ts). */
export async function probeRegions(env:Bindings,monitorId:string,task:ScheduledProbeTask,byRegion:Map<string,string[]>,capacity:number,previous:string[]){
 const namespace=env.REGION_PROBE!,origin=env.UPTIME_ORIGIN
 const generations=new Map((await env.DB.prepare('SELECT region,generation FROM region_probes').all<{region:string;generation:number}>()).results.map(r=>[r.region,r.generation]))
 const results=await Promise.all([...byRegion].map(async([region,probes])=>{
  const generation=generations.get(region)??0
  const stub=namespace.get(namespace.idFromName(`${origin}:${region}:${generation}`),{locationHint:HOSTED_REGIONS[region].hint}) as unknown as Pick<RegionProbe,'check'>
  const result=await stub.check(monitorId,{...task,probes},capacity,previous)
  const accepted=result.colo!==null&&regionOfColo(result.colo)===region
  await recordPlacement(env,region,generation,result.colo,accepted)
  return {...result,attempts:accepted?result.attempts.map(o=>({...o,colo:result.colo})):[]}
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
