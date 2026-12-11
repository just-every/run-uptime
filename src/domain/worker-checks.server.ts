import type {Bindings} from './control.server.ts'
import type {MinuteWork} from './minute-work.server.ts'
import {HOSTED_RUNNER_ID,HOSTED_TYPES,hostedInstallation} from './hosted-runner.ts'
import {protocolRequests} from './worker-protocol-budget.ts'
// @ts-ignore Shared protocol settings.
import {isProtocol} from './protocol/settings.mjs'
import type {Allowance,SubrequestBudget} from './worker-budget.ts'
import {CRON_MINUTE} from './schedule.ts'
import {CronStepError,cronErrorClass,cronMeasure,type CronTrace} from './cron-telemetry.server.ts'
// Worst case without redirects: per probe, A+AAAA and one canary read, then A+AAAA and every target attempt.
// Unspent reservation (cached DNS, a first attempt that passed) returns to the run for the next monitor.
function worstCase(definition:any,probes:string[],validated:Set<string>){
 const dns=(url:string)=>validated.has(new URL(url).hostname)?0:2;
 return probes.reduce((sum,probe)=>{
  const canary=definition.assignments?.[probe]?.canaryUrl;
  // A heartbeat sends no request: it is judged from the receipts already stored.
  const target=definition.type==='heartbeat'?0:isProtocol(definition.type)?
   protocolRequests(definition)*(definition.retries+1):dns(definition.url)+definition.retries+1;
  return sum+(canary?dns(canary)+1:0)+target;
 },0);
}
// Console kicks and mixed protocol runs keep their shared DNS request budget.
function unresolvedHosts(definition:any,probes:string[],validated:Set<string>){
 const urls=[...probes.map(probe=>definition.assignments?.[probe]?.canaryUrl),isProtocol(definition.type)?undefined:definition.url];
 return urls.filter(Boolean).map(url=>new URL(url).hostname).filter(host=>!validated.has(host));
}
// The Worker's own contact is the latest result one of its checks had accepted.
export function recordHostedContact(db:D1Database,contactAt:number){
 return db.prepare(`UPDATE runners SET last_contact_at=?1 WHERE runner_id=?2 AND revoked_at IS NULL
  AND (last_contact_at IS NULL OR last_contact_at<?1)`).bind(contactAt,HOSTED_RUNNER_ID);
}
type Options={
 scheduledAt?:number;limit?:number;trace?:CronTrace;
 housekeeping?:(results:D1Result[])=>void;
 /** Statements the run owes before its checks; they share the one read that finds the due monitors. */
 first?:(now:number)=>D1PreparedStatement[];
 /** Names the failure of the transaction that carries `first`: none of it was applied and no check ran. */
 refused?:(error:unknown)=>unknown;
 /** Receives the run's contact time instead of the write this function would make. */
 contact?:(at:number)=>void;
};
// Select only this Worker's assignments: it must never advance a private runner's schedule.
// The run plans and budgets; each check claims, probes and completes in `work`.
export async function scheduledPublicChecks(env:Bindings,budget:SubrequestBudget,work:Pick<MinuteWork,'check'>,{scheduledAt,limit=100,first,refused,contact,trace,housekeeping}:Options={}){
 const measure=cronMeasure(trace);
 if(!hostedInstallation(env)){
  if(trace)trace.reason='hosted_checks_disabled';
  const statements=first?.(Date.now())??[];
  if(statements.length){
   const results=await measure('housekeeping',()=>env.DB.batch(statements).catch(error=>{throw refused?.(error)??error}));
   housekeeping?.(results);
  }
  return;
 }
 const earlyBy=scheduledAt===undefined?0:scheduledAt-Date.now();
 // An early tick (within half a minute) still owns this minute. Wait until its boundary so
 // real probe evidence and acceptance windows keep their usual clock rules.
 if(earlyBy>0&&earlyBy<=CRON_MINUTE/2)await measure('waitForBoundary',()=>new Promise(resolve=>setTimeout(resolve,earlyBy+1)));
 const now=Date.now();
 // An ordinary tick has a fixed due boundary regardless of delivery jitter.
 // If a tick arrives a minute or more late, advance past the missed windows once.
 const cronThrough=scheduledAt===undefined?undefined:Math.min(now,Math.max(scheduledAt,Math.floor(now/CRON_MINUTE)*CRON_MINUTE));
 // Bootstrap once both installation identities are known. The reads still
 // observe a restored database or a newly selected binding immediately.
 const ready=env.DB.prepare(`SELECT 1 WHERE EXISTS(SELECT 1 FROM runners WHERE runner_id=?)
  AND EXISTS(SELECT 1 FROM runners WHERE legacy_key=1)`).bind(HOSTED_RUNNER_ID);
 // Start the pending-assignment lookup at live leases. Unary + excludes the
 // retained monitor-history index; CROSS JOIN keeps the assignment lookup second.
 const candidates=env.DB.prepare(`SELECT m.id,m.revision,m.next_due,m.definition,p.version AS snapshot_version,p.retention_days,p.masks,p.safe_values,p.screenshot
  FROM monitors m LEFT JOIN failure_snapshot_settings p ON p.monitor_id=m.id
  WHERE json_extract(definition,'$.enabled')=1 AND json_extract(definition,'$.network')='public'
  AND COALESCE(json_extract(definition,'$.type'),'http') IN (${HOSTED_TYPES.map(type=>`'${type}'`).join(',')})
  AND COALESCE(json_type(definition,'$.request'),'null')='null'
  AND COALESCE(json_type(definition,'$.tlsTrust'),'null')='null'
  AND EXISTS(SELECT 1 FROM json_each(m.definition,'$.assignments') a WHERE json_extract(a.value,'$.runnerId')=?3)
  AND (next_due<=?1 OR EXISTS(SELECT 1 FROM slots WHERE monitor_id=m.id AND manual=1 AND status='queued') OR
   EXISTS(SELECT 1 FROM slots s CROSS JOIN runner_assignments a ON a.slot_id=s.id WHERE +s.monitor_id=m.id AND s.status='running' AND s.hosted IS NULL AND s.lease_until>?2 AND a.runner_id=?3 AND a.delivered_at IS NULL)) ORDER BY next_due LIMIT ?4`).bind(cronThrough??now,now,HOSTED_RUNNER_ID,limit);
 const results=await measure('admissionAndDueSelection',()=>env.DB.batch<any>([...(first?.(now)??[]),ready,candidates]).catch(error=>{throw refused?.(error)??error}));
 housekeeping?.(results.slice(0,-2));
 const identity=results.at(-2)!,rows=results.at(-1)!.results as {
  id:string;revision:number;next_due:number;definition:string;snapshot_version:number|null;
  retention_days:number|null;masks:string|null;safe_values:string|null;screenshot:number|null;
 }[];
 if(trace){
  trace.counts.due=rows.length;
  if(cronThrough!==undefined)trace.counts.dueThrough=cronThrough;
  if(!rows.length)trace.reason='no_due_checks';
 }
 if(!identity.results.length)await measure('runnerRegistration',async ()=>(await import('./runner-registration.server.ts')).ensureFirstRunner(env));

 const due=rows.map(({id,revision,next_due,definition,snapshot_version,...policy})=>{
  const parsed=JSON.parse(definition);
  const hosted=parsed.probes.filter((probe:string)=>parsed.assignments[probe]?.runnerId===HOSTED_RUNNER_ID);
  return {parsed,hosted,check:{id,revision,next_due,definition,
   snapshotPolicy:snapshot_version===null?null:{...policy,version:snapshot_version}}};
 });
 const validated=new Set<string>();
 const waiting=[...due],running=new Set<Promise<void>>();
 let contactAt=0,failed:{error:unknown}|undefined;
 // HTTP checks open at most two connections at once, for DNS validation. Keep
 // the existing limit for console kicks and protocol-specific checks.
 const concurrentHttp=scheduledAt!==undefined&&due.every(row=>!isProtocol(row.parsed.type));
 const concurrency=concurrentHttp?3:2;
 const requestedHosts=new Set<string>();
 async function check(row:typeof due[number],allowance:Allowance,known:string[]){
  const startedAt=Date.now();
  const detail:Record<string,unknown>={plannedDueAt:row.check.next_due,startedAt,
   monitorId:/^[a-f0-9-]{36}$/i.test(row.check.id)?row.check.id:null};
  try{
   const result=await work.check(row.check,allowance.reserved,known,cronThrough);
   if('report' in result){
    Object.assign(detail,result.report);
    trace?.checkReports.push(result.report);
    if('errorClass' in result)throw new CronStepError(result.errorClass);
   }
   const checked='value' in result?result.value:result;
   allowance.spend(checked.spent);
   for(const host of checked.validated)validated.add(host);
   contactAt=Math.max(contactAt,checked.contactAt);
  }catch(error){
   detail.errorClass=cronErrorClass(error);
   failed??={error};
  }finally{
   allowance.release();
   if(trace)trace.checks.push({...detail,invocationElapsedMs:Date.now()-startedAt});
  }
 }
 try{
  while(waiting.length||running.size){
   if(!failed){
    const ready:{row:typeof due[number];allowance:Allowance;hosts:string[]}[]=[];
    for(let i=0;i<waiting.length&&running.size+ready.length<concurrency;){
     const row=waiting[i],hosts=concurrentHttp?[]:unresolvedHosts(row.parsed,row.hosted,validated);
     if(hosts.some(host=>requestedHosts.has(host))&&running.size+ready.length){i++;continue}
     const allowance=budget.reserve(worstCase(row.parsed,row.hosted,validated));
     if(!allowance){i++;continue}
     for(const host of hosts)requestedHosts.add(host);
     ready.push({row,allowance,hosts});
     waiting.splice(i,1);
    }
    const known=[...validated],extra=Math.floor(budget.remaining/Math.max(1,ready.length));
    for(const {row,allowance,hosts} of ready){
     allowance.expand(extra);
     const active=check(row,allowance,known).finally(()=>{
      running.delete(active);
      for(const host of hosts)requestedHosts.delete(host);
     });
     running.add(active);
    }
   }
   if(!running.size)break;
   await Promise.race(running);
  }
  if(failed){
   if(trace){trace.reason='check_failed';trace.counts.unvisited=waiting.length}
   throw failed.error;
  }
 }finally{
  if(contactAt){
   if(contact)contact(contactAt);
   else await recordHostedContact(env.DB,contactAt).run();
  }
 }
 const deferred=waiting.length;
 if(deferred&&trace){
  trace.reason='outbound_budget';
  trace.counts.deferred=deferred;
 }
 if(deferred&&!trace)console.warn(`Uptime deferred ${deferred} due public check(s) to the next scheduled run: this run's outbound request budget is spent.`);
}
