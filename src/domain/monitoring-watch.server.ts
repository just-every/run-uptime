import {queueCheckerStopped} from './checker-alerts.server.ts'
import {ownerAccount} from './owner-account.server.ts'
import {demoEffect} from '@runeditrun/rer/modules/demo'
import type {Bindings} from './control.server.ts'
import {claimAuxiliary,submitAuxiliary,finishAuxiliary,reconcileAuxiliary} from './auxiliary-execution.server.ts'
import {mailSender} from './mail.server.ts'
import {hostedInstallation} from './hosted-runner.ts'
import {listRunners} from './runner-registration.server.ts'
import {unstartedListed} from './check-setup.server.ts'
import {legacyMonitoringWarning} from './legacy-monitoring.server.ts'
import {watcherCalls} from './outside-watcher.server.ts'
import {ordinaryMonitor,watchableMonitor,watchDuration,type DueWatch} from './due-watch.server.ts'
async function ownerNotice(env:Bindings,id:string,subject:string,text:string,now:number,retryMs:number){
 if(!mailSender(env))return;
 const owner=await ownerAccount(env);if(!owner)return;
 const attempt=await claimAuxiliary(env,'watch',id,now,{retryMs});if(!attempt)return;
 let submitted=false,outcome='expired',code='submission_not_started';
 try{
  const sender=mailSender(env,{fetch:async(url:RequestInfo|URL,init?:RequestInit)=>{await submitAuxiliary(env,attempt);submitted=true;return fetch(url,init)}})!;
  // Development delivery has no network transport boundary.
  if(env.MAIL_PROVIDER==='development'){await submitAuxiliary(env,attempt);submitted=true}
  const result=await sender.send({deliveryId:id,from:env.MAIL_FROM,to:[owner.email],subject,text});
  if(submitted){outcome=result.status;code=result.code??`mail_${result.status}`}
 }catch{if(submitted){outcome='uncertain';code='mail_result_unknown'}}
 await finishAuxiliary(env,attempt,outcome,code);
}
export async function monitoringWatch(env:Bindings,selfCheck:()=>Promise<Response>,healthy:()=>Promise<boolean>,now:number,due:DueWatch){
 await reconcileAuxiliary(env,now);
 const staleMs=watchDuration(env.UPTIME_RUNNER_STALE_MS,120000),repeatMs=watchDuration(env.UPTIME_WATCH_REPEAT_MS,3600000),retryMs=10000;
 const canMail=Boolean(mailSender(env));
 let warning:Promise<string>|undefined;
 const legacy=()=>warning??=legacyMonitoringWarning(env);
 let runners=due.stale||due.digest?await listRunners(env):[];
 const unstarted=unstartedListed(runners);
 // A hosted install's dormant private-runner credential is optional. Watch the networks actually assigned to enabled checks.
 const rows=runners.length?await env.DB.prepare(`SELECT m.definition,(${watchableMonitor}) AS watchable FROM monitors m
  WHERE json_extract(m.definition,'$.enabled')=1`).all<{definition:string;watchable:number}>():null;
 const runnerIds=(row:{definition:string})=>Object.values(JSON.parse(row.definition).assignments??{}).map((a:any)=>a.runnerId);
 const assigned=new Set(rows?.results.filter(row=>row.watchable).flatMap(runnerIds));
 const held=new Set(rows?.results.filter(row=>!row.watchable).flatMap(runnerIds));
 runners=runners.filter(runner=>assigned.has(runner.runnerId)||(!hostedInstallation(env)&&!held.has(runner.runnerId)));
 // The hosted Worker has no host for the owner to review, so its contact gap is never owner mail: the runner list keeps it readable
 // (`hosted`, `lastContactAt`), and checks that did not run stay missed slots and incidents. Private runners keep their notice.
 // The private location that no runner has used yet is no machine, so nothing there can go stale (check-setup.server.ts).
 if(due.stale)for(const row of runners as any[]){if(row.revokedAt!==null||row.hosted||row.runnerId===unstarted)continue;const contact=row.lastContactAt??row.registeredAt;
  if(contact>now||now-contact>staleMs){
   if(assigned.has(row.runnerId))await queueCheckerStopped(env,row,staleMs,now);
   if(!canMail)continue;
   const warning=await legacy();
   await ownerNotice(env,`runner-stale:${row.runnerId}:${Math.floor(now/repeatMs)}`,'Uptime runner contact is stale',`Runner ${row.runnerId} (${row.networkLabel}) has no recent authenticated contact. Missing checks are not evidence of target health. Review the runner on its own host.${warning?`\n\n${warning}`:''}`,now,retryMs)}
 }
 const runnersHealthy=due.digest&&runners.some(r=>r.revokedAt===null)&&runners.filter(r=>r.revokedAt===null).every(r=>r.lastContactAt!==null&&r.lastContactAt<=now&&now-r.lastContactAt<=staleMs);
 if(!due.heartbeat&&(!runnersHealthy||!canMail))return;
 const response=await selfCheck();if(!response.ok)return;
 const pingMs=watchDuration(env.UPTIME_HEARTBEAT_INTERVAL_MS,300000);
 const watcher=await watcherCalls(env);
 if(due.heartbeat&&watcher.calls.length){
  const id='external-heartbeat';
  const attempt=await claimAuxiliary(env,'watch',id,now,{repeatMs:pingMs});
  if(attempt){
   await submitAuxiliary(env,attempt);
   // The host's address and the owner's are one execution with one time. The code says which of the two did not take the call.
   const answers=await Promise.all(watcher.calls.map(async({by,url})=>{
    try{const result=await demoEffect(()=>fetch(url,{method:'GET',redirect:'manual',signal:AbortSignal.timeout(10000)}),()=>new Response(null,{status:200}));const taken=result.ok;await result.body?.cancel();return {by,outcome:taken?'accepted':'rejected'}}
    catch{return {by,outcome:'uncertain'}}
   }));
   const failed=answers.filter(answer=>answer.outcome!=='accepted'),outcome=failed.find(answer=>answer.outcome==='uncertain')?.outcome??failed[0]?.outcome??'accepted';
   const code=!failed.length?'heartbeat_accepted':failed.length<answers.length?`heartbeat_${failed[0].by}_failed`:outcome==='rejected'?'heartbeat_rejected':'heartbeat_result_unknown';
   await finishAuxiliary(env,attempt,outcome,code);
  }
 }
 const digestMs=watchDuration(env.UPTIME_DIGEST_INTERVAL_MS,604800000);
 if(!runnersHealthy||!canMail)return;
 const digestId=`healthy-digest:${Math.floor(now/digestMs)}`;
 const sent=await env.DB.prepare("SELECT 1 FROM auxiliary_attempts WHERE scope='watch' AND job_id=? AND outcome IN ('accepted','uncertain')").bind(digestId).first();
 if(sent)return;
 if(watcher.lost)return;
 if(watcher.calls.length){
  const ping=await env.DB.prepare("SELECT at,outcome FROM monitoring_watch WHERE id='external-heartbeat'").first<{at:number;outcome:string}>();
  if(ping?.outcome!=='accepted'||now-ping.at>pingMs)return;
 }
 // Array.every on an empty installation is true, but no enabled check is no evidence of health.
 const monitored=await env.DB.prepare(`SELECT 1 FROM monitors m WHERE json_extract(m.definition,'$.enabled')=1 AND ${watchableMonitor} LIMIT 1`).first();
 if(!monitored||!await healthy())return;
 // Health is judged on the checks that run. The mail says how many do not, and claims no overall health when most do not.
 // Practice drills and an agent's own disposable checks are not what the company watches.
 const watching=await env.DB.prepare(`SELECT COUNT(*) AS total,COALESCE(SUM(json_extract(m.definition,'$.enabled')=0),0) AS paused FROM monitors m
  WHERE ${ordinaryMonitor} AND NOT EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors own WHERE own.monitor_id=m.id)`).first<{total:number;paused:number}>(),{total,paused}=watching!;
 const pausedText=paused?`${paused} of ${total} checks ${paused===1?'is':'are'} paused`:'';
 const warningText=await legacy();
 await ownerNotice(env,digestId,warningText?'Uptime: monitoring configuration needs attention':paused*2>total?`Uptime: ${pausedText}`:'Uptime: all healthy',`${pausedText?`${pausedText}. Nothing is checked or alerted there until you resume ${paused===1?'it':'them'}. Every check that runs is healthy.\n\n`:''}Scheduled monitoring and runner contact are healthy as this mail is written. It is not a report on the past week: open a monitor's Reports to see how much of that time was observed.${watcher.calls.length?' The configured external heartbeat is healthy.':' No outside service watches Uptime itself: set one in Settings › Alerts, so that somebody is told when Uptime stops.'} Keep the mailbox and phone receiving watcher notices independent of the hosting provider. A missing weekly digest is a signal to investigate.${warningText?`\n\n${warningText}`:''}`,now,retryMs)
}
