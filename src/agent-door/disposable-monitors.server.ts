import {drillReadFence} from './drill-authority.server.ts'
import {disposableCreatorBinding} from '../domain/disposable-activity.server.ts'
import type {ToolContext} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import {accessFence} from '../domain/access.server.ts'
import {authorizedDatabase} from '../domain/access-database.server.ts'
import {mutationGuard} from '../domain/audit.server.ts'
import {agentActorRef} from '../domain/agent-actor.ts'
import {get,save,type Bindings} from '../domain/control.server.ts'
import {DisposableInUse,sharedWork} from '../domain/disposable-cleanup.server.ts'
import {erase} from '../domain/erasure.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {authority,unavailable} from './authority.server.ts'
import {createdMonitor} from './created-monitor.server.ts'
import {monitorRead} from './reads.server.ts'
import {delegation} from './work.server.ts'

const actor=(ctx:ToolContext)=>({kind:'feature' as const,ref:agentActorRef(ctx.agent.id),delegation:delegation(ctx)})
async function creatorBinding(env:Bindings,ctx:ToolContext){
 const binding=await disposableCreatorBinding(env,ctx)
 if(!binding)throw new ToolRefusal('native_permission_required')
 return binding
}

// Check the Business decision again in the transaction that grants or consumes
// cleanup. A signed policy replacement, delivered revocation or stop during
// erasure planning must invalidate the pending write.
function lifecycleDatabase(env:Bindings,ctx:ToolContext,access:Parameters<typeof authorizedDatabase>[1],tool:'uptime.monitors.create'|'uptime.monitors.dispose'){
 return authorizedDatabase(env,access,()=>[mutationGuard(env,`EXISTS(
  SELECT 1 FROM agent_door_audit a JOIN agent_door_relay r ON r.decision_id=a.id
  JOIN agent_door_agents native ON native.id=a.agent AND native.revoked=0 AND native.sponsor=?
  JOIN oa_operators o ON o.id=native.sponsor AND o.status='active' AND o.role='owner'
  JOIN agent_door_state s ON s.id=1 JOIN bs_settings b ON b.singleton=1
  WHERE a.id=? AND a.agent=? AND json_extract(a.row,'$.consent')=?
  AND json_extract(a.row,'$.sponsor.id')=native.sponsor AND json_extract(a.row,'$.client_id')=?
  AND json_extract(a.row,'$.tool')=?
  AND json_extract(a.row,'$.revision')=json_extract(s.envelope,'$.revision')
  AND r.business=json_extract(s.envelope,'$.business') AND r.business=json_extract(b.document,'$.business')
  AND json_extract(s.envelope,'$.iss')=? AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.aud')=?
  AND b.stopped=0 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
  AND json_extract(s.envelope,'$.exp')>unixepoch()
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
  AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=?))`,
 [ctx.person.id,ctx.operationId,ctx.agent.id,ctx.consent,ctx.clientId,tool,env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,ctx.origin,ctx.consent,ctx.agent.id])])
}

export async function createDisposable(env:Bindings,ctx:ToolContext,definition:Record<string,unknown>){
 const access=await authority(env,ctx,'owner',[],definition,true)
 const binding=await creatorBinding(env,ctx)
 const db=lifecycleDatabase(env,ctx,access,'uptime.monitors.create')
 const monitor=await save({...env,DB:db},{...definition,type:'http',network:'public',enabled:false},undefined,actor(ctx),undefined,{operatorId:ctx.person.id,binding})
 ctx.emit('monitor.created',`uptime://monitors/${monitor!.id}`)
 return {...await monitorRead(env,ctx,monitor!.id),...await createdMonitor(env,ctx,monitor!.id,monitor!.definition,definition)}
}

export async function disposableSelection(env:Bindings,ctx:ToolContext,id:string){
 const access=await authority(env,ctx,'owner',[id],undefined,true)
 const binding=await creatorBinding(env,ctx)
 const owned=await env.DB.prepare('SELECT 1 FROM uptime_agent_disposable_monitors WHERE monitor_id=? AND operator_id=? AND creator_binding=?').bind(id,ctx.person.id,binding).first()
 if(!owned)throw unavailable()
 return {access,binding}
}

// The caller can read this monitor, so say that it is there, who may remove it and why.
const ownerRemoves=(why:string)=>new ToolRefusal('owner_removal_required',undefined,{reason:why+' A workspace owner must remove it in Uptime.'})
export async function disposalSelection(env:Bindings,ctx:ToolContext,id:string){
 await authority(env,ctx,'owner',[id],undefined,true)
 const granted=await env.DB.prepare('SELECT operator_id,creator_binding FROM uptime_agent_disposable_monitors WHERE monitor_id=?').bind(id).first<{operator_id:string;creator_binding:string}>()
 if(!granted)throw ownerRemoves('No agent may remove this monitor. It was not created with lifecycle creator_managed, or an owner has since run a manual check on it.')
 if(granted.operator_id!==ctx.person.id||granted.creator_binding!==await creatorBinding(env,ctx))
  throw ownerRemoves('Only the consent that created this monitor may remove it, and this call has another one. A renewed connection can bring a new consent.')
 return disposableSelection(env,ctx,id)
}

