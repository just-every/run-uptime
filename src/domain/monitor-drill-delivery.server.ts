import {drillDeliveryFence} from '../agent-door/drill-authority.server.ts'
import {hmac} from '../base/modules/integrations/core/crypto.ts'
import {retryAfter} from '../base/modules/integrations/core/webhook.ts'
import type {Bindings} from './control.server.ts'
import {readDrillCredential,type DrillBinding} from './monitor-drill-custody.server.ts'
import {readCredential,type CredentialRow} from './notification-credentials.server.ts'
import type {NotificationEvent} from './notification-content.ts'
// @ts-ignore Shared with the Node deploy check.
import {oncallHandoffUrl} from './oncall-handoff-url.mjs'
import {classifyStorage} from './storage-error.ts'
import type {Allowance,SubrequestBudget} from './worker-budget.ts'
import {dnsCache,type PublicDNS} from './worker-dns.server.ts'
import {boundedBody} from './worker-http.server.ts'
// @ts-ignore Pure native signal renderer shared with the Node runner.
import {oncallEvent} from './webhook-template.mjs'

type Job={id:string;monitor_id:string;kind:'trigger'|'recovery';event:string;attempts:number}
type Failure={code:string;retry?:boolean;delay?:number}
type Outcome={alert:string}|Failure
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const maxAttempts=6
const claimable="((state='queued' AND next_at<=?1) OR (state='sending' AND claim_until<=?1))"
const openingSettled=`(kind='trigger' OR EXISTS(SELECT 1 FROM uptime_monitor_drill_jobs opening
 WHERE opening.monitor_id=uptime_monitor_drill_jobs.monitor_id AND opening.kind='trigger' AND opening.state IN ('accepted','failed')))`

async function send(env:Bindings,job:Job,claim:string,allowance:Allowance,dns:PublicDNS):Promise<Outcome>{
 const b=await env.DB.prepare('SELECT * FROM uptime_monitor_drills WHERE monitor_id=?').bind(job.monitor_id).first<DrillBinding>()
 const parent=oncallHandoffUrl(env.ONCALL_HANDOFF_URL)
 if(!b||!parent||b.origin!==parent.origin||typeof b.route_id!=='string'||!uuid.test(b.route_id)||env.RER_DEMO==='1')return {code:'binding_unavailable'}
 if(job.kind==='recovery'&&!b.alert_id)return {code:'opening_unconfirmed'}
 const c=await env.DB.prepare(`SELECT c.* FROM notification_credentials c JOIN notification_destinations d
  ON d.id=c.destination_id AND d.credential_id=c.id
  WHERE c.id=? AND d.enabled=1 AND d.kind='webhook' AND d.deleted_at IS NULL`)
  .bind(b.parent_credential_id).first<CredentialRow>()
 if(!c)return {code:'binding_unavailable'}
 const source='intake:drill:'+b.route_id
 let bearer:string,body:string,signingKey:string
 try{
  const parentCredential=await readCredential(env,c,{repairUnavailable:false})
  const webhook=parentCredential.webhook,template=webhook?.config.template
  if(parentCredential.endpoint!==parent.href||webhook?.config.mode!=='oncall'||!webhook.signing||
   template.source!==parent.pathname.slice('/api/ingress/'.length)||template.service!==b.service||template.environment!==b.environment)return {code:'binding_unavailable'}
  // A signed native routed key on Oncall uses the literal parent key as its HMAC key.
  // Its bearer-mode sibling ignores these signature headers. Only the child authorizes this endpoint.
  signingKey=webhook.headers.authorization.slice('Bearer '.length)
  bearer=await readDrillCredential(env,b)
  const event:NotificationEvent=JSON.parse(job.event)
  if(event.monitorId!==b.monitor_id||event.kind!==job.kind)return {code:'event_invalid'}
  const signal=oncallEvent({template:{...template,source}},event)
  body=JSON.stringify({...signal,key:b.route_id,generation:b.route_id})
  if(signingKey===bearer||[signingKey,bearer].some(secret=>body.toLowerCase().includes(secret.toLowerCase())))return {code:'event_invalid'}
 }catch{return {code:'preparation_failed'}}

 const url=new URL('/api/ingress/'+source,parent.origin)
 const signal=AbortSignal.timeout(15000)
 try{
  await dns(url,signal,allowance)
  const timestamp=String(Math.floor(Date.now()/1000))
  const signature=await hmac(new TextEncoder().encode(signingKey),timestamp+'.'+body)
  const fence=drillDeliveryFence(env,b.monitor_id)
  const live=await env.DB.prepare(`SELECT 1 FROM uptime_monitor_drill_jobs j JOIN uptime_monitor_drills d ON d.monitor_id=j.monitor_id
   WHERE j.id=? AND j.state='sending' AND j.claim=? AND j.claim_until>? AND d.route_id=? AND d.parent_credential_id=?
   AND d.credential_sha256=? AND d.alert_id IS ? AND d.recovered_at IS NULL AND (${fence.sql})`)
   .bind(job.id,claim,Date.now(),b.route_id,b.parent_credential_id,b.credential_sha256,b.alert_id,...fence.params).first()
  if(!live)return {code:'authority_changed'}
  allowance.spend()
  const response=await fetch(url.href,{method:'POST',redirect:'manual',signal,cache:'no-store',headers:{
   'content-type':'application/json',authorization:'Bearer '+bearer,'x-oncall-timestamp':timestamp,'x-oncall-signature':signature,
  },body})
  if(response.status!==200){
   await response.body?.cancel()
   const status=response.status
   const delay=retryAfter({status,headers:Object.fromEntries(response.headers),body:''},Date.now())
   return {code:'receiver_refused',retry:status>=500||[408,409,429].includes(status),delay}
  }
  const {body:raw}=await boundedBody(response,4096)
  try{
   const receipt=JSON.parse(raw)
   if(typeof receipt?.id==='string'&&uuid.test(receipt.id)&&Object.keys(receipt).length===4&&
    ![receipt.id,receipt.id.replaceAll('-','')].includes(signingKey.toLowerCase())&&
    receipt.service===b.service&&receipt.suppressed===true&&
    (job.kind==='trigger'?receipt.state==='active'&&b.alert_id===null:receipt.state==='recovered'&&receipt.id===b.alert_id))return {alert:receipt.id}
  }catch{}
  return {code:'receipt_invalid',retry:true}
 }catch(error){
  if(classifyStorage(error))throw error
  return {code:'transport_uncertain',retry:true}
 }
}

