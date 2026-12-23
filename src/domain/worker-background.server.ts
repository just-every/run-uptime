import type {Bindings} from './control.server.ts'
import {dueDrills} from './due-drills.server.ts'
import {watchDue,readDueWatch,type DueWatchRow} from './due-watch.server.ts'
import {dispatchDueNotifications,scheduledNotificationWork,pendingMentions,type ScheduledFlags} from './due-notifications.server.ts'
import {CRON_MINUTE} from './schedule.ts'
import {SubrequestBudget} from './worker-budget.ts'
import {recordHostedContact} from './worker-checks.server.ts'
import {IndependentSteps} from './independent-steps.ts'
import {retentionParts} from './maintenance.server.ts'
import {openFailures,runFailure,type RunFailure} from './scheduled-run.server.ts'

// `contactAt` is the latest result this run's checks had accepted: the Worker's own contact,
// written ahead of the reads that judge whether a checker has gone quiet.
// `failing` names the parts of this run that already failed. No step here depends on another: each failure is returned and the
// alerts are sent whatever came before them.
export async function runWorkerBackground(env:Bindings,scheduledAt:number,remaining:number,contactAt=0,failing:string[]=[]):Promise<RunFailure[]>{
 const now=Date.now(),failures:RunFailure[]=[];
 const attempt=async<T>(part:string,step:string,run:()=>Promise<T>):Promise<T|undefined>=>{
  try{return await run()}
  catch(error){
   const failure=runFailure(part,error);
   failures.push(failure);
   console.warn({event:'uptime_background_failed',step,errorClass:failure.errorClass});
  }
 };
 const custodySweep=Math.floor(scheduledAt/CRON_MINUTE)%15===7;
 const found=await attempt('upkeep','find_work',async()=>(await env.DB.batch<any>([
  ...(contactAt?[recordHostedContact(env.DB,contactAt)]:[]),
  env.DB.prepare('SELECT 1 FROM auxiliary_attempts WHERE finished_at IS NULL AND lease_until<=? LIMIT 1').bind(now),
  env.DB.prepare(`SELECT 1 FROM alert_drills WHERE
   (expires_at<=?1 AND token_hash IS NOT NULL) OR
   (token_ciphertext IS NOT NULL AND (expires_at<=?1 OR ?2)) LIMIT 1`).bind(now,Number(custodySweep)),
  dueDrills(env,now),
  watchDue(env,now),
  scheduledNotificationWork(env,now),
  pendingMentions(env),
  env.DB.prepare(openFailures),
 ])).slice(contactAt?1:0));
 // Without that read, what is due is unknown: the contact is written alone and each sender looks for its own work.
 if(!found&&contactAt)await attempt('upkeep','contact',()=>recordHostedContact(env.DB,contactAt).run());
 const [auxiliary,tokens,drills,watchFlag,jobs,mentions,open]=found?.map(result=>result.results)??[];
 if(auxiliary?.length)await attempt('upkeep','reconcile',async()=>
  (await import('./auxiliary-execution.server.ts')).reconcileAuxiliary(env,now));
 // Expired drill links are refused at read time and removed from custody here.
 if(tokens?.length)await attempt('upkeep','drill_links',async()=>
  (await import('./alert-drills.server.ts')).retireDrillTokens(env,now));
 if(drills?.length)await attempt('upkeep','alert_drills',async()=>
  (await import('./alert-drill-scheduler.server.ts')).scheduledDrills(env,drills));
 const watch=readDueWatch(watchFlag?.[0] as DueWatchRow|undefined);
 const watching=async()=>{
  if(!watch)return;
  // The external heartbeat and the healthy digest say that Uptime works. While a part of it does not, they stay silent: that
  // silence is what an outside service watching the heartbeat reports. One monitor's own failed check does not hold them.
  if(open?.length||failures.length||failing.some(part=>!part.includes(':')))watch.heartbeat=watch.digest=false;
  if(!watch.stale&&!watch.heartbeat&&!watch.digest)return;
  await attempt('upkeep','watches',async()=>{
   const {monitoringWatch}=await import('./monitoring-watch.server.ts');
   await monitoringWatch(env,async()=>{
    const {boundedHealth,health}=await import('./health.server.ts');
    return boundedHealth(()=>health(env));
   },async()=>(await import('./control.server.ts')).currentTargetsHealthy(env),now,watch);
  });
 };
 // A stale runner's notice goes out with this run's alerts. The heartbeat and digest wait until alerts are sent: a digest reads
 // every monitor, which can use up the D1 calls one invocation may make.
 if(watch?.stale)await watching();
 const alerts=new SubrequestBudget(remaining),flags=jobs?.[0] as ScheduledFlags|undefined;
 // Without the first read, or after a step that can enqueue work or advance custody, the dispatcher looks again.
 const known=flags&&!drills?.length&&!watch?.stale&&!auxiliary?.length?{jobs:Boolean(flags.jobs),mentions:Boolean(mentions?.length)}:undefined;
 await attempt('alerts','notifications',()=>dispatchDueNotifications(env,alerts,known));

 if(!flags||flags.drillJobs)await attempt('upkeep','monitor_drills',async()=>
  (await import('./monitor-drill-delivery.server.ts')).scheduledMonitorDrills(env,alerts));

 // Legacy custody and expired agent replays are also handled on their
 // public doors. A periodic sweep handles installations with no activity.
 if(custodySweep){
  await attempt('upkeep','custody_sweep',()=>sweepCustody(env,now));
  await attempt('upkeep','sign_in_limits',async()=>(await import('./operator-auth.server.ts')).operatorAuth(env).expireLimits());
  // Once a day is enough for rows that ended a month ago, and it keeps the store's own table list out of the read budget.
  if(Math.floor(scheduledAt/CRON_MINUTE)%1440===7)await attempt('upkeep','sign_in_rows',async()=>{
   // Second-factor rows go before their session, as in every run's own clean-up.
   await env.DB.batch(retentionParts(env.DB,now).sessions);
   await (await import('../base/modules/operator-auth/index.mjs')).expireSignInRows(env.DB);
  });
 }
 if(watch&&!watch.stale)await watching();
 // Last, once checks, alerts and watches have had their turn: one short step that keeps what is stored small.
 if(Math.floor(scheduledAt/CRON_MINUTE)%5===4)await attempt('upkeep','stored_history',async()=>
  (await import('./stored-history.server.ts')).shrinkStoredHistory(env.DB,now));
 return failures;
}

