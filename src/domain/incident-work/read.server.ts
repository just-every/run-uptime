import {incidentTiming} from '../incidents.server.ts'
import {mailDue} from '../notification-mail-history.server.ts'
import {attemptHistorySql,incidentTransport} from './transport.server.ts'
import {incidentNotices} from './notices.server.ts'
import {handoffFacts} from './handoff.server.ts'
import type {Outcome} from '../../base/modules/integrations/core/types.ts'
import type {Access} from '../access.server.ts'
import {nextFallbackDue} from '../notification-fallback.server.ts'
import {assignmentMembers} from './ownership.server.ts'
import {readSettings} from './settings.server.ts'
import {incidentSnapshots} from '../failure-snapshots.server.ts'
import {nextContactFollowupDetail} from '../contact-scheduler.server.ts'
import type {Bindings} from '../control.server.ts'
import {findIncident,defaultOwner} from './common.server.ts'
import {projectedCommentOrigin} from './comment-origin.server.ts'
import {dependencyContext} from './dependencies.server.ts'
import {agentRefPattern} from '../agent-actor.ts'
export async function incidentDetail(env:Bindings,id:string,access?:Pick<Access,'role'|'scopes'>,{agentProjection=false}={}){
 const incident=await findIncident(env,id)
 const [work,comments,histories,entries,operators,jobs,attempts,resolutions,fallbackOwner]=await Promise.all([
  env.DB.prepare('SELECT * FROM incident_work WHERE incident_id=?').bind(id).first<any>(),
  env.DB.prepare('SELECT * FROM incident_comments WHERE incident_id=? ORDER BY created_at,id').bind(id).all<any>(),
  env.DB.prepare('SELECT * FROM incident_comment_history WHERE incident_id=? ORDER BY version,id').bind(id).all<any>(),
  env.DB.prepare('SELECT * FROM incident_timeline WHERE incident_id=? ORDER BY occurred_at,id').bind(id).all<any>(),
  env.DB.prepare('SELECT id,display_name FROM oa_operators').all<{id:string;display_name:string}>(),
  env.DB.prepare(`SELECT j.id,j.kind,j.destination_id,j.destination_name,j.created_at,j.finished_at,j.state,j.code,j.attempts,j.event,
   j.event_id,j.credential_id,json_extract(j.webhook_template,'$.mode') AS mode,o.kind AS event_kind,
   ${agentProjection?`CASE WHEN o.kind IN ('trigger','recovery') THEN ${attemptHistorySql} END AS attempt_history,
    CASE WHEN j.kind='email' AND j.state='queued' THEN ${mailDue} ELSE d.next_at END`:'d.next_at'} AS next_at,
   d.state AS delivery_state,d.attempts AS delivery_attempts,
   CASE WHEN d.state='rejected' THEN (SELECT s.code FROM notification_delivery_attempts s WHERE s.delivery_id=d.id AND s.destination_id=j.destination_id
    AND s.key_reference=j.event_id AND s.number=d.attempts+1 AND s.finished_at IS NOT NULL AND s.outcome_category=d.state) END AS settlement_code
   FROM notification_jobs j LEFT JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id
   LEFT JOIN outbox o ON o.id=j.event_id AND o.status<>'imported-inactive' AND o.monitor_id=json_extract(j.event,'$.monitorId')
    AND o.kind=json_extract(j.event,'$.kind') AND o.id=json_extract(j.event,'$.id') AND json_extract(o.event,'$.incidentKey')=json_extract(j.event,'$.incidentKey')
   WHERE json_extract(j.event,'$.monitorId')=? AND json_extract(j.event,'$.incidentKey')=? ORDER BY j.created_at,j.id`).bind(incident.monitor_id,incident.trigger.incidentKey).all<any>(),
  env.DB.prepare(`SELECT a.*,json_extract(j.event,'$.fallbackContext.step') AS fallback_step FROM integration_attempts a JOIN notification_jobs j ON j.id=a.delivery_id WHERE a.namespace='uptime-notifications'
   AND json_extract(j.event,'$.monitorId')=? AND json_extract(j.event,'$.incidentKey')=? ORDER BY a.started_at,a.id`).bind(incident.monitor_id,incident.trigger.incidentKey).all<any>(),
  env.DB.prepare(`SELECT a.* FROM integration_resolutions a JOIN notification_jobs j ON j.id=a.delivery_id WHERE a.namespace='uptime-notifications'
   AND json_extract(j.event,'$.monitorId')=? AND json_extract(j.event,'$.incidentKey')=? ORDER BY a.at,a.id`).bind(incident.monitor_id,incident.trigger.incidentKey).all<any>(),
  defaultOwner(env)
 ])
 const now=Date.now()
 const dependencies=await dependencyContext(env,incident,now,access?.scopes??[])
 const mentions=(await env.DB.prepare('SELECT * FROM incident_mentions WHERE incident_id=? ORDER BY created_at,id').bind(id).all<any>()).results
 const historical=incident.historyThrough!==undefined
 const contact=incident.end||historical?null:await nextContactFollowupDetail(env,id),escalation=incident.end||historical?null:await nextFallbackDue(env,id)
 const followup=escalation&&(!contact||escalation.due<contact.due!)?escalation:contact
 const nextDue=followup?.due??null
 const everything=access?.role==='owner'&&!access.scopes.length&&!env.readCredential
 const notices=incident.status==='imported-inactive'?null:(await incidentNotices(env,[id],everything||!agentProjection&&!env.readCredential,{agentProjection})).get(id)!
 const people=new Map(operators.results.map(row=>[row.id,row.display_name]))
 const person=(id:string|null)=>({id:id&&people.has(id)?id:null,displayName:id&&people.has(id)?people.get(id)!:'Former member'})
 const feature=(displayName:string)=>({id:null,displayName,kind:'feature'})
 const timeline:any[]=[{id:`machine:${id}`,at:incident.trigger.observedAt,actor:feature('Scheduler'),kind:'confirmation',data:{cause:incident.trigger.explanation,eventId:id}}]
 if(incident.recovery)timeline.push({id:`machine:${incident.recovery.id}`,at:incident.recovery.observedAt,actor:feature('Scheduler'),kind:'recovery',data:{cause:incident.recovery.explanation,eventId:incident.recovery.id}})
 if(incident.closure)timeline.push({id:`machine:${id}:closed`,at:incident.closure.at,actor:feature('Uptime'),kind:'closed',data:{cause:incident.closure.explanation}})
 for(const entry of entries.results){const data=JSON.parse(entry.data);if((access?.scopes.length||env.readCredential)&&entry.kind==='dependency_acknowledged'&&![...dependencies.linked,...dependencies.coincident].some(notice=>notice.noticeId===data.noticeId))continue;if(entry.kind==='owner_assigned')data.owner=data.ownerId?person(data.ownerId):null;timeline.push({id:entry.id,at:entry.occurred_at,actor:data.preparedBy?{...person(entry.actor_id),displayName:data.preparedBy.label,kind:'agent',agent:data.preparedBy.agent,sponsor:data.preparedBy.for,approvers:data.approvers??[]}:data.feature?feature(agentRefPattern.test(data.feature)?'Agent '+data.feature.slice(6):data.feature):{...person(entry.actor_id),kind:'member'},kind:entry.kind,data})}
 const latest=new Map<string,{number:number;outcome:Outcome|null}>()
 for(const attempt of attempts.results){
  const {delivery_id:deliveryId,number}=attempt
  const outcome=attempt.outcome?JSON.parse(attempt.outcome):null
  if(number>(latest.get(deliveryId)?.number??0))latest.set(deliveryId,{number,outcome})
  timeline.push({id:`attempt:${attempt.id}`,at:attempt.started_at,actor:feature('Router'),kind:attempt.fallback_step?'escalation_attempt':'notification_attempt',data:{deliveryId,number}})
  if(attempt.finished_at!==null)timeline.push({id:`outcome:${attempt.id}`,at:attempt.finished_at,actor:feature('Router'),kind:attempt.fallback_step?'escalation_outcome':'notification_outcome',data:{deliveryId,number,outcome}})
 }
 for(const job of jobs.results){timeline.push({id:`notification:${job.id}`,at:job.created_at,actor:feature('Router'),kind:JSON.parse(job.event).fallbackContext?'escalation_queued':'notification_queued',data:{deliveryId:job.id,channel:job.kind,destinationName:job.destination_name}})
  // Email and suppressed notifications can finish without an integration attempt.
  if(job.finished_at&&!latest.has(job.id))timeline.push({id:`notification-outcome:${job.id}`,at:job.finished_at,actor:feature('Router'),kind:JSON.parse(job.event).fallbackContext?'escalation_outcome':'notification_outcome',data:{deliveryId:job.id,outcome:job.state,code:job.code,attempts:job.attempts}})
 }
 const decisions=new Map<string,Outcome>()
 for(const resolution of resolutions.results){
  const outcome=JSON.parse(resolution.outcome)
  decisions.set(resolution.delivery_id,outcome)
  timeline.push({id:`delivery-resolution:${resolution.id}`,at:resolution.at,actor:feature('Router'),kind:'delivery_resolution',data:{deliveryId:resolution.delivery_id,outcome}})
 }
 const handoffs=agentProjection?new Map():await handoffFacts(env,jobs.results.map(job=>job.id)),acknowledged=new Set<string>()
 for(const job of jobs.results){
  const facts=handoffs.get(job.id);if(!facts)continue;
  const fact=facts.acknowledged,identity=JSON.stringify([job.destination_id,fact.attemptId])
  if(fact.state==='acknowledged'&&!acknowledged.has(identity)){acknowledged.add(identity);timeline.push({id:'handoff:'+fact.attemptId,at:fact.at,actor:feature('Oncall intake'),kind:'sibling_handoff',data:{deliveryId:fact.deliveryId,product:facts.product,acknowledged:fact,received:facts.received,responded:facts.responded}})}
 }
 timeline.sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id))
 return {id,key:incident.trigger.incidentKey,monitorId:incident.monitor_id,...incidentTiming(incident.trigger,incident,now),
  machineState:historical?'historical':incident.recovery?'recovered':incident.closure?'closed':'open',trigger:incident.trigger,recovery:incident.recovery,imported:incident.status==='imported-inactive',
  ...(agentProjection?{transport:await incidentTransport(incident,jobs.results,attempts.results,everything)}:{}),notices,
  version:work?.version??0,owner:work?work.owner_id?person(work.owner_id):null:fallbackOwner,
  status:historical?'historical':incident.end?'resolved':work?.status??'open',...(historical?{sourceState:work?.status??'open'}:{}),stopReason:incident.recovery?'recovery':incident.closure?.reason??work?.stop_reason??null,
  acknowledgedAt:work?.acknowledged_at??null,resolvedAt:incident.end?.observedAt??work?.resolved_at??null,nextDue,nextDueKind:followup?.kind??null,
  nextDueReason:followup?followup.kind==='reminder'?'Next scheduled reminder':followup.kind==='escalation'?'Next fallback escalation':'Next scheduled contact notification':'No automatic follow-up scheduled',
  rootCause:{version:work?.root_version??0,categoryId:work?.root_category_id??null,categoryLabel:work?.root_category_label??null,text:work?.root_text??'',updatedAt:work?.root_updated_at??null,editor:work?.root_updated_at?person(work.root_editor_id):null},
  comments:comments.results.map(row=>({id:row.id,text:row.text,version:row.version,author:person(row.author_id),createdAt:row.created_at,updatedAt:row.updated_at,deletedAt:row.deleted_at,
   ...(agentProjection&&row.agent_origin?{attribution:projectedCommentOrigin(row.agent_origin)}:{}),
   mentions:mentions.filter(mention=>mention.comment_id===row.id).map(mention=>({id:mention.id,version:mention.comment_version,recipient:person(mention.recipient_id),createdAt:mention.created_at,submittedAt:mention.submitted_at,finishedAt:mention.finished_at,outcome:mention.outcome==='submitting'?'uncertain':mention.outcome})),
   history:histories.results.filter(history=>history.comment_id===row.id).map(history=>({version:history.version,text:history.text,editor:person(history.editor_id),editedAt:history.edited_at}))})),
  rootCauseCategories:(await readSettings(env)).categories,
  failureSnapshots:access&&access.role!=='owner'?[]:await incidentSnapshots(env,id),timeline,deliveries:jobs.results.map(job=>{
   const state=job.state==='queued'?job.delivery_state??job.state:job.state
   let code=job.code
   // A terminal job (including suppression) owns its reason. A retry can expire without another attempt.
   if(job.state==='queued'&&job.delivery_state){
    const outcome=latest.get(job.id)?.outcome,decision=decisions.get(job.id)
    if(decision&&decision.kind===state)code=decision.code
    else if(job.settlement_code)code=job.settlement_code
    else if(state==='sending')code='delivery_sending'
    else if(outcome&&(outcome.kind===state||outcome.kind==='retryable'&&['queued','rejected'].includes(state)))code=outcome.code
   }
   return {id:job.id,...(handoffs.has(job.id)?{handoff:handoffs.get(job.id)}:{}),channel:job.kind,destinationName:job.destination_name,state,code,attempts:job.delivery_attempts??job.attempts}
  }),
  assignmentMembers:access?.role==='read-only'||env.readCredential?[]:await assignmentMembers(env,incident.monitor_id),
  dependencies,capabilities:{assignment:!env.readCredential&&(!access||access.role!=='read-only'),categoryAdministration:!env.readCredential&&(!access||access.role==='owner'),comments:!access||access.role!=='read-only',mentions:true,publication:false,responderRoles:true,scheduledFollowup:!historical&&(!access||access.role==='owner'),dependencyCorrelation:true,failureSnapshots:!access||access.role==='owner'}}
}

export {incidentDetail as readIncidentDetail}