async function finish(env:Bindings,job:Job,claim:string,outcome:Outcome){
 const now=Date.now()
 if('alert' in outcome){
  // Both rows advance under the same lease. A late response to a superseded claim writes neither.
  const guard="EXISTS(SELECT 1 FROM uptime_monitor_drill_jobs WHERE id=? AND claim=? AND state='sending')"
  const update=job.kind==='trigger'
   ?env.DB.prepare(`UPDATE uptime_monitor_drills SET alert_id=?,opened_at=? WHERE monitor_id=? AND alert_id IS NULL AND ${guard}`).bind(outcome.alert,now,job.monitor_id,job.id,claim)
   :env.DB.prepare(`UPDATE uptime_monitor_drills SET recovered_at=? WHERE monitor_id=? AND alert_id=? AND recovered_at IS NULL AND ${guard}`).bind(now,job.monitor_id,outcome.alert,job.id,claim)
  await env.DB.batch([update,env.DB.prepare(`UPDATE uptime_monitor_drill_jobs SET state='accepted',code='suppressed_receipt',claim=NULL,claim_until=NULL
   WHERE id=? AND claim=? AND state='sending' AND changes()=1`).bind(job.id,claim)])
  return
 }
 const delay=Math.max(1000*2**(job.attempts-1),outcome.delay??0)
 const retry=outcome.retry&&job.attempts<maxAttempts&&delay<=86400000
 await env.DB.prepare(`UPDATE uptime_monitor_drill_jobs SET state=?,code=?,next_at=?,claim=NULL,claim_until=NULL
  WHERE id=? AND state='sending' AND claim=?`).bind(retry?'queued':'failed',outcome.code,retry?now+delay:0,job.id,claim).run()
}

export async function scheduledMonitorDrills(env:Bindings,budget:SubrequestBudget){
 const jobs=await env.DB.prepare(`SELECT id FROM uptime_monitor_drill_jobs WHERE ${claimable} AND ${openingSettled} ORDER BY rowid LIMIT 12`)
  .bind(Date.now()).all<{id:string}>()
 const dns=dnsCache()
 for(const {id} of jobs.results){
  const allowance=budget.reserve(3)
  if(!allowance)break
  try{
   const now=Date.now(),claim=crypto.randomUUID()
   const job=await env.DB.prepare(`UPDATE uptime_monitor_drill_jobs SET state='sending',claim=?2,claim_until=?3,attempts=attempts+1
    WHERE id=?4 AND ${claimable} AND ${openingSettled} RETURNING id,monitor_id,kind,event,attempts`)
    .bind(now,claim,now+60000,id).first<Job>()
   if(!job)continue
   const outcome=job.attempts>maxAttempts?{code:'transport_uncertain'}:await send(env,job,claim,allowance,dns)
   await finish(env,job,claim,outcome)
  }finally{allowance.release()}
 }
}