async function sweepCustody(env:Bindings,now:number){
 const due=await env.DB.prepare(`SELECT
   EXISTS(SELECT 1 FROM pingdom_move_stage WHERE expires_at<=?1) AS pingdom,
   (EXISTS(SELECT 1 FROM notification_credentials WHERE retired_at IS NULL AND ciphertext IS NULL AND unavailable_at IS NULL)
    OR EXISTS(SELECT 1 FROM integration_deliveries WHERE namespace='uptime-notifications'
      AND lower(substr(destination_hash,1,8))<>'hmac-v1:' AND lower(substr(destination_hash,1,12))<>'unavailable:')) AS custody`)
  .bind(now).first<{custody:number;pingdom:number}>();
 const steps=new IndependentSteps();
 if(due?.pingdom)await steps.run('custody.pingdom',()=>env.DB.prepare('DELETE FROM pingdom_move_stage WHERE expires_at<=?').bind(now).run());
 // Saved answers past their replay window, and what a held call carried once that call can no longer run.
 await steps.run('custody.replays',async()=>{
  const {expireReplayCalls}=await import('../base/modules/agent-door/index.ts');
  await expireReplayCalls({options:{db:env.DB},now:()=>now});
 });
 if(due?.custody)await steps.run('custody.credentials',async()=>{
  const {ensureNotificationCustody}=await import('./notification-credentials.server.ts');
  await ensureNotificationCustody(env,{validate:false});
 });
 steps.report();
}
