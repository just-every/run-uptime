import type {Bindings} from './control.server.ts'
import {dueDrills} from './due-drills.server.ts'
import {watchDue,readDueWatch,type DueWatchRow} from './due-watch.server.ts'
import {dispatchDueNotifications,scheduledNotificationWork,pendingMentions,type ScheduledFlags} from './due-notifications.server.ts'
import {CRON_MINUTE} from './schedule.ts'
import {SubrequestBudget} from './worker-budget.ts'
import {recordHostedContact} from './worker-checks.server.ts'

// A step that fails does not keep the later ones, alerts above all, from running. The first error still fails the work.
function steps(){
 let failed:{error:unknown}|undefined;
 return {
  async run(operation:()=>Promise<unknown>){try{await operation()}catch(error){failed??={error}}},
  settle(){if(failed)throw failed.error},
 };
}

// `contactAt` is the latest result this run's checks had accepted: the Worker's own contact,
// written ahead of the reads that judge whether a checker has gone quiet.
export async function runWorkerBackground(env:Bindings,scheduledAt:number,remaining:number,contactAt=0){
 const now=Date.now();
 const custodySweep=Math.floor(scheduledAt/CRON_MINUTE)%15===7;
 const [auxiliary,tokens,drills,watchFlag,jobs,mentions]=(await env.DB.batch([
  ...(contactAt?[recordHostedContact(env.DB,contactAt)]:[]),
  env.DB.prepare('SELECT 1 FROM auxiliary_attempts WHERE finished_at IS NULL AND lease_until<=? LIMIT 1').bind(now),
  env.DB.prepare(`SELECT 1 FROM alert_drills WHERE
   (expires_at<=?1 AND token_hash IS NOT NULL) OR
   (token_ciphertext IS NOT NULL AND (expires_at<=?1 OR ?2)) LIMIT 1`).bind(now,Number(custodySweep)),
  dueDrills(env,now),
  watchDue(env,now),
  scheduledNotificationWork(env,now),
  pendingMentions(env),
 ])).slice(contactAt?1:0);
 const step=steps();
 if(auxiliary.results.length){
  await step.run(async()=>(await import('./auxiliary-execution.server.ts')).reconcileAuxiliary(env,now));
 }
 // Expired drill links are refused at read time and removed from custody here.
 if(tokens.results.length){
  await step.run(async()=>(await import('./alert-drills.server.ts')).retireDrillTokens(env,now));
 }
 if(drills.results.length)await step.run(async()=>(await import('./alert-drill-scheduler.server.ts')).scheduledDrills(env,drills.results));
 const watch=readDueWatch(watchFlag.results[0] as DueWatchRow|undefined);
 const watching=()=>step.run(async()=>{
  const {monitoringWatch}=await import('./monitoring-watch.server.ts');
  await monitoringWatch(env,async()=>{
   const {boundedHealth,health}=await import('./health.server.ts');
   return boundedHealth(()=>health(env));
  },async()=>(await import('./control.server.ts')).currentTargetsHealthy(env),now,watch!);
 });
 // A stale runner's notice goes out with this run's alerts. The heartbeat and digest wait until alerts are sent: a digest reads
 // every monitor, which can use up the D1 calls one invocation may make.
 if(watch?.stale)await watching();
 const alerts=new SubrequestBudget(remaining),flags=jobs.results[0] as ScheduledFlags;
 if(drills.results.length||watch?.stale||auxiliary.results.length){
  // These preceding steps can enqueue work or advance custody.
  await step.run(()=>dispatchDueNotifications(env,alerts));
 }else{
  await step.run(()=>dispatchDueNotifications(env,alerts,{jobs:Boolean(flags.jobs),mentions:mentions.results.length>0}));
 }

 if(flags.drillJobs)await step.run(async()=>(await import('./monitor-drill-delivery.server.ts')).scheduledMonitorDrills(env,alerts));

 // Legacy custody and expired agent replays are also handled on their
 // public doors. A periodic sweep handles installations with no activity.
 if(custodySweep)await step.run(()=>sweepCustody(env,now));
 if(watch&&!watch.stale)await watching();
 step.settle();
}

async function sweepCustody(env:Bindings,now:number){
 const due=await env.DB.prepare(`SELECT
   EXISTS(SELECT 1 FROM agent_door_calls WHERE expires_at<=?1) AS replay,
   EXISTS(SELECT 1 FROM pingdom_move_stage WHERE expires_at<=?1) AS pingdom,
   (EXISTS(SELECT 1 FROM notification_credentials WHERE retired_at IS NULL AND ciphertext IS NULL AND unavailable_at IS NULL)
    OR EXISTS(SELECT 1 FROM integration_deliveries WHERE namespace='uptime-notifications'
      AND lower(substr(destination_hash,1,8))<>'hmac-v1:' AND lower(substr(destination_hash,1,12))<>'unavailable:')) AS custody`)
  .bind(now).first<{replay:number;custody:number;pingdom:number}>();
 const step=steps();
 if(due?.pingdom)await step.run(()=>env.DB.prepare('DELETE FROM pingdom_move_stage WHERE expires_at<=?').bind(now).run());
 if(due?.replay)await step.run(async()=>{
  const {expireReplayCalls}=await import('../base/modules/agent-door/erasure.ts');
  await expireReplayCalls({options:{db:env.DB},now:()=>now});
 });
 if(due?.custody)await step.run(async()=>{
  const {ensureNotificationCustody}=await import('./notification-credentials.server.ts');
  await ensureNotificationCustody(env,{validate:false});
 });
 step.settle();
}
