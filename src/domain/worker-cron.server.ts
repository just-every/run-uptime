import {dispatchMonitorChecks,monitorQueues} from './monitor-check-dispatch.server.ts'
import {QUEUED_CHECKS_PER_TICK} from './monitor-cap.ts'
import type {MinuteWork} from './minute-work.server.ts'
import type {Bindings} from './control.server.ts'
import {validateWorkerBindings,WORKER_ADMITTED,WORKER_NOT_ADMITTED} from './startup-config.mjs'
import {mutationGuard} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {demoBindings} from './demo.server.ts'
import {recordCronRun} from './cron-run.server.ts'
import {expireCheckLeases,expireCheckClaims} from './hosted-lease.server.ts'
import {cleanupPublicRateLimits} from './public-rate-limits.server.ts'
import {scheduledPublicChecks,recordHostedContact} from './worker-checks.server.ts'
import {SubrequestBudget,CHECK_SUBREQUESTS,RUN_SUBREQUESTS,WATCH_SUBREQUESTS} from './worker-budget.ts'
import {retentionStatements} from './maintenance.server.ts'
import {CronStepError,cronDbTotals,cronErrorClass,cronMeasure,type CronTrace,type StepReport} from './cron-telemetry.server.ts'

// The scheduled run reads and writes D1 once: its housekeeping and the due monitors
// share a batch. Every check, result and the background work runs in its own invocation.
export async function runCron(input:Bindings,scheduledAt:number,work:MinuteWork,trace?:CronTrace,backgroundReport?:(report:StepReport)=>void,invocationId:string=crypto.randomUUID()){
 const measure=cronMeasure(trace);
 const env=await measure('workerAdmission',()=>demoBindings(trace?.bindings(input)??input));
 const unadmitted=validateWorkerBindings(env);
 const checks=new SubrequestBudget(CHECK_SUBREQUESTS);
 let contactAt=0;
 // An existing installation may still have the original loopback deployment.
 // Its 32-invocation chain fits Cron, background and 15 check/result pairs.
 const queues=monitorQueues(env);
 try{
  await measure('checks',()=>scheduledPublicChecks(env,checks,work,{scheduledAt,limit:queues?QUEUED_CHECKS_PER_TICK:15,trace,
   dispatch:queues?(rows,through)=>dispatchMonitorChecks(queues,rows,through,scheduledAt,invocationId,trace):undefined,contact:at=>{contactAt=at},
   housekeeping:results=>{
    if(!trace)return;
    const offset=unadmitted?1:0;
    trace.counts.expiredSlotLeases=results[offset+1].meta.changes;
    trace.counts.expiredHostedClaims=results[offset+2].meta.changes;
   },
   // A Worker whose setup token is retired writes nothing and runs no check without its owner
   // admission: the guard fails the whole transaction.
   refused:error=>unadmitted&&classifyStorage(error)?.class==='guard_conflict'?Error(WORKER_NOT_ADMITTED):error,first:now=>[
   ...(unadmitted?[mutationGuard(env,WORKER_ADMITTED)]:[]),
   recordCronRun(env.DB,now),
   expireCheckLeases(env.DB,now),
   ...expireCheckClaims(env.DB,now),
   ...cleanupPublicRateLimits(env.DB,now),
   ...retentionStatements(env.DB,now),
  ]}));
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
  console.info({event:'uptime_scheduler_summary',scheduledAt,invocationId,startedAt:trace.startedAt,
   ...summary,dbAcrossInvocations,checks:trace.checks,background,errorClass});
 }
}
