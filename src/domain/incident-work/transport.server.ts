import {lampReceipt} from '../lamp-receipt.ts'
import {sha} from '../runner-crypto.ts'
// @ts-ignore Shared bounded native receipt parser.
import {oncallReceipt} from '../webhook-template.mjs'
import type {findIncident} from './common.server.ts'
import {destinationLabel} from './notices.server.ts'

export type Job={
 id:string;event_id:string;event_kind:string|null;kind:string;destination_id:string;credential_id:string
 destination_name:string;created_at:number;attempt_history:string
 state:string;next_at:number|null;delivery_state:string|null;code:string;finished_at:number|null;mode:string|null
}
export type Attempt={id:string;number:number;delivery_id:string;finished_at:number|null;outcome:string|null}
const limit=100
const timestamp=(at:number|null):at is number=>at!==null&&Number.isSafeInteger(at)&&at>=0
const httpStatus=(status:number|null)=>status!==null&&Number.isInteger(status)&&status>=100&&status<=599?status:null

// This ledger also covers email, which has no integration_attempts. A future reservation is not a try.
const historyLimit=10
export const attemptHistorySql=`(SELECT json_group_array(json_object('number',number,'startedAt',started_at,
 'finishedAt',finished_at,'outcome',outcome_category,'status',status,'code',code)) FROM (
  SELECT number,started_at,finished_at,outcome_category,status,code FROM notification_delivery_attempts
  WHERE delivery_id=j.id AND destination_id=j.destination_id AND key_reference=j.event_id
   AND (started_at IS NOT NULL OR finished_at IS NOT NULL) ORDER BY number DESC LIMIT ${historyLimit+1}
 ))`
type RecordedAttempt={number:number;startedAt:number|null;finishedAt:number|null;outcome:string|null;status:number|null;code:string|null}
// Do not return free-form runner or receiver diagnostics.
const codes=new Set(['trigger_not_accepted','recovery_opening_missing','contact_schedule_stopped','outage_over',
 'destination_disabled','destination_deleted','team_recipient_ineligible','credential_rotated','credential_unavailable',
 'preparation_failed','preflight_failed','lookup_unavailable','claim_expired','retry_window_exhausted','retry_attempts_exhausted',
 'response_unknown','transport_uncertain','mail_unavailable','mail_not_configured','mail_development','mail_accepted',
 'provider_rejected','provider_uncertain','provider_rate_limited',
 'slack_webhook_accepted','slack_rate_limited','slack_webhook_response_unknown','webhook_rejected',
 'webhook_accepted','webhook_rate_limited','webhook_response_uncertain','lamp_intake_accepted','oncall_receipt_accepted','oncall_receipt_missing'])
const publicCode=(code:string|null)=>code&&codes.has(code)?code:null

// Only job-local outcomes establish acceptance. In particular, a resolution
// can set the delivery state to accepted without an accepted attempt.
export function accepted(job:Pick<Job,'kind'|'state'|'code'|'mode'|'finished_at'>,attempts:Attempt[]){
 if(job.kind==='email')return job.state==='accepted'&&job.code==='mail_accepted'&&timestamp(job.finished_at)
  ?{at:job.finished_at,source:'notification_job' as const}:null
 const code=job.kind==='slack'?'slack_webhook_accepted':job.mode==='oncall'?'oncall_receipt_accepted':'webhook_accepted'
 for(const a of attempts){
  if(!timestamp(a.finished_at)||!a.outcome)continue
  const o=JSON.parse(a.outcome)
  const lamp=job.kind==='webhook'&&job.mode===null&&o?.code==='lamp_intake_accepted'&&o.status===202?lampReceipt(o.responseExcerpt):null
  if(o?.kind!=='accepted'||(o.code!==code&&!lamp)||!Number.isInteger(o.status)||o.status<200||o.status>=300)continue
  // The classifier checked request echoes at send time. Only the scrubbed
  // receipt pair survives, and it can be missing even on an accepted attempt.
  const parsed=code==='oncall_receipt_accepted'&&typeof o.responseExcerpt==='string'?oncallReceipt(o.responseExcerpt):null
  const receipt=parsed&&typeof parsed.id==='string'&&JSON.stringify(parsed)===o.responseExcerpt?parsed:null
  return {at:a.finished_at,source:'integration_attempt' as const,attempt:a.id,receipt,lamp}
 }
 return null
}

