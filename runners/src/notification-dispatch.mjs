import {demoEffect} from './demo-policy.mjs';
import {IntegrationsRepository} from '../../src/base/modules/integrations/core/repository.ts';
import {DeliveryService} from '../../src/base/modules/integrations/core/delivery.ts';
import {LookupUnavailable,NotificationTransport} from './notification-transport.mjs';
import {notificationProtocols} from '../../src/domain/notification-protocols.ts';
import {lookupUnavailable} from '../../src/domain/notification-retry.ts';
import {checkedNotificationEndpoint,notificationResponseExcerpt} from '../../src/domain/notification-webhook.ts';
// Only named, bounded repository operations cross this authenticated channel.
// The authoritative database remains D1 across Node and Worker restarts.
class RunnerNotificationRepository extends IntegrationsRepository {
 constructor(api,now,incident){super({batch:async()=>{throw Error('SQL is unavailable over the runner channel')}},'uptime-notifications');this.incident=incident;this.phase='preflight';this.unavailable=false;this.api=api;this.now=now;this.unstarted=new Map();this.reservations=new Map();this.excerpts=new Map()}
 rpc(operation,fields={}){return this.api('/api/runner/notifications',{operation,...fields})}
 async get(id){
  const current=await this.rpc('get',{id}),claim=this.unstarted.get(id);
  if(claim&&current?.state==='sending'&&current.claim===claim&&current.claimUntil<=this.now()){
   this.unstarted.delete(id);if(!await this.rpc('releaseUnstarted',{id,claim,reservation:this.reservations.get(id)}))await this.recoverExpired();
   return this.rpc('get',{id});
  }
  return current;
 }
 async started(id){
  const claim=this.unstarted.get(id);
  this.phase='authorizing';
  const grant=await this.rpc(this.incident?'startIncident':'start',{id,claim,reservation:this.reservations.get(id)});
  if(!claim||(this.incident?(!grant||grant.claim!==claim||!Number.isSafeInteger(grant.until)||this.now()>=grant.until):grant!==true))throw Error('Notification claim cannot start');
  this.phase='transport';
  this.unstarted.delete(id);
 }
 log(id){return this.rpc('log',{id})}
 async claim(id){
  const reservation=crypto.randomUUID();this.reservations.set(id,reservation);
  const claim=await this.rpc(this.incident?'claimIncident':'claim',{id,runnerNow:this.now(),reservation});if(typeof claim!=='string'||!claim)return null;
  // This instance alone owns the fresh claim. It remains provably unsent until
  // the transport boundary below; duplicate readers have no matching token.
  this.unstarted.set(id,claim);
  const current=await this.get(id);
  if(current?.state!=='sending'||current.claim!==claim){this.unstarted.delete(id);return null}
  return claim;
 }
 finish(id,claim,outcome){
  // No outcome can be inferred from a lost or delayed grant reply.
  if(this.incident&&this.phase==='authorizing')return false;
  if(this.incident&&this.phase==='preflight')outcome=this.unavailable?lookupUnavailable:{kind:'rejected',code:'preflight_failed'};
  if(this.unstarted.get(id)===claim)this.unstarted.delete(id);const excerpt=this.excerpts.get(id);this.excerpts.delete(id);return this.rpc(this.incident?'finishIncident':'finish',{id,claim,outcome:{...outcome,...(excerpt===undefined?{}:{responseExcerpt:excerpt})}})}
 recoverExpired(){return this.rpc('recoverExpired')}
}
export async function dispatchNotifications(api,transport=new NotificationTransport(),{now=Date.now}={}){
 const {jobs,serverNow,incidentProtocol}=await api('/api/runner/notifications',{operation:'poll',incidentProtocol:1});
 if(Number.isFinite(serverNow)&&now()-serverNow>=60000)return 0;
 let processed=0;
 for(const job of jobs){
  const incident=['trigger','recovery','reminder'].includes(job.event.kind);
  if(incident&&(incidentProtocol!==1||!Number.isSafeInteger(serverNow)||Math.abs(now()-serverNow)>=60000))continue;
  processed++;
  const repository=new RunnerNotificationRepository(api,now,incident);
  const service=new DeliveryService({repository,hashDestination:async url=>{checkedNotificationEndpoint(job.credential,job.event,url);return job.destinationHash},protocols:notificationProtocols(job.credential,job.credentialId,job.event),transport:{async send(wire){const response=await demoEffect(()=>transport.send(wire,()=>repository.started(job.id)).catch(error=>{if(error instanceof LookupUnavailable)repository.unavailable=true;throw error}),async()=>{await repository.started(job.id);return {status:200,headers:{},body:new URL(wire.url).hostname==='hooks.slack.com'?'ok':''}});repository.excerpts.set(job.id,notificationResponseExcerpt(response.body,job.credential,wire.headers,wire.body));return response}},now});await service.dispatch(job.id)}
 return processed;
}