const receiptBinding=(binding:string,id:string,version:number)=>sha(JSON.stringify([binding,id,version]))

// Only a retained admission can expose an installation-local receipt. The digest
// includes the canonical arguments, the tool name and the admitted client.
export async function committedDisposal(env:Bindings,ctx:ToolContext,id:string,version:number){
 const access=await authority(env,ctx,'owner',[],undefined,true)
 if(access.kind!=='agent'||access.nativeRole!=='owner')throw unavailable()
 const owner=accessFence(access)
 const replay=await receiptBinding(await creatorBinding(env,ctx),id,version)
 const row=await env.DB.prepare(`SELECT r.id,r.counts,r.completed_at FROM uptime_agent_disposable_receipts w
  JOIN uptime_erasure_receipts r ON r.id=w.receipt_id JOIN agent_door_calls c ON c.decision_id=w.decision_id AND c.digest=w.argument_digest
  JOIN agent_door_agents a ON a.id=c.agent AND a.revoked=0 AND a.sponsor=w.operator_id
  JOIN agent_door_state s ON s.id=1 JOIN bs_settings b ON b.singleton=1
  JOIN agent_door_relay relay ON relay.decision_id=c.decision_id
  WHERE b.stopped=0 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
   AND relay.business=json_extract(s.envelope,'$.business') AND relay.business=json_extract(b.document,'$.business')
   AND json_extract(s.envelope,'$.iss')=? AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.aud')=? AND json_extract(s.envelope,'$.exp')>unixepoch()
   AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?)
   AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
   AND w.replay_binding=? AND w.operator_id=? AND c.agent=? AND c.key=? AND (${owner.sql})`)
  .bind(env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,ctx.origin,ctx.consent, replay,ctx.person.id,ctx.agent.id,ctx.idempotencyKey,...owner.params).first<{id:string;counts:string;completed_at:number}>()
 if(!row)return null
 return {id,removed:true,receiptId:row.id,receipt:{id:row.id,entityKind:'monitor',counts:JSON.parse(row.counts),completedAt:row.completed_at}}
}

export async function dispose(env:Bindings,ctx:ToolContext,id:string,version:number){
 const {access,binding}=await disposalSelection(env,ctx,id)
 const monitor=await get(env,id)
 if(!monitor)throw unavailable()
 if(monitor.revision!==version)throw new ToolRefusal('revision_conflict')
 if(monitor.definition.enabled)throw new ToolRefusal('pause_required')
 const creator={operatorId:ctx.person.id,agentId:ctx.agent.id,clientId:ctx.clientId!,consent:ctx.consent!}
 const shared=await sharedWork(env,id,creator)
 if(shared.length)throw ownerRemoves(`Someone other than its creator ${shared.join(' and ')}, so its history is shared.`)
 try{
  const replayBinding=await receiptBinding(binding,id,version)
  const result=await erase({...env,DB:lifecycleDatabase(env,ctx,access,'uptime.monitors.dispose')},'monitor',id,actor(ctx),monitor.definition.name,{version,binding,...creator,decisionId:ctx.operationId!,callKey:ctx.idempotencyKey!,replayBinding})
  ctx.emit('monitor.erased',`uptime://erasures/${result.receipt.id}`)
  return {id,removed:true,receiptId:result.receipt.id,receipt:result.receipt}
 }catch(error){
  if(error instanceof DisposableInUse)throw new ToolRefusal('disposable_in_use',error.message)
  throw error
 }
}

// Notes stay with the local witness even when the call replay window closes.
// A receipt ID locates the record. Only the currently authorized creator can read it.
export async function retainedDrill(env:Bindings,ctx:ToolContext,receiptId:string){
 const access=await authority(env,ctx,'owner',[],undefined,true)
 const binding=await creatorBinding(env,ctx),owner=accessFence(access),business=drillReadFence(env,ctx)
 const row=await env.DB.prepare(`SELECT json_extract(w.drill_record,'$.comments') AS comments
  FROM uptime_agent_disposable_receipts w JOIN agent_door_relay relay ON relay.decision_id=w.decision_id
  JOIN bs_settings b ON b.singleton=1 AND relay.business=json_extract(b.document,'$.business')
  WHERE w.receipt_id=? AND w.operator_id=? AND json_extract(w.drill_record,'$.binding')=?
  AND (${owner.sql}) AND (${business.sql})`).bind(receiptId,ctx.person.id,binding,...owner.params,...business.params).first<{comments:string}>()
 if(!row)throw unavailable()
 return {receiptId,state:'removed',comments:JSON.parse(row.comments)}
}
