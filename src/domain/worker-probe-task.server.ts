import type {Bindings} from './control.server.ts'
import {settingsOf,type snapshotSettings} from './snapshot-policy.server.ts'
import {CHECK_SUBREQUESTS,SubrequestBudget} from './worker-budget.ts'
import {workerProbe} from './worker-http.server.ts'
import {hostedProbeUserAgent} from './probe-identification.ts'
import {dnsCache} from './worker-dns.server.ts'
import {HOSTED_RUNNER_ID,hostedRegionProbe} from './hosted-runner.ts'
import {workerHeartbeat} from './worker-heartbeat.server.ts'
import {cronMeasure,type CronTrace} from './cron-telemetry.server.ts'
import {claimHostedSchedules,type HostedClaimResult,type HostedScheduleClaim} from './hosted-scheduled-claim.server.ts'
// @ts-ignore Shared protocol settings.
import {isProtocol} from './protocol/settings.mjs'

export type ScheduledProbeTask={definition:any;probes:string[];acceptUntil:number;snapshotPolicy:Awaited<ReturnType<typeof snapshotSettings>>;heartbeatReceipt?:{receivedAt:number|null;job?:any}};
export type ProbedSlot={attempts:any[];spent:number;validated:string[]};
/** One due monitor as the scheduled run hands it over: its stored definition text and failure snapshot settings row. */
export type DueCheck={id:string;revision:number;next_due:number;definition:string;snapshotPolicy:Record<string,unknown>|null};
export type CheckedSlot={spent:number;validated:string[];contactAt:number};
export type CompleteCheck=(claim:HostedClaimResult|null,slotId:string,attempts:any[])=>Promise<number>;

// Claim, probe and hand the result on, away from the scheduled run: it keeps only what was
// spent and learned. Cron uses the same immutable claims, retries, canaries and evidence
// acceptance as private runners.
export async function checkWorkerTask(env:Bindings,due:DueCheck,capacity:number,previous:string[],cronThrough:number|undefined,complete:CompleteCheck,trace?:CronTrace):Promise<CheckedSlot>{
 const measure=cronMeasure(trace);
 if(trace)trace.claim={dueThrough:cronThrough??null,oldNextDue:due.next_due,committedNextDue:null,outcome:'no_claim'};
 const [claimed]=await measure('hostedClaim',()=>claimHostedSchedules(env,[{...due,definition:JSON.parse(due.definition),encoded:due.definition,snapshotPolicy:settingsOf(due.snapshotPolicy)}],cronThrough));
 if(claimed&&trace?.claim){
  trace.claim.committedNextDue=claimed.nextDueAt;
  trace.claim.outcome='claimed';
 }
 const task=claimed??await measure('runnerClaim',async ()=>(await import('./attempt-claims.server.ts')).claimAttempt(env,HOSTED_RUNNER_ID,{monitorId:due.id,dueThrough:cronThrough,trace}));
 if(!task){
  if(trace)trace.reason??='no_claim';
  return {spent:0,validated:previous,contactAt:0};
 }
 if(trace){
  trace.reason=null;
  trace.counts.claimed=1;
  trace.counts.actualDueAt=task.dueAt;
  trace.counts.leaseUntil=task.acceptUntil;
 }
 const result=await measure('probe',()=>probeWorkerTask(env,due.id,task,capacity,previous));
 let contactAt=0;
 if(result.attempts.length){
  if(trace)trace.counts.attempts=result.attempts.length;
  const {definition:_probed,snapshotPolicy:_policy,nextDueAt:_next,...claim}=claimed??{} as Partial<HostedScheduleClaim>;
  contactAt=await measure('resultWrite',()=>complete(claimed?claim as HostedClaimResult:null,task.id,result.attempts));
  if(trace)trace.counts.resultAccepted=1;
 }else if(trace)trace.reason='no_attempts';
 return {spent:result.spent,validated:result.validated,contactAt};
}

// A monitor that names regions (every probe then has one) and that the hosted Worker checks from its own regions runs each region's
// probes in that region's Durable Object (PROBE-001, src/domain/region-probe.server.ts); every other check runs here. Each object
// call is one subrequest of this invocation. A regional probe that cannot run (no object binding, or no request left) still answers,
// with the reason, so its region reads Unknown for this check rather than leaving the claim open behind older evidence.
export async function probeWorkerTask(env:Bindings,monitorId:string,task:ScheduledProbeTask,capacity:number,previous:string[]):Promise<ProbedSlot>{
 const byRegion=new Map<string,string[]>()
 for(const probe of task.probes)if(hostedRegionProbe(task.definition,probe)){const region=task.definition.assignments[probe].region;byRegion.set(region,[...byRegion.get(region)??[],probe])}
 if(!byRegion.size)return probeLocally(env,monitorId,task,capacity,previous)
 const {probeRegions,refusedAttempts}=await import('./region-probe.server.ts')
 const unavailable=!env.REGION_PROBE?'This installation no longer checks from its own regions: its Worker has no RegionProbe Durable Object.':
  capacity<byRegion.size?'This run had no outbound request left for the regional check.':null
 if(unavailable)return {attempts:refusedAttempts(task.probes,Date.now(),unavailable),spent:0,validated:previous}
 const regional=await probeRegions(env,monitorId,task,byRegion,CHECK_SUBREQUESTS,previous)
 return {attempts:regional.attempts,spent:byRegion.size,validated:[...new Set([...previous,...regional.validated])]}
}

export async function probeLocally(env:Bindings,monitorId:string,task:ScheduledProbeTask,capacity:number,previous:string[]):Promise<ProbedSlot>{
 const validated=new Set(previous),dns=dnsCache(validated,{retryTransient:true});
 const budget=new SubrequestBudget(capacity),allowance=budget.reserve(capacity)!;
 const {definition}=task,attempts=[];
 const userAgent=['http','keyword'].includes(definition.type??'http')&&!definition.catalog?
  await hostedProbeUserAgent(monitorId,env.UPTIME_ORIGIN):undefined;
 const context={dns,allowance,appOrigin:env.UPTIME_ORIGIN,snapshotPolicy:task.snapshotPolicy};
 for(const probe of task.probes){
  const canaryUrl=definition.assignments[probe].canaryUrl;
  const canary=canaryUrl?{
   ...await workerProbe({...definition,type:'http',tlsTrust:undefined,catalog:undefined,url:canaryUrl,method:'GET',assertions:{status:200}},probe,{...context,statusOnly:true}),
   attempt:0,
  }:undefined;
  for(let attempt=0;attempt<=definition.retries;attempt++){
   const observation=definition.type==='heartbeat'?workerHeartbeat(definition,probe,task.heartbeatReceipt):isProtocol(definition.type)?
    await (await import('./worker-protocol-diagnostics.server.ts')).workerProtocolProbe(definition,probe,allowance,task.snapshotPolicy):
    await workerProbe(definition,probe,{...context,userAgent});
   attempts.push({...observation,attempt,...(canary?{canary}:{})});
   if(observation.outcome!=='target_failure')break;
  }
 }
 return {attempts,spent:capacity-allowance.reserved,validated:[...validated]};
}