// Inputs are the same monitor + incident generation rows as the native read.
// Never copy a destination-wide handoff onto every leg of an incident.
export async function incidentTransport(incident:Awaited<ReturnType<typeof findIncident>>,jobs:Job[],attempts:Attempt[],named:boolean){
 const byJob=new Map<string,Attempt[]>()
 for(const a of attempts){
  const list=byJob.get(a.delivery_id)??[]
  list.push(a);byJob.set(a.delivery_id,list)
 }
 const first=new Map<string,{job:Job;at:number;attempt:string;receiptId:string;receiverAcceptedAt:string}>()
 const version=(j:Job)=>JSON.stringify([j.destination_id,j.credential_id])
 const legs=[]
 for(const job of jobs){
  if(incident.status==='imported-inactive'||job.state==='imported-inactive'||!['email','webhook','slack'].includes(job.kind))continue
  const kind=job.event_kind
  if(!job.credential_id||!job.destination_id||!job.event_id||job.event_id.length>512)continue
  const leg=kind==='trigger'&&job.event_id===incident.id||kind==='recovery'&&job.event_id===incident.recovery?.id
  if(!leg&&kind!=='reminder')continue
  const fact=accepted(job,byJob.get(job.id)??[])
  if(fact?.source==='integration_attempt'&&fact.receipt){
   const previous=first.get(version(job))
   if(!previous||fact.at<previous.at||fact.at===previous.at&&fact.attempt<previous.attempt)
    first.set(version(job),{job,at:fact.at,attempt:fact.attempt,receiptId:fact.receipt.id,receiverAcceptedAt:fact.receipt.acceptedAt})
  }
  if(leg)legs.push({job,fact})
 }
 const ref=(kind:string,id:string)=>sha(JSON.stringify([incident.monitor_id,incident.id,kind,id]))
 const origin=async(job:Job)=>({eventId:job.event_id,kind:job.event_kind,jobRef:await ref('job',job.id),destinationRef:await ref('destination',version(job))})
 const selected=legs.slice(0,limit)
 const items=await Promise.all(selected.map(async({job,fact})=>{
  const state=job.state==='queued'?job.delivery_state??job.state:job.state
  const last=byJob.get(job.id)?.at(-1)
  const outcome=last?.outcome?JSON.parse(last.outcome):null
  const history:RecordedAttempt[]=JSON.parse(job.attempt_history)
  const attemptHistory=history.slice(0,historyLimit).reverse().map(a=>({
   number:a.number,startedAt:a.startedAt,finishedAt:a.finishedAt,status:httpStatus(a.status),
   code:publicCode(a.code),
   outcome:a.outcome&&['accepted','rejected','uncertain','retryable'].includes(a.outcome)?a.outcome:null
  }))
  const latest=attemptHistory.at(-1),mail=job.kind==='email'?latest:null
  // A manual resolution may disagree with the last attempt. Keep that attempt's code on its own row.
  const deliveryCode=latest?.outcome===state||state==='queued'&&latest?.outcome==='retryable'?latest.code:null
  const code=job.state==='queued'&&job.delivery_state?deliveryCode:publicCode(job.code)
  const lamp=fact?.source==='integration_attempt'?fact.lamp:null
  return {...await origin(job),channel:job.kind,state:['queued','sending','accepted','rejected','uncertain'].includes(state)?state:'unknown',
   ...(named?{destinationName:destinationLabel(job.destination_name)}:{}),queuedAt:job.created_at,code,
   attemptHistory,attemptHistoryTruncated:history.length>historyLimit,
   lastAttempt:last?{number:last.number,finishedAt:last.finished_at,status:httpStatus(outcome?.status)}:
    mail?{number:mail.number,finishedAt:mail.finishedAt,status:mail.status}:null,
   nextAttemptAt:state==='queued'&&timestamp(job.next_at)?job.next_at:null,
   ...(lamp?{lamp:{receiptRef:await ref('lamp',lamp.receiptId),replayed:lamp.replayed,
    ...(named?{incidentId:lamp.incidentId}:{})}}:{}),
   acceptance:fact?{at:fact.at,source:fact.source,...(fact.source==='integration_attempt'?{attemptRef:await ref('attempt',fact.attempt)}:{})}:null}
 }))
 const versions=new Set(selected.map(({job})=>version(job)))
 const oncallAcknowledgments=await Promise.all([...versions].flatMap(key=>{
  const ack=first.get(key)
  return ack?[ack]:[]
 }).map(async ack=>({...await origin(ack.job),source:'oncall_native_intake',at:ack.at,attemptRef:await ref('attempt',ack.attempt),
  receiverAcceptedAt:ack.receiverAcceptedAt,receiptRef:await ref('receipt',ack.receiptId)})))
 return {jobs:items,oncallAcknowledgments,truncated:legs.length>limit}
}
