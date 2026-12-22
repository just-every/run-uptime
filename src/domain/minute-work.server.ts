import type {MonitorWake} from './monitor-check-dispatch.server.ts'
import {queuedMonitorCheck} from './queued-check.server.ts'
import {WorkerEntrypoint} from 'cloudflare:workers'
import type {Bindings} from './control.server.ts'
import type {HostedClaimResult} from './hosted-scheduled-claim.server.ts'
import {demoBindings} from './demo.server.ts'
import type {DueCheck,CheckedSlot,CompleteCheck} from './worker-probe-task.server.ts'
import {HOSTED_RUNNER_ID} from './hosted-runner.ts'
import {checkPart,recordFailure,type RunFailure} from './scheduled-run.server.ts'
import {CronStepError,measureCronStep,type CronStep,type CronTrace} from './cron-telemetry.server.ts'

export interface MinuteWork {
 check(due:DueCheck,capacity:number,validated:string[],cronThrough?:number):Promise<CheckedSlot|CronStep<CheckedSlot>>;
 /** Returns what failed. `failing` names the parts of this run that failed before it. */
 background(scheduledAt:number,remaining:number,contactAt:number,failing:string[]):Promise<RunFailure[]|CronStep<RunFailure[]>>;
}

export async function completeWorkerCheck(env:Bindings,claim:HostedClaimResult|null,slotId:string,attempts:any[]){
 const {completeAttempts,completeHostedAttempts}=await import('./attempts.server.ts');
 if(!claim){
  await completeAttempts(env,{slotId,attempts},HOSTED_RUNNER_ID);
  return 0;
 }
 const result=await completeHostedAttempts(env,claim,attempts);
 return 'contactAt' in result&&typeof result.contactAt==='number'?result.contactAt:0;
}

type Loopback={ScheduledWork:(options:{props:{cron:true}})=>ScheduledWork};
// No HTTP route exposes these operations. The scheduled handler calls the
// Worker's own entry point, giving each check and each completed slot its own
// CPU budget: a check claims and probes, then hands its attempts straight to
// its result invocation, so the scheduled run itself never carries them.
export class ScheduledWork extends WorkerEntrypoint<Bindings,{cron?:boolean}> implements MinuteWork {
 #authorize(){
  if(this.ctx.props?.cron!==true)throw Error('Scheduled work requires the local Cron binding');
 }

 async check(due:DueCheck,capacity:number,validated:string[],cronThrough?:number){
  this.#authorize();
  return measureCronStep(this.env,async (env,trace)=>{
   const {checkWorkerTask}=await import('./worker-probe-task.server.ts');
   return checkWorkerTask(await demoBindings(env),due,capacity,validated,cronThrough,this.#resultWriter(trace),trace);
  });
 }

 #resultWriter(trace:CronTrace):CompleteCheck {
  const work=(this.ctx.exports as unknown as Loopback).ScheduledWork({props:{cron:true}});
  return async(claim,slotId,attempts)=>{
   const result=await work.complete(claim,slotId,attempts);
   trace.mergeResultWrite(result.report);
   if('errorClass' in result)throw new CronStepError(result.errorClass);
   return result.value;
  };
 }

 async queued(wake:MonitorWake){
  this.#authorize();
  const startedAt=Date.now();
  const result=await measureCronStep(this.env,async(env,trace)=>
   queuedMonitorCheck(await demoBindings(env),wake,this.#resultWriter(trace),trace));
  console.info({event:'uptime_monitor_check',...wake,startedAt,...result.report,
   errorClass:'errorClass' in result?result.errorClass:null});
  if('errorClass' in result){
   // A busy decision is only asked again. Anything else left this monitor without a result: the next run reports it until one arrives.
   if(result.errorClass!=='decision_busy')await recordFailure((await demoBindings(this.env)).DB,{part:checkPart(wake.monitorId),errorClass:result.errorClass},startedAt).run().catch(()=>{});
   throw new CronStepError(result.errorClass);
  }
 }

 async complete(claim:HostedClaimResult|null,slotId:string,attempts:any[]){
  this.#authorize();
  return measureCronStep(this.env,async (env,trace)=>
   trace.measure('write',async ()=>completeWorkerCheck(await demoBindings(env),claim,slotId,attempts)));
 }

 async background(scheduledAt:number,remaining:number,contactAt:number,failing:string[]){
  this.#authorize();
  return measureCronStep(this.env,async (env,trace)=>{
   const {runWorkerBackground}=await import('./worker-background.server.ts');
   return trace.measure('background',async ()=>runWorkerBackground(await demoBindings(env),scheduledAt,remaining,contactAt,failing));
  });
 }
}
