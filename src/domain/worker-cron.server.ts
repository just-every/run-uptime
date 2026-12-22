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
import {CronStepError,cronDbTotals,cronErrorClass,cronMeasure,type CronTrace,type StepReport} from './cron-telemetry.server.ts'

// Monitoring first: the due monitors, then the background work with its alerts. Every check, result and the background work
// runs in its own invocation. Clean-up follows in its own transactions, so an error in it never stops a check or an alert.
export async function runCron(input:Bindings,scheduledAt:number,work:MinuteWork,trace?:CronTrace,backgroundReport?:(report:StepReport)=>void,invocationId:string=crypto.randomUUID()){
 const measure=cronMeasure(trace);
 const env=await measure('workerAdmission',()=>demoBindings(trace?.bindings(input)??input));
 const unadmitted=validateWorkerBindings(env);
 // A Worker whose setup token is retired writes nothing and runs no check without its owner
 // admission: the guard fails the whole transaction that carries it.
 const admission=()=>unadmitted?[mutationGuard(env,WORKER_ADMITTED)]:[];
 let refused=false;
 try{
  await runMonitoring(env,scheduledAt,work,invocationId,trace,backgroundReport,{admission,refused:error=>{
   if(!unadmitted||classifyStorage(error)?.class!=='guard_conflict')return error;
   refused=true;
   return Error(WORKER_NOT_ADMITTED);
  }});
 }finally{
  if(!refused){
   const failures=await measure('housekeeping',()=>runHousekeeping(env.DB,Date.now(),admission,trace));
   if(trace)trace.housekeepingFailures=failures;
  }
 }
}

async function runMonitoring(env:Bindings,scheduledAt:number,work:MinuteWork,invocationId:string,trace:CronTrace|undefined,backgroundReport:((report:StepReport)=>void)|undefined,
 {admission,refused}:{admission:()=>D1PreparedStatement[];refused:(error:unknown)=>unknown}){
 const measure=cronMeasure(trace);
 const checks=new SubrequestBudget(CHECK_SUBREQUESTS);
 let contactAt=0;
 // An existing installation may still have the original loopback deployment.
 // Its 32-invocation chain fits Cron, background and 15 check/result pairs.
 const queues=monitorQueues(env);
 try{
  await measure('checks',()=>scheduledPublicChecks(env,checks,work,{scheduledAt,limit:queues?QUEUED_CHECKS_PER_TICK:15,trace,admission,refused,
   dispatch:queues?(rows,through)=>dispatchMonitorChecks(queues,rows,through,scheduledAt,invocationId,trace):undefined,contact:at=>{contactAt=at}}));
 }catch(error){
  // Results accepted before a failed check still count as this Worker's contact.
  if(contactAt)await measure('recordContact',()=>recordHostedContact(env.DB,contactAt).run());
  throw error;
 }

 const remaining=RUN_SUBREQUESTS-WATCH_SUBREQUESTS-(CHECK_SUBREQUESTS-checks.remaining);
 try{
  await measure('background',async ()=>{
   const result=await work.background(scheduledAt,remaining,contactAt);
   if(result)backgroundReport?.(result.report);
   if(result&&'errorClass' in result)throw new CronStepError(result.errorClass);
  });
 }catch(error){
  // The background work writes the contact first; if it could not start, the run still records it.
  if(contactAt)await measure('recordContact',()=>recordHostedContact(env.DB,contactAt).run());
  throw error;
 }
}

export async function scheduledRun(env:Bindings,scheduledAt:number,work:MinuteWork,trace:CronTrace,invocationId:string){
 let errorClass:string|null=null,background:StepReport|undefined;
 try{
  await runCron(env,scheduledAt,work,trace,report=>{background=report},invocationId);
 }catch(error){
  errorClass=cronErrorClass(error);
  throw error;
 }finally{
  const summary=trace.snapshot();
  const dbAcrossInvocations=cronDbTotals([summary,...trace.checkReports,...(background?[background]:[])]);
  const log=trace.housekeepingFailures.length?console.error:console.info;
  log({event:'uptime_scheduler_summary',scheduledAt,invocationId,startedAt:trace.startedAt,
   ...summary,dbAcrossInvocations,checks:trace.checks,background,errorClass});
 }
}
