import {getCheck,monitorColumns,checkRevisionSql} from './monitor-row.server.ts'
import {expireCheckLeases} from './hosted-lease.server.ts'
import {agentRunnerTask} from '../agent-door/work.server.ts'
import {runnerIdentity} from './runner-registration.server.ts'
import {externalCheck,liveExternalCheck} from './external-check.server.ts'
import {claimGrants} from './effect-grants.server.ts'
import type {Bindings} from './control.server.ts'
import {cronMeasure,type CronTrace} from './cron-telemetry.server.ts'
import {mutationGuard} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {snapshotSettings} from './snapshot-policy.server.ts'
import {snapshotHeartbeat} from './heartbeat.server.ts'
import {claimDebt} from './cleanup-debt.server.ts'
import {acceptanceMs,CRON_MINUTE,hostedMinuteClaim,hostedMinuteNextDue,missedSlots,nextDueAfter} from './schedule.ts'
import {HOSTED_RUNNER_ID,hostedRegionProbe,usesHostedMinuteGrid} from './hosted-runner.ts'
// @ts-ignore Shared immutable maintenance calendar.
import {activeMaintenance,intervals} from './planned-maintenance.mjs'

// A vantage only ever runs its newest scheduled slot of a monitor. Once a newer scheduled slot is assigned to its runner (the runner
// fell behind: a long flow on its machine, a stalled machine), its part of an older slot is never delivered, and that slot keeps the
// part as missing evidence (coverage incomplete) rather than running it moments before the next one. Every scheduled slot is created
// at least one interval after each vantage's previous delivery (see the delivery below), so a vantage's own consecutive checks stay
// one interval apart however late it polls. `slot` is the slot about to be delivered and ?2 its runner.
export const newest=(slot:string)=>`NOT EXISTS(SELECT 1 FROM slots c JOIN slots n ON n.monitor_id=c.monitor_id AND n.manual=0 AND n.due_at>c.due_at WHERE c.id=${slot} AND c.manual=0 AND (json_extract(n.hosted,'$.runnerId')=?2 OR EXISTS(SELECT 1 FROM runner_assignments na WHERE na.slot_id=n.id AND na.runner_id=?2)))`
// `region` is the region this claim's own signed request verified for its runner (PROBE-001): a probe pinned to a region is handed only to a runner that verifies for it now.
// The Worker's own regional probes are the exception: no request carries them, and each result is placed by the data center its region's
// Durable Object measures (src/domain/region-probe.server.ts), so they are handed to the Worker like its other parts.
// `onShared` hears when this runner's claim starts a check that also has a part for the Worker: that part can be delivered only while
// the check's lease lasts, which ends before the next Cron minute, so the caller wakes the Worker for it at once (wakeHostedPart).
// An agent's monitor is claimed through its admission (agentRunnerTask), in this same request, so both reach that claim too.
export type RunnerClaim={region?:string|null;onShared?:(monitorId:string,revision:number)=>void};
export async function claimAttempt(env:Bindings,runnerId:string,{monitorId=null,dueThrough,trace,region,onShared}:{monitorId?:string|null;dueThrough?:number;trace?:CronTrace}&RunnerClaim={}){
 const delegated=await agentRunnerTask(env,runnerId,monitorId,dueThrough,trace,{region,onShared});if(delegated)return delegated;
 return nativeClaimAttempt(env,runnerId,monitorId,null,dueThrough,undefined,undefined,region,onShared)
}
// Trusted shared-door executor only; public runner protocols never choose this.
export async function claimAdmittedAttempt(env:Bindings,runnerId:string,operationId:string,{monitorId=null,dueThrough,scheduledDue,trace,region,onShared}:{monitorId?:string|null;dueThrough?:number;scheduledDue?:number;trace?:CronTrace}&RunnerClaim={}){
 return nativeClaimAttempt(env,runnerId,monitorId,operationId,dueThrough,scheduledDue,trace,region,onShared)
}
async function nativeClaimAttempt(env:Bindings,runnerId:string,monitorId:string|null,operationId:string|null,dueThrough?:number,scheduledDue?:number,trace?:CronTrace,region?:string|null,onShared?:(monitorId:string,revision:number)=>void){
 const now=Date.now(),through=dueThrough??now,measure=cronMeasure(trace),claim=trace?.claim;
 const target=monitorId===null?'':'AND id=?3';
 const bindings=monitorId===null?[through,runnerId]:[through,runnerId,monitorId];
 const dueStatement=env.DB.prepare(`SELECT ${monitorColumns} FROM checking_monitors monitors WHERE next_due<=?1 AND json_extract(definition,'$.enabled')=1 ${target} AND (json_extract(definition,'$.assignments') IS NULL OR EXISTS(SELECT 1 FROM json_each(json_extract(monitors.definition,'$.assignments')) a WHERE json_extract(a.value,'$.runnerId')=?2)) ORDER BY next_due`).bind(...bindings);
 if(claim)claim.dueThrough=through;
 const [,pendingResult,queuedResult,dueResult]=await measure('nativeClaimRead',()=>env.DB.batch<any>([
  expireCheckLeases(env.DB,now),
  env.DB.prepare(`SELECT s.*,m.definition AS current_definition FROM slots s JOIN checking_monitors m ON m.id=s.monitor_id JOIN runner_assignments a ON a.slot_id=s.id WHERE a.runner_id=?2 AND a.delivered_at IS NULL AND s.status='running' AND s.hosted IS NULL AND (json_extract(s.definition,'$.type')<>'flow' OR (m.revision=s.revision AND json_extract(m.definition,'$.enabled')=1)) AND s.lease_until>?3 AND (?4 IS NULL OR s.monitor_id=?4) AND (?5 IS NULL OR s.manual=1 OR s.due_at=?5) AND ${newest('s.id')} ORDER BY s.manual,s.due_at`).bind(null,runnerId,now,monitorId,scheduledDue??null),
  env.DB.prepare("SELECT s.*,m.definition AS current_definition,m.revision AS current_revision FROM slots s JOIN checking_monitors m ON m.id=s.monitor_id WHERE s.status='queued' AND s.manual=1 AND (? IS NULL OR s.monitor_id=?) AND (json_extract(s.definition,'$.assignments') IS NULL OR EXISTS(SELECT 1 FROM json_each(json_extract(s.definition,'$.assignments')) a WHERE json_extract(a.value,'$.runnerId')=?)) ORDER BY s.due_at").bind(monitorId,monitorId,runnerId),
  ...(scheduledDue===undefined?[]:[dueStatement]),
 ]));
 const pendingRows=pendingResult.results
 const allowed=async(row:any)=>{
  if(operationId===null)return !await env.DB.prepare('SELECT 1 FROM uptime_agent_revisions WHERE monitor_id=? AND revision=? UNION ALL SELECT 1 FROM uptime_agent_manual WHERE slot_id=?').bind(row.monitor_id??row.id,row.current_revision??row.revision,row.id).first()
  if(JSON.parse(row.definition).type!=='flow')return true
  // A manual check can race a scheduled admission for the same flow. Only
  // the operation that prepared this particular work can dispatch it.
  const owner=await env.DB.prepare(`SELECT COALESCE(
   (SELECT principal FROM uptime_agent_manual WHERE slot_id=?),
   (SELECT principal FROM uptime_agent_revisions WHERE monitor_id=? AND revision=?)) AS principal`)
   .bind(row.id,row.monitor_id??row.id,row.revision).first<{principal:string|null}>()
  return !!owner?.principal&&JSON.parse(owner.principal).operationId===operationId
 }
 const admittedPending=[];for(const row of pendingRows)if(await allowed(row))admittedPending.push(row);
 const pending=admittedPending.find(row=>activeMaintenance(JSON.parse(row.current_definition),now)?.mode!=='pause');
 let slot=pending,created=false;
 if(!slot){
  for(const queued of queuedResult.results){if(!await allowed(queued))continue;const definition=JSON.parse(queued.current_definition);if(!definition.enabled||queued.current_revision!==queued.revision){await env.DB.prepare("UPDATE slots SET status='interrupted' WHERE id=?").bind(queued.id).run()}else if(activeMaintenance(definition,now)?.mode!=='pause'){slot=queued;break}}
  if(!slot){
   // Calendar filtering considers every due monitor: a paused first row must
   // never starve unrelated monitors, or move their configured schedule.
   const {results:due}=dueResult??await dueStatement.all<any>();
   const admittedDue=[];for(const row of due)if(await allowed(row))admittedDue.push(row);
   const row=admittedDue.find(row=>activeMaintenance(JSON.parse(row.definition),now)?.mode!=='pause');
   if(row){
    const definition=JSON.parse(row.definition),until=now+acceptanceMs(definition);
    // Worker-only minute checks share the same grid as the hosted fast path.
    // Other checks leave at least one interval after the latest vantage delivery.
    const onGrid=usesHostedMinuteGrid(definition,runnerId),clock=onGrid?through:now;
    const minute=scheduledDue!==undefined&&onGrid&&definition.intervalMs===CRON_MINUTE?hostedMinuteClaim(row.next_due,through):null;
    const dueAt=minute?.dueAt??row.next_due;
    if(scheduledDue!==undefined&&scheduledDue!==dueAt)return null;
    const id=`${row.id}:${row.revision}:${dueAt}`;
    const nearestNext=nextDueAfter(dueAt,clock,definition.intervalMs);
    const next=minute?.nextDue??(onGrid?hostedMinuteNextDue(nearestNext,now,definition.intervalMs,dueThrough!==undefined):Math.max(nearestNext,now+definition.intervalMs));
    const missed=minute?.missedCount??missedSlots(row.next_due,clock,definition.intervalMs);
    if(claim){claim.oldNextDue=row.next_due;claim.outcome='claim_conflict'}
    const [,advanced,claimed]=await measure('nativeClaimCommit',()=>env.DB.batch<any>([
     env.DB.prepare("INSERT OR IGNORE INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count) SELECT ?,id,revision,?,'running',definition,'',?,? FROM checking_monitors WHERE id=? AND revision=? AND next_due=?").bind(id,dueAt,until,missed,row.id,row.revision,row.next_due),
     env.DB.prepare(`UPDATE monitors SET next_due=? WHERE id=? AND ${checkRevisionSql}=? AND next_due=? AND EXISTS(SELECT 1 FROM slots WHERE id=?)`).bind(next,row.id,row.revision,row.next_due,id),
     env.DB.prepare('SELECT * FROM slots WHERE id=?').bind(id),
    ]));
    created=advanced.meta.changes>0;
    if(claim&&created){claim.committedNextDue=next;claim.outcome='committed'}
    slot=claimed.results[0]
   }
  }
 }
 if(!slot||slot.hosted!=null)return null;
 const definition=JSON.parse(slot.definition),legacy=definition.assignments?null:await runnerIdentity(env);
 const assignments=definition.assignments??Object.fromEntries(definition.probes.map((p:string)=>[p,{runnerId:legacy?.runner_id,networkLabel:legacy?.network_label}]));
 const until=slot.status==='queued'?now+acceptanceMs(definition):slot.lease_until;
 const started=created||slot.status==='queued';
 await env.DB.batch([...(slot.status==='queued'?[env.DB.prepare("UPDATE slots SET status='running',lease_owner='',lease_until=? WHERE id=? AND status='queued'").bind(until,slot.id)]:[]),...definition.probes.map((p:string)=>env.DB.prepare("INSERT OR IGNORE INTO runner_assignments(slot_id,probe,runner_id) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM slots WHERE id=? AND status='running' AND lease_until>?)").bind(slot.id,p,assignments[p].runnerId,slot.id,now))]);
 if(started&&runnerId!==HOSTED_RUNNER_ID&&definition.probes.some((p:string)=>assignments[p]?.runnerId===HOSTED_RUNNER_ID))onShared?.(slot.monitor_id,slot.revision);
 // A part pinned to a region stays undelivered, so it reads as missing evidence (coverage Unknown), when the runner does not verify for it.
 const mine=definition.probes.filter((p:string)=>assignments[p].runnerId===runnerId&&(!assignments[p].region||assignments[p].region===region||hostedRegionProbe({assignments},p)));
 if(!mine.length)return null;
 // Record delivery at the transaction, not request entry: a claim delayed past
 // an older slot's classification deadline must not retroactively skip it.
 const current=await getCheck(env,slot.monitor_id);if(!current||activeMaintenance(current.definition,Date.now())?.mode==='pause')return null;
 // A flow's old lease must not start a browser after a pause, replacement or
 // resume. The delivery transaction below fences this exact current revision.
 if(definition.type==='flow'&&(!current.definition.enabled||current.revision!==slot.revision))return null;
 const pauseRanges=intervals({...current.definition,maintenanceUntil:0,maintenanceWindows:(current.definition.maintenanceWindows??[]).filter((window:any)=>window.mode==='pause')},now,until);
 // A revision that follows Settings checks the External check URL Settings holds now, not the copy it was saved with; each
 // delivered part records the URL it was handed, so its history says what was checked.
 const task=Object.values(assignments).some((a:any)=>a.canaryUrl)?liveExternalCheck({...definition,assignments},await externalCheck(env)):{...definition,assignments};
 const deliveryTime="MAX(?3,CAST(ROUND((julianday('now')-2440587.5)*86400000) AS INTEGER))";
 const runnerGuard=definition.type==='flow'?' AND EXISTS(SELECT 1 FROM runners WHERE runner_id=?2 AND revoked_at IS NULL)':'';
 const maintenanceGuard=`EXISTS(SELECT 1 FROM checking_monitors WHERE id=?5 AND revision=?6) AND NOT EXISTS(SELECT 1 FROM json_each(?7) w WHERE ${deliveryTime}>=json_extract(w.value,'$.startsAt') AND ${deliveryTime}<json_extract(w.value,'$.endsAt'))`;
 const changes=await measure('nativeClaimDelivery',()=>env.DB.batch([...mine.map((p:string)=>env.DB.prepare(`UPDATE runner_assignments SET delivered_at=${deliveryTime},external_check_url=?8 WHERE slot_id=?1 AND probe=?4 AND runner_id=?2 AND delivered_at IS NULL AND ${newest('?1')} AND EXISTS(SELECT 1 FROM slots WHERE id=?1 AND lease_until>${deliveryTime}) AND ${maintenanceGuard}${runnerGuard}`).bind(slot.id,runnerId,now,p,current.id,current.revision,JSON.stringify(pauseRanges),task.assignments[p].canaryUrl??null)),
  // New delivery resolves older undelivered classifications. Fence snapshots
  // in the same transaction so a concurrent checkpoint cannot freeze an old
  // missing classification after this runner has demonstrably advanced.
  env.DB.prepare('UPDATE evidence_generation SET generation=generation+1 WHERE monitor_id=? AND EXISTS(SELECT 1 FROM runner_assignments WHERE slot_id=? AND runner_id=? AND delivered_at>=?)').bind(slot.monitor_id,slot.id,runnerId,now),
  // Delivery advances private cadence, or an edit since this slot by the shorter interval.
  // A current Worker-only minute slot already set its next due time on the grid.
  ...(slot.manual?[]:[env.DB.prepare(`UPDATE monitors SET next_due=MAX(next_due,(SELECT MAX(delivered_at) FROM runner_assignments WHERE slot_id=?4 AND runner_id=?5)+MIN(?2,json_extract(definition,'$.intervalMs'))) WHERE id=?3 AND (?6=0 OR ${checkRevisionSql}<>?7) AND EXISTS(SELECT 1 FROM runner_assignments WHERE slot_id=?4 AND runner_id=?5 AND delivered_at>=?1)`).bind(now,definition.intervalMs,slot.monitor_id,slot.id,runnerId,Number(usesHostedMinuteGrid(definition,runnerId)),slot.revision)])]));
 const probes=mine.filter((_:string,i:number)=>changes[i].meta.changes);
 if(!probes.length)return null;
 return snapshotHeartbeat(env,{...await claimDebt(env,slot.monitor_id,definition),...await claimGrants(env,slot.monitor_id,Date.now()),snapshotPolicy:await snapshotSettings(env,slot.monitor_id),id:slot.id,monitorId:slot.monitor_id,revision:slot.revision,dueAt:slot.due_at,definition:task,probes,acceptUntil:until})
}
