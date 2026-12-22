import {dispatchMonitorChecks,monitorQueues} from './monitor-check-dispatch.server.ts'
import {QUEUED_CHECKS_PER_TICK} from './monitor-cap.ts'
import type {MinuteWork} from './minute-work.server.ts'
import type {Bindings} from './control.server.ts'
import {validateWorkerBindings,WORKER_ADMITTED,WORKER_NOT_ADMITTED} from './startup-config.mjs'
import {mutationGuard} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {demoBindings} from './demo.server.ts'
import {runHousekeeping} from './housekeeping.server.ts'
import {scheduledPublicChecks,recordHostedContact} from './worker-checks.server.ts'
import {SubrequestBudget,CHECK_SUBREQUESTS,RUN_SUBREQUESTS,WATCH_SUBREQUESTS} from './worker-budget.ts'
import {checkPart,finishRun,runFailure,type RunFailure} from './scheduled-run.server.ts'
import {CronStepError,cronDbTotals,cronErrorClass,cronMeasure,type CronTrace,type StepReport} from './cron-telemetry.server.ts'

// Monitoring first: the due monitors, then the background work with its alerts. Every check, result and the background work
// runs in its own invocation. Clean-up follows in its own transactions, so an error in it never stops a check or an alert.
// No part depends on another: what fails is collected, the rest goes on, and the run ends with one record of itself
// (scheduled-run.server.ts). Returns what failed; throws only when the Worker may not run at all.
export async function runCron(input:Bindings,scheduledAt:number,work:MinuteWork,trace?:CronTrace,backgroundReport?:(report:StepReport)=>void,invocationId:string=crypto.randomUUID(),cron=''){
 const measure=cronMeasure(trace);
 const env=await measure('workerAdmission',()=>demoBindings(trace?.bindings(input)??input));
 const unadmitted=validateWorkerBindings(env);
 // A Worker whose setup token is retired writes nothing and runs no check without its owner
 // admission: the guard fails the whole transaction that carries it.
 const admission=()=>unadmitted?[mutationGuard(env,WORKER_ADMITTED)]:[];
 const failures:RunFailure[]=[];
 let admitted=!unadmitted,refused=false,contactAt=0,firstError:unknown;
 const fail=(part:string,error:unknown)=>{firstError??=error;failures.push(runFailure(part,error))};
 const checks=new SubrequestBudget(CHECK_SUBREQUESTS);
 try{
  // An existing installation may still have the original loopback deployment.
  // Its 32-invocation chain fits Cron, background and 15 check/result pairs.
  const queues=monitorQueues(env);
  await measure('checks',()=>scheduledPublicChecks(env,checks,work,{scheduledAt,limit:queues?QUEUED_CHECKS_PER_TICK:15,trace,admission,
   admitted:()=>{admitted=true},failed:(monitorId,error)=>fail(checkPart(monitorId),error),
   refused:error=>{
    if(!unadmitted||classifyStorage(error)?.class!=='guard_conflict')return error;
    refused=true;
    return Error(WORKER_NOT_ADMITTED);
   },
   dispatch:queues?(rows,through)=>dispatchMonitorChecks(queues,rows,through,scheduledAt,invocationId,trace):undefined,contact:at=>{contactAt=at}}));
 }catch(error){
  if(refused)throw error;
  fail('checks',error);
 }
 // Without owner admission only the guarded clean-up is tried.
 if(admitted){
  const remaining=RUN_SUBREQUESTS-WATCH_SUBREQUESTS-(CHECK_SUBREQUESTS-checks.remaining);
  let listed=false;
  try{
   await measure('background',async ()=>{
    const result=await work.background(scheduledAt,remaining,contactAt,failures.map(({part})=>part));
    if(!Array.isArray(result))backgroundReport?.(result.report);
    if('errorClass' in result)throw new CronStepError(result.errorClass);
    const [first,...rest]=Array.isArray(result)?result:result.value;
    if(!first)return;
    failures.push(first,...rest);
    listed=true;
    throw new CronStepError(first.errorClass);
   });
  }catch(error){
   // What the work returned is already listed. An error that ended it counts against the alerts: they may not have left.
   if(!listed)failures.push(runFailure('alerts',error));
   firstError??=error;
   // The background work writes the contact first; if it could not start, the run still records it.
   if(contactAt)await measure('recordContact',()=>recordHostedContact(env.DB,contactAt).run()).catch(()=>{});
  }
 }
 const housekeeping=await measure('housekeeping',()=>runHousekeeping(env.DB,scheduledAt,Date.now(),admission,trace));
 if(trace)trace.housekeepingFailures=housekeeping;
 // Clean-up stops no check and no alert, so it is shown and told, and the run does not count as failed for it.
 if(housekeeping.length)failures.push({part:'housekeeping',errorClass:housekeeping[0].errorClass});
 if(admitted)await measure('recordRun',()=>finishRun(env,cron,failures));
 return {failures,error:firstError};
}

export async function scheduledRun(env:Bindings,scheduledAt:number,work:MinuteWork,trace:CronTrace,invocationId:string,cron:string){
 let errorClass:string|null=null,background:StepReport|undefined,failures:RunFailure[]=[];
 try{
  const run=await runCron(env,scheduledAt,work,trace,report=>{background=report},invocationId,cron);
  failures=run.failures;
  // Everything that could run has run. The platform still sees a failed run.
  if(run.error!==undefined)throw run.error;
 }catch(error){
  errorClass=cronErrorClass(error);
  throw error;
 }finally{
  const summary=trace.snapshot();
  const dbAcrossInvocations=cronDbTotals([summary,...trace.checkReports,...(background?[background]:[])]);
  const log=trace.housekeepingFailures.length?console.error:console.info;
  log({event:'uptime_scheduler_summary',scheduledAt,invocationId,startedAt:trace.startedAt,
   ...summary,dbAcrossInvocations,checks:trace.checks,background,errorClass,...(failures.length?{failures}:{})});
 }
}
