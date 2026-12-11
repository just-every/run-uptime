import type {Bindings} from './control.server.ts'
import type {MonitorWake} from './monitor-check-dispatch.server.ts'
import {dueHostedChecks,publicCheck,type DueRow} from './due-hosted-checks.server.ts'
import {validateWorkerConfiguration} from './startup-config.mjs'
import {CHECK_SUBREQUESTS} from './worker-budget.ts'
import {CRON_MINUTE} from './schedule.ts'
import {CronStepError,type CronTrace} from './cron-telemetry.server.ts'
import {recordHostedContact} from './worker-checks.server.ts'
import {checkWorkerTask,type CompleteCheck} from './worker-probe-task.server.ts'

// A message is a wakeup, never a definition or a grant. Expired work leaves
// the schedule and history untouched. A fresh tick accounts for any gap.
export async function queuedMonitorCheck(env:Bindings,wake:MonitorWake,complete:CompleteCheck,trace:CronTrace){
 const now=Date.now();
 trace.counts.dispatchDelayMs=now-wake.scheduledAt;
 if(Math.floor(now/CRON_MINUTE)!==Math.floor(wake.dueThrough/CRON_MINUTE)){
  trace.reason='expired_wakeup';
  return;
 }
 await trace.measure('workerAdmission',()=>validateWorkerConfiguration(env));
 const row=await trace.measure('checkDue',()=>dueHostedChecks(env,wake.dueThrough,now,1,false,
  {id:wake.monitorId,revision:wake.revision}).first<DueRow>());
 if(!row){trace.reason='no_due_check';return}
 const checked=await checkWorkerTask(env,publicCheck(row),CHECK_SUBREQUESTS,[],wake.dueThrough,complete,trace);
 if(checked.contactAt)await recordHostedContact(env.DB,checked.contactAt).run();
 // This refusal occurs before delivery. Retry only via the same fenced check.
 if(trace.reason==='decision_busy')throw new CronStepError('decision_busy');
}
