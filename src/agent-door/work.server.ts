import type {Bindings} from '../domain/control.server.ts'
import {cronErrorClass,type CronTrace} from '../domain/cron-telemetry.server.ts'
import type {ToolContext,Principal} from '../base/modules/agent-door/index.ts'
import {operationKey} from '../base/modules/agent-door/operation.ts'
import {monitorAdmission} from './monitor-authority.server.ts'
import {accessFence} from '../domain/access.server.ts'
import {authority,dispatchMonitor} from './authority.server.ts'
import {HOSTED_RUNNER_ID,usesHostedMinuteGrid} from '../domain/hosted-runner.ts'
import {CRON_MINUTE,hostedMinuteClaim} from '../domain/schedule.ts'
import {newest,type RunnerClaim} from '../domain/attempt-claims.server.ts'
// @ts-ignore Shared immutable maintenance calendar.
import {activeMaintenance} from '../domain/planned-maintenance.mjs'
// Native helpers also run under Node; load the Worker composition only for agent work.
const agentDoor=async(env:Bindings,trace?:CronTrace,claim?:RunnerClaim,dispatchScope?:string)=>(await import('./index.server.ts')).uptimeAgentDoor(env,trace,claim,dispatchScope)
export type SavedPrincipal={drillConsentId?:string;person:{id:string};agent:Principal['agent'];scopes:string[];clientId?:string;consent?:string;operationId?:string;idempotencyKey?:string|null;attribution?:ToolContext['actor'];approvers?:{id:string;name:string}[]}
export const delegation=(c:ToolContext):SavedPrincipal=>({person:{id:c.person.id},agent:{...c.agent},scopes:[...c.scopes],operationId:c.operationId,idempotencyKey:c.idempotencyKey,attribution:c.actor,approvers:c.approvers.map(person=>({...person})),...(c.clientId?{clientId:c.clientId}:{}),...(c.consent?{consent:c.consent}:{})})
// Legacy queue snapshots cannot establish the originating admission. They need
// fresh native preparation; never manufacture a replacement operation or key.
const admitted=(who:SavedPrincipal)=>typeof who.operationId==='string'&&who.operationId.length>0&&typeof who.idempotencyKey==='string'&&who.idempotencyKey.length>0
// A claimed task is handed to its authenticated runner once, just like native
// runner_assignments.delivered_at. A lost response remains missing evidence;
// it cannot become permission to send the same network request twice.
// `claim` is what the runner's own request verified and asks (claimAttempt), passed to its admitted claim in this request.
export async function agentRunnerTask(env:Bindings,runnerId:string,monitorId:string|null,dueThrough?:number,trace?:CronTrace,claim?:RunnerClaim){
 // The pending delivery, the sources of work and the policy version describe the same instant. A check another runner already
 // started under its own admission comes first, as in the native claim: this runner's part of it is delivered only within its lease,
 // after this runner's own admission. Manual work keeps precedence over scheduled work.
 // A started part is a source only when this claim can take it, by the native claim's own rules: unpinned, pinned to the region this
 // request verified, or the Worker's own (`mine`), and its monitor not paused (its pending choice). A part this claim cannot take (a
 // lapsed, moved or rebound location, a pause begun during the check) is never handed over, so it neither comes back for a fresh
 // admission on every poll nor holds back this runner's other work.
 const [handoffs,started,manual,scheduled,policyState]=await env.DB.batch<any>([
  // Delivered handoffs are kept, one for every check. Asked for one monitor, read that monitor's by its index, never all of them:
  // +rowid sorts the few found instead of walking the table in rowid order.
  monitorId===null?env.DB.prepare('SELECT * FROM uptime_agent_handoffs WHERE runner_id=? AND delivered_at IS NULL ORDER BY rowid LIMIT 1').bind(runnerId)
   :env.DB.prepare('SELECT * FROM uptime_agent_handoffs WHERE monitor_id=? AND runner_id=? AND delivered_at IS NULL ORDER BY +rowid LIMIT 1').bind(monitorId,runnerId),
  env.DB.prepare(`SELECT m.id,m.revision,m.definition current_definition,s.due_at next_due,COALESCE(am.principal,r.principal) principal,s.id slot_id,1 started FROM slots s
   JOIN runner_assignments a ON a.slot_id=s.id AND a.runner_id=?2 AND a.delivered_at IS NULL AND (?2=?5 OR json_extract(s.definition,'$.assignments') IS NULL OR EXISTS(SELECT 1 FROM json_each(s.definition,'$.assignments') p
    WHERE p.key=a.probe AND (json_extract(p.value,'$.region') IS NULL OR json_extract(p.value,'$.region')=?4)))
   JOIN checking_monitors m ON m.id=s.monitor_id AND m.revision=s.revision
   LEFT JOIN uptime_agent_manual am ON am.slot_id=s.id LEFT JOIN uptime_agent_revisions r ON r.monitor_id=s.monitor_id AND r.revision=s.revision
   WHERE s.status='running' AND s.hosted IS NULL AND s.lease_until>?3 AND (?1 IS NULL OR m.id=?1) AND COALESCE(am.principal,r.principal) IS NOT NULL AND ${newest('s.id')}
   ORDER BY s.manual,s.due_at`).bind(monitorId,runnerId,Date.now(),claim?.region??null,HOSTED_RUNNER_ID),
  env.DB.prepare(`SELECT m.id,m.revision,s.due_at next_due,a.principal,s.id slot_id FROM slots s JOIN uptime_agent_manual a ON a.slot_id=s.id JOIN checking_monitors m ON m.id=s.monitor_id WHERE s.status='queued' AND s.manual=1 AND m.revision=s.revision AND (? IS NULL OR m.id=?) AND EXISTS(SELECT 1 FROM json_each(json_extract(s.definition,'$.assignments')) a WHERE json_extract(a.value,'$.runnerId')=?) ORDER BY s.due_at LIMIT 1`).bind(monitorId,monitorId,runnerId),
  env.DB.prepare(`SELECT m.id,m.revision,m.next_due,m.definition,r.principal FROM checking_monitors m JOIN uptime_agent_revisions r ON r.monitor_id=m.id AND r.revision=m.revision
   WHERE json_extract(m.definition,'$.enabled')=1 AND (m.next_due<=? OR EXISTS(SELECT 1 FROM slots s WHERE s.monitor_id=m.id AND s.manual=1 AND s.status='queued')) AND (? IS NULL OR m.id=?)
   AND EXISTS(SELECT 1 FROM json_each(m.definition,'$.assignments') a WHERE json_extract(a.value,'$.runnerId')=?) ORDER BY m.next_due,m.id LIMIT 1`).bind(dueThrough??Date.now(),monitorId,monitorId,runnerId),
  env.DB.prepare('SELECT envelope,local_revision,local_paused FROM agent_door_state WHERE id=1'),
 ])
 const skip=(reason:string)=>{if(trace){trace.reason=reason;if(trace.claim)trace.claim.outcome=reason}return null};
 const now=Date.now(),start=started.results.find(row=>activeMaintenance(JSON.parse(row.current_definition),now)?.mode!=='pause')
 const offer=async(row:any,pending:any)=>{
  const definition=row?.definition&&JSON.parse(row.definition);
  const scheduledDue=dueThrough!==undefined&&definition?.intervalMs===CRON_MINUTE&&usesHostedMinuteGrid(definition,runnerId)&&row.next_due<=dueThrough
   ?hostedMinuteClaim(row.next_due,dueThrough).dueAt:undefined;
  // The previous tick can still own its handoff. Use a separate immutable
  // handoff for this due boundary so that it can be claimed independently.
  if(scheduledDue!==undefined&&pending&&JSON.parse(pending.args).scheduled_due!==scheduledDue)pending=undefined;
  if(!pending){
   if(!row)return null
   const state=policyState.results[0]
   const policy=state?.envelope?JSON.parse(state.envelope).seq:state?.local_revision??0
   const who:SavedPrincipal=JSON.parse(row.principal)
   if(!admitted(who))return skip('missing_originating_admission')
   const id=crypto.randomUUID(),key=`runner:${runnerId}:${row.slot_id??row.id}:${row.revision}:${scheduledDue??row.next_due}:${policy}:${state?.local_paused??0}`,args={id:row.id,version:row.revision,runner_id:runnerId,handoff_id:id,idempotency_key:who.idempotencyKey,...(dueThrough===undefined?{}:{due_through:dueThrough}),...(scheduledDue===undefined?{}:{scheduled_due:scheduledDue})}
   // A handoff answered without taking its check (refused for a lapsed policy or a full minute, or failed) leaves that check
   // still waiting: the monitor's next due time and queued manual slot do not move, so this same key comes back every run.
   // Hand it over again rather than never checking the monitor until its next edit. A check that was taken keeps its handoff:
   // its slot exists (or its manual slot left the queue), so no check is ever sent twice.
   // A started check is taken for this runner once its part is delivered.
   const untaken=row.started?"EXISTS(SELECT 1 FROM runner_assignments WHERE slot_id=?2 AND runner_id=?3 AND delivered_at IS NULL)":
    row.slot_id?"EXISTS(SELECT 1 FROM slots WHERE id=?2 AND status='queued')":'NOT EXISTS(SELECT 1 FROM slots WHERE id=?2)'
   const [,,saved]=await env.DB.batch<any>([
    env.DB.prepare(`DELETE FROM uptime_agent_handoffs WHERE operation_key=?1 AND delivered_at IS NOT NULL AND ${untaken}`).bind(key,row.slot_id??`${row.id}:${row.revision}:${scheduledDue??row.next_due}`,...(row.started?[runnerId]:[])),
    env.DB.prepare('INSERT OR IGNORE INTO uptime_agent_handoffs(id,monitor_id,revision,runner_id,operation_key,args,principal) VALUES(?,?,?,?,?,?,?)').bind(id,row.id,row.revision,runnerId,key,JSON.stringify(args),row.principal),
    env.DB.prepare('SELECT * FROM uptime_agent_handoffs WHERE operation_key=? AND delivered_at IS NULL').bind(key),
   ])
   pending=saved.results[0]
   if(!pending)return skip('handoff_unavailable')
  }
  const who:SavedPrincipal=JSON.parse(pending.principal)
  if(!admitted(who))return skip('missing_originating_admission')
  const args=JSON.parse(pending.args);
  if(trace)trace.claim={dueThrough:args.due_through??null,oldNextDue:null,committedNextDue:null,outcome:'no_claim'};
  try{
   // Re-read native admission even when the Base outcome is a completed replay.
   // Base separately checks current Pause, policy, scopes and consent at invoke.
   const invoke=async ()=>{
    const {access}=await dispatchMonitor(env,who,pending.monitor_id,'respond')
    // The import scope admits moving checks in without operating Uptime. A check it created runs under that same scope.
    const scope=who.scopes.includes('uptime:import')&&!who.scopes.includes('uptime:operate')?'uptime:import':undefined
    return {access,outcome:await (await agentDoor(env,trace,claim,scope)).invoke('uptime.checks.dispatch',args,who)}
   };
   const {access,outcome}=await (trace?trace.measure('agentAdmissionAndClaim',invoke):invoke());
   if(outcome.outcome==='pending')return skip('approval_pending');
   // A competing invocation may still be committing this immutable handoff.
   // Its caller must be able to mark delivery after the native claim succeeds.
   if(outcome.code==='call_in_progress'||outcome.code==='decision_busy')return skip(outcome.code);
   const task=(outcome.result as any)?.task
   const consume=env.DB.prepare('UPDATE uptime_agent_handoffs SET delivered_at=? WHERE id=? AND delivered_at IS NULL RETURNING id').bind(Date.now(),pending.id)
   // From here on nobody can ask for this task again: its handoff is delivered. The call keeps its key, digest, decision and
   // outcome for the whole replay window, and not a copy of the monitor's definition for every check.
   const settle=env.DB.prepare(`UPDATE agent_door_calls SET outcome=json_set(outcome,'$.result',json('{"task":null}')) WHERE agent=? AND key=?
    AND state='done' AND json_type(outcome,'$.result.task')='object' AND EXISTS(SELECT 1 FROM uptime_agent_handoffs WHERE id=? AND delivered_at IS NOT NULL)`)
    .bind(who.agent.id,operationKey(who.operationId!,'uptime.checks.dispatch',who.idempotencyKey!,pending.id),pending.id)
   // A completed admission can replay. Consume stale handoffs too, but never
   // release a browser task after a pause, replacement, Stop or revocation.
   if(task?.definition.type==='flow'){
    const native=accessFence(access),policy=monitorAdmission(env,who,true,{revision:outcome.decision?.revision??null})
    const [mark,,live]=await env.DB.batch([consume,settle,env.DB.prepare(`SELECT 1 FROM checking_monitors m JOIN runners r ON r.runner_id=?
     WHERE m.id=? AND m.revision=? AND json_extract(m.definition,'$.enabled')=1 AND r.revoked_at IS NULL
     AND (${native.sql}) AND (${policy.sql})`).bind(runnerId,pending.monitor_id,pending.revision,...native.params,...policy.params)])
    if(!live.results.length||!mark.results.length)return skip('handoff_unavailable')
   }else if(!(await env.DB.batch([consume,settle]))[0].results.length)return skip('handoff_already_delivered')
   if(outcome.outcome!=='done')return skip(outcome.code??'agent_refused');
   if(task&&trace?.claim)trace.claim.outcome='claimed';
   return task??skip('agent_no_claim');
  }catch(error){return skip(cronErrorClass(error))}
 }
 const task=await offer(start??manual.results[0]??scheduled.results[0],handoffs.results[0])
 // A started part handed over but not taken (its admission refused, or another poll took it first) does not hold back this runner's
 // manual or scheduled agent work, as in the native claim.
 if(task||!start||handoffs.results[0])return task
 const next=manual.results[0]??scheduled.results[0]
 return next?offer(next,undefined):null
}
export async function notificationAdmission(env:Bindings,id:string){
 if(!await (await import('../domain/alert-drill-scheduler.server.ts')).scheduledDrillAdmission(env,id))return {allowed:false as const}
 const source=await env.DB.prepare('SELECT principal FROM uptime_agent_notifications WHERE delivery_id=?').bind(id).first<{principal:string}>()
 if(!source)return {allowed:true as const}
 const who:SavedPrincipal=JSON.parse(source.principal),person=await (await import('./authority.server.ts')).nativePerson(env,who.person.id)
 if(!person||!admitted(who))return {allowed:false as const}
 try{
  const access=await authority(env,{...who,person},'secret_write',[],undefined,true)
  const row=await env.DB.prepare('SELECT destination_id,credential_id FROM notification_jobs WHERE id=?').bind(id).first<any>();if(!row)return {allowed:false as const}
  const answer=await (await agentDoor(env)).invoke('uptime.destinations.dispatch',{id:row.destination_id,delivery_id:id,credential_id:row.credential_id,idempotency_key:who.idempotencyKey},who)
  return answer.outcome==='done'?{allowed:true as const,access}:{allowed:false as const}
 }catch{return {allowed:false as const}}
}
export async function agentDiscoveryTask(env:Bindings,runnerId:string){
 const row=await env.DB.prepare(`SELECT d.id,d.principal FROM uptime_agent_discoveries d JOIN discovery_jobs j ON j.id=d.id WHERE d.delivered_at IS NULL AND j.status IN('queued','running') ORDER BY j.created_at LIMIT 1`).first<{id:string;principal:string}>()
 if(!row)return null
 const who:SavedPrincipal=JSON.parse(row.principal),person=await (await import('./authority.server.ts')).nativePerson(env,who.person.id)
 if(!person||!admitted(who))return null
 try{await authority(env,{...who,person},'discovery_write',[],undefined,true)
  const answer=await (await agentDoor(env)).invoke('uptime.discovery.dispatch',{id:row.id,runner_id:runnerId,idempotency_key:who.idempotencyKey},who)
  if(answer.outcome!=='done')return null
  const marked=await env.DB.prepare('UPDATE uptime_agent_discoveries SET delivered_at=? WHERE id=? AND delivered_at IS NULL RETURNING id').bind(Date.now(),row.id).all()
  return marked.results.length?(answer.result as any)?.job??null:null
 }catch{return null}
}
