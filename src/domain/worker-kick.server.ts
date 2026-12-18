import type {Bindings} from './control.server.ts'
import {hostedInstallation} from './hosted-runner.ts'
import {recordHostedContact,scheduledPublicChecks} from './worker-checks.server.ts'
import {dueHostedChecks,publicCheck,type DueRow} from './due-hosted-checks.server.ts'
import {dispatchDueNotifications} from './due-notifications.server.ts'
import {checkWorkerTask} from './worker-probe-task.server.ts'
import {completeWorkerCheck} from './minute-work.server.ts'
import {SubrequestBudget} from './worker-budget.ts'

// Requests one console kick may spend on checks; a Worker part woken by a runner's claim gets the same.
const KICK_CHECK_SUBREQUESTS=12;

// A runner that claims a shared check first starts it, and the Worker's part of that check is delivered only while the check's lease
// lasts (at least 30 s). Cron looks once a minute, after that lease, so the claim that started the check wakes the Worker for its part
// (claimAttempt's onShared), whether or not the runner was handed a part of its own.
export async function wakeHostedPart(env:Bindings,monitorId:string,revision:number){
 if(!hostedInstallation(env))return;
 const now=Date.now();
 const row=await dueHostedChecks(env,now,now,1,false,{id:monitorId,revision}).first<DueRow>();
 if(!row)return;
 const checked=await checkWorkerTask(env,publicCheck(row),KICK_CHECK_SUBREQUESTS,[],undefined,(...result)=>completeWorkerCheck(env,...result));
 if(checked.contactAt)await recordHostedContact(env.DB,checked.contactAt).run();
}

// Owner activity starts real work before Cloudflare's first Cron invocation.
// A D1 lease bounds concurrent console polls across isolates; normal attempt and
// delivery claims still own every result/send, including races with Cron.
export async function kickHostedWork(env:Bindings,{bypassCooldown=false}={}){
 if(!hostedInstallation(env))return;
 const now=Date.now(),id='console-worker-kick';
 const claim=await env.DB.prepare(`INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,'running')
 ON CONFLICT(id) DO UPDATE SET at=excluded.at,outcome='running'
 WHERE monitoring_watch.at<=?-CASE WHEN monitoring_watch.outcome='running' THEN 30000 ELSE ? END`).bind(id,now,now,bypassCooldown?0:5000).run();
 if(!claim.meta.changes)return;
 try{

  // Keep request work small enough for waitUntil's lifetime and leave room for
  // alerts. Larger installations continue oldest-first on subsequent polls/Cron.
  await dispatchDueNotifications(env,new SubrequestBudget(9));
  const checks=new SubrequestBudget(KICK_CHECK_SUBREQUESTS);
  await scheduledPublicChecks(env,checks,{
   check:(due,capacity,validated,cronThrough)=>checkWorkerTask(env,due,capacity,validated,cronThrough,
    (...result)=>completeWorkerCheck(env,...result)),
  });
  await dispatchDueNotifications(env,new SubrequestBudget(12+checks.remaining));
 }finally{
  await env.DB.prepare("UPDATE monitoring_watch SET outcome='complete' WHERE id=? AND at=?").bind(id,now).run();
 }
}
