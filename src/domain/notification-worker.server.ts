import {demoEffect} from '@runeditrun/rer/modules/demo'
import {DeliveryService} from '../base/modules/integrations/core/delivery.ts'
import {validateDestination} from '../base/modules/integrations/core/destination.ts'
import type {TrustedTransport} from '../base/modules/integrations/core/types.ts'
import {NotificationRepository,pollNotificationJobs} from './notification-rpc.server.ts'
import {startClaim} from './notification-grant.server.ts'
import {claimNotification} from './notification-claims.server.ts'
import {notificationProtocols} from './notification-protocols.ts'
import {retireObsoleteCredentials} from './notification-credentials.server.ts'
import {retireDrillTokens,withDrillBody} from './alert-drills.server.ts'
import {IndependentSteps} from './independent-steps.ts'
import {hostedInstallation} from './hosted-runner.ts'
import {boundedBody} from './worker-http.server.ts'
import {dnsCache,ProbeError,type PublicDNS} from './worker-dns.server.ts'
import type {Allowance,SubrequestBudget} from './worker-budget.ts'
import type {Bindings} from './control.server.ts'
import {checkedNotificationEndpoint,notificationResponseExcerpt} from './notification-webhook.ts'
import {lookupUnavailable} from './notification-retry.ts'
// Each service instance owns one reservation. A failed grant RPC must
// never become Base's retryable response_unknown transport outcome.
class WorkerNotificationRepository extends NotificationRepository {
 private reservation=crypto.randomUUID()
 private token:string|null=null
 private phase:'preflight'|'authorizing'|'transport'='preflight'
 unavailable=false
 constructor(env:Bindings,private incident:boolean){super(env)}
 async claim(id:string,now:number,leaseMs:number){
  return this.token=await claimNotification(this.env,id,now,leaseMs,this.reservation,null,this.incident)
 }
 // As for a private runner: a drill carries its confirmation link only while this claim is being sent.
 async get(id:string){return withDrillBody(this.env,await super.get(id))}
 async start(id:string){
  this.phase='authorizing'
  const grant=await startClaim(this.env,id,this.token,this.reservation,null,this.incident)
  if(this.incident?(!grant||typeof grant!=='object'||grant.claim!==this.token||!Number.isSafeInteger(grant.until)||Date.now()>=grant.until):grant!==true)throw Error('Notification claim cannot start')
  this.phase='transport'
 }
 async finish(id:string,claim:string,outcome:any,now:number,nextAt:number|null){
  if(this.incident&&this.phase==='authorizing')return false
  const unsent=this.unavailable?lookupUnavailable:{kind:'rejected',code:'preflight_failed'}
  return super.finish(id,claim,this.incident&&this.phase==='preflight'?unsent:outcome,now,nextAt)
 }
}
// Validates every DoH answer as public and never follows a redirect; Workers fetch then resolves on its own, so
// Cloudflare egress, not a pinned socket, is the boundary (the Node runner keeps NodePinnedTransport).
function workerTransport(dns:PublicDNS,allowance:Allowance,start:()=>Promise<void>,received:(body:string,headers:Record<string,string>,requestBody:string)=>void,unavailable:()=>void):TrustedTransport{
 return {async send(wire){
  const url=validateDestination(wire.url),signal=AbortSignal.timeout(15000);
  const method=(wire as any).method??'POST';if(!['GET','POST','PUT','PATCH'].includes(method)||method==='GET'&&wire.body!=='')throw Error('Invalid webhook method or body');
  for(const name of Object.keys(wire.headers))if(/^(host|connection|transfer-encoding|content-length|proxy-authorization)$/i.test(name))throw Error('Forbidden transport header');
  return demoEffect(async()=>{
   // Resolve first: quiet authority must be fresh at the request boundary. Only a
   // private answer is the destination's fault; any other lookup failure is unsent.
   try{await dns(url,signal,allowance);allowance.spend();signal.throwIfAborted()}
   catch(error){if(!(error instanceof ProbeError&&error.category==='network'))unavailable();throw error}
   await start();
   const response=await fetch(url.href,{method,headers:wire.headers,...(method==='GET'?{}:{body:wire.body}),redirect:'manual',signal,cache:'no-store'});
   const body=(await boundedBody(response,65536)).body;received(body,wire.headers,wire.body);
   return {status:response.status,headers:Object.fromEntries(response.headers),body};
  },async()=>{await start();return {status:200,headers:{},body:url.hostname==='hooks.slack.com'?'ok':''}});
 }};
}
/** Hosted installs need no runner for alerts: each cron run sends queued email, webhook and Slack jobs it can afford. */
export async function scheduledNotifications(env:Bindings,budget:SubrequestBudget,{due=false}={}){
 // One destination or job that cannot be handled never holds back the others.
 const steps=new IndependentSteps(),jobs=await pollNotificationJobs(env,budget,{checkerOnly:!hostedInstallation(env),due,steps}),dns=dnsCache();
 for(const job of jobs){
  // A+AAAA and the POST. A job the run cannot afford stays queued for the next run or a private runner's poll.
  const allowance=budget.reserve(3);if(!allowance)break;
  await steps.run('alerts.send',async()=>{try{
   const repository=new WorkerNotificationRepository(env,['trigger','recovery','reminder'].includes(job.event.kind));
   const service=new DeliveryService({repository,hashDestination:async url=>{checkedNotificationEndpoint(job.credential,job.event,url);return job.destinationHash},protocols:notificationProtocols(job.credential,job.credentialId,job.event),transport:workerTransport(dns,allowance,()=>repository.start(job.id),(body,headers,requestBody)=>repository.responseExcerpt(job.id,notificationResponseExcerpt(body,job.credential,headers,requestBody)),()=>{repository.unavailable=true})});
   await service.dispatch(job.id);
  }finally{allowance.release()}});
 }
 if(jobs.length){await steps.run('alerts.retire_credentials',()=>retireObsoleteCredentials(env));await steps.run('alerts.retire_drill_links',()=>retireDrillTokens(env))}
 steps.report();
}
