import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {dispatchNotifications} from '../runners/src/notification-dispatch.mjs';
import {D1SqlDatabase,IntegrationsRepository} from '../src/base/modules/integrations/core/index.ts';
import {accessToken} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {prepareIncident} from './agent-conformance/incident.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';
import {drillTarget} from './disposable-check-target.mjs';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';

const origin='https://status.example.com';
await withDrillInstallation(async({c,cookie,bindings,directory,restart,db})=>{
 const client={request:fetch,origin:c.origin,cookie},http=nativeHttp(client);
 const operator=id=>http.json('/api/incidents/'+encodeURIComponent(id));
 function checkDelivery(detail,job,state,code,count,status){
  const entries=detail.timeline.filter(row=>row.data.deliveryId===job.id);
  const tries=entries.filter(row=>row.kind==='notification_attempt');
  const outcomes=entries.filter(row=>row.kind==='notification_outcome');
  const resolution=entries.find(row=>row.kind==='delivery_resolution');
  const last=outcomes.at(-1).data;
  assert.deepEqual([job.state,job.code,job.attempts],[state,code,count]);
  assert.equal(tries.length,job.attempts);
  assert.equal(tries.at(-1)?.data.number,last.number);
  assert.equal(last.outcome?.status,status);
  assert.equal(resolution?.data.outcome.code??last.outcome?.code??last.code,job.code);
 }
 await freshFactor(client);
 const key=randomBytes(32).toString('base64url'),path='/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/'+key;
 const joined=await c.tool('uptime.destinations.connect_lamp',{url:origin+path});
 assert.equal(joined.result.isError,false);
 const control=await http.json('/api/notifications/destinations',{kind:'webhook',name:'https://other.example.com/desk',url:'https://other.example.com'+path});
 const {incident}=await prepareIncident(http);
 const read=async()=>{
  const answer=await c.tool('uptime.incidents.read',{id:incident.id});
  assert.equal(answer.result.isError,false);
  return answer.result.structuredContent.transport.jobs;
 };
 const rpc=(url,body)=>http.json(url,body,{headers:{'x-runner-key':bindings.UPTIME_RUNNER_KEY}});
 const receipt={status:202,incidentId:'01JF8Z6W3Q4R5S6T7V8X9Y0ZAC',receiptId:'01JF8Z6W3Q4R5S6T7V8X9Y0ZAD',replayed:false};
 const attempts=[];
 const send=()=>dispatchNotifications(rpc,{async send(wire,start){
  await start();
  if(wire.url===origin+path){
   attempts.push(wire.headers['webhook-id']);
   if(attempts.length===1)return {status:429,headers:{'retry-after':'2'},body:''};
  }
  return {status:202,headers:{},body:JSON.stringify(receipt)};
 }});
 const [queued]=(await c.tool('uptime.incidents.list',{})).result.structuredContent.items;
 assert.ok(queued.notices.waiting.some(n=>n.destination==='[redacted]'));
 await send();
 const pending=(await read()).find(job=>job.state==='queued');
 const retry=await operator(incident.id);
 checkDelivery(retry,retry.deliveries.find(d=>d.destinationName==='Lamp'),'queued','webhook_rate_limited',1,429);
 assert.equal(pending.lastAttempt.status,429);
 assert.equal(pending.attemptHistory.length,1,'a scheduled retry has not happened yet');
 assert.ok(pending.nextAttemptAt>=pending.lastAttempt.finishedAt+2000);
 await delay(Math.max(0,pending.nextAttemptAt-Date.now()+20));
 await send();await send();
 const jobs=await read(),matched=jobs.filter(job=>job.lamp);
 assert.equal(jobs.length,2);
 assert.equal(matched.length,1,'a different origin returning the same JSON has no Lamp authority');
 assert.equal(matched[0].jobRef,pending.jobRef);
 assert.equal(matched[0].lamp.incidentId,receipt.incidentId);
 assert.equal(matched[0].lastAttempt.number,2);
 assert.deepEqual(matched[0].attemptHistory.map(a=>[a.number,a.outcome,a.status,a.code]),
  [[1,'retryable',429,'webhook_rate_limited'],[2,'accepted',202,'lamp_intake_accepted']]);
 assert.equal(matched[0].attemptHistoryTruncated,false);
 assert.ok(jobs.some(job=>job.destinationName==='[redacted]'));
 assert.equal(matched[0].attemptHistory[0].finishedAt,pending.lastAttempt.finishedAt);
 assert.equal(matched[0].nextAttemptAt,null);
 const retried=await operator(incident.id);
 checkDelivery(retried,retried.deliveries.find(d=>d.destinationName==='Lamp'),'accepted','lamp_intake_accepted',2,202);
 checkDelivery(retried,retried.deliveries.find(d=>d.destinationName!=='Lamp'),'accepted','webhook_accepted',1,202);
 const [open]=(await c.tool('uptime.incidents.list',{})).result.structuredContent.items;
 assert.equal(open.id,incident.id);
 assert.deepEqual(open.lamp.map(notice=>notice.incidentId),[receipt.incidentId],'the open incident names its Lamp notice, and only the configured one');
 assert.ok(!JSON.stringify(jobs).includes(key)&&!JSON.stringify(jobs).includes(receipt.receiptId));
 assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1]);
 // Lamp has no component for this monitor: the alert it refused is told apart from one it never got.
 await http.json('/api/notifications/destinations',{name:'Overnight duty',kind:'slack',url:'https://hooks.slack.com/services/fictional/night/desk'});
 const {incident:unmapped}=await prepareIncident(http);
 const calls=[];
 const dispatch=()=>dispatchNotifications(rpc,{async send(wire,start){
  await start();
  if(new URL(wire.url).hostname==='hooks.slack.com')throw Error('Reply lost');
  const lamp=wire.url===origin+path;
  calls.push([lamp?'Lamp':'Control',JSON.parse(wire.body).kind]);
  return {status:lamp?400:202,headers:{},body:lamp?'{"reason":"unmapped"}':'private receiver response'};
 }});
 await dispatch();
 const uncertain=await operator(unmapped.id),slack=uncertain.deliveries.find(d=>d.channel==='slack');
 checkDelivery(uncertain,slack,'uncertain','response_unknown',1);
 // A manual decision changes the delivery, never the original attempt or its receipt evidence.
 const repository=new IntegrationsRepository(new D1SqlDatabase(db),'uptime-notifications');
 await repository.resolve(slack.id,{kind:'accepted',code:'owner_confirmed'},Date.now());
 const resolved=await operator(unmapped.id);
 checkDelivery(resolved,resolved.deliveries.find(d=>d.id===slack.id),'accepted','owner_confirmed',1);
 const manual=(await c.tool('uptime.incidents.read',{id:unmapped.id})).result.structuredContent.transport.jobs.find(j=>j.channel==='slack');
 assert.deepEqual([manual.state,manual.acceptance,manual.code,manual.attemptHistory[0].code],['accepted',null,null,'response_unknown']);
 const {items}=(await c.tool('uptime.incidents.list',{})).result.structuredContent,refused=items.find(item=>item.id===unmapped.id);
 assert.deepEqual([refused.lamp,refused.lampRefused.status],[[],400]);
 assert.equal(items.find(item=>item.id===incident.id).lampRefused,undefined);
 console.log('PASS incident MCP read links only the configured Lamp intake after a delayed retry');

 // Revisit a scheduled failure after recovery, a route change and a restart. Only the fixture owner edits the route.
 const target=await drillTarget(http,directory);
 try{
  const {id}=await http.json('/api/monitors',{...target.definition,name:'Private desk',enabled:true});
  const address='night@example.test',night=await http.json('/api/notifications/destinations',{name:'Night desk',kind:'email',address});
  const token=await accessToken(c,{scope:'uptime:read'});
  const review=async(name,args,as=token)=>{
   const answer=await c.tool('uptime.'+name,args,{token:as});
   assert.equal(answer.result?.isError,false,name);
   return answer.result.structuredContent;
  };
  const select=async destinationIds=>{
   const url='/api/monitors/'+id+'/alert-route',current=await http.json(url);
   const route={scope:'monitor',mode:'selected',destinationIds,expectedRevision:current.policies.find(p=>p.scope==='monitor').revision};
   const {digest}=await http.json(url+'/preview',route);
   await http.json(url+'/apply',{...route,digest});
  };
  await select([joined.result.structuredContent.id]);
  await target.check(id,503);await send();
  const [opening]=await http.json('/api/monitors/'+id+'/incidents');
  await target.check(id,200);await send();
  const accepted=await operator(opening.id);
  assert.equal(accepted.machineState,'recovered');
  assert.equal(accepted.capabilities.publication,false);
  assert.equal(accepted.deliveries.length,2);
  for(const job of accepted.deliveries)checkDelivery(accepted,job,'accepted','lamp_intake_accepted',1,202);
  await select([night.id,joined.result.structuredContent.id]);
  calls.length=0;
  const messages=allDeliveredMessages().length;
  await target.check(id,503);await dispatch();
  const [down]=(await review('incidents.list',{monitorId:id})).items;
  assert.match(down.reason,/HTTP 503/);
  assert.equal(down.lampRefused.status,400);
  await target.check(id,200);await dispatch();
  const before=await review('incidents.read',{id:down.id});
  await http.json('/api/notifications/destinations/'+night.id,{name:address,enabled:true},{method:'PATCH'});
  await select([]);
  const empty=await review('routes.read',{id});
  assert.deepEqual([empty.effective.destinationIds,empty.readyCount,empty.unheard.always],[[],0,true]);
  await target.check(id,503);
  const [silent]=(await review('incidents.list',{monitorId:id})).items;
  await http.json('/api/notifications/destinations/'+control.id,{name:'Control',enabled:true},{method:'PATCH'});
  await select([control.id]);
  await restart();

  const past=(await review('incidents.list',{monitorId:id,from:0})).items.find(item=>item.id===down.id);
  assert.deepEqual([past.reason,past.lampRefused.status],[down.reason,400]);
  const detail=await review('incidents.read',{id:past.triggerId}),route=await review('routes.read',{id:detail.monitorId});
  assert.deepEqual([detail.machineState,detail.stopReason,detail.endedAt],['recovered','recovery',past.endedAt]);
  assert.deepEqual([detail.notices.reached,detail.transport.jobs.length,detail.transport.truncated],['yes',4,false]);
  assert.deepEqual(detail.transport,before.transport);
  const leg=(name,kind)=>detail.transport.jobs.find(j=>j.destinationName===name&&j.kind===kind);
  const trigger=leg('Night desk','trigger'),recovery=leg('Night desk','recovery');
  assert.equal(trigger.destinationRef,recovery.destinationRef);
  assert.notEqual(trigger.jobRef,recovery.jobRef);
  assert.deepEqual([trigger.eventId,recovery.eventId],[down.id,past.recoveryId]);
  for(const job of [trigger,recovery]){
   assert.equal(job.acceptance.source,'notification_job');
   assert.equal(job.attemptHistory[0].finishedAt,job.acceptance.at);
   assert.deepEqual([job.code,job.lastAttempt.number,job.lastAttempt.status],['mail_accepted',1,null]);
  }
  const history=await operator(down.id);
  const [failed,suppressed]=history.deliveries.filter(job=>job.destinationName==='Lamp');
  checkDelivery(history,failed,'rejected','webhook_rejected',1,400);
  checkDelivery(history,suppressed,'rejected','trigger_not_accepted',0);
  const email=history.deliveries.filter(job=>job.channel==='email');
  assert.equal(email.length,2);
  for(const job of email)assert.deepEqual([job.state,job.code,job.attempts],['accepted','mail_accepted',1]);
  const refused=leg('Lamp','trigger'),withheld=leg('Lamp','recovery');
  assert.deepEqual([refused.state,refused.code,refused.lastAttempt.status,refused.acceptance],['rejected','webhook_rejected',400,null]);
  assert.equal(refused.destinationRef,withheld.destinationRef);
  assert.deepEqual([withheld.code,withheld.attemptHistory,withheld.acceptance],['trigger_not_accepted',[],null]);
  assert.deepEqual(route.recipients.filter(r=>r.eligible).map(r=>r.name),['Control']);
  assert.equal(route.recipients.find(r=>r.id===night.id).name,'[redacted]');
  const quiet=await review('incidents.read',{id:silent.id});
  assert.deepEqual([quiet.notices.reached,quiet.transport.jobs],['none',[]]);
  const restricted=await http.json('/api/credentials',{name:'Desk history',scopes:['monitoring:read'],expiresAt:Date.now()+3600000,resources:{mode:'selection',monitorIds:[id],tags:[]}});
  const scoped=await review('incidents.read',{id:down.id},restricted.token);
  assert.deepEqual(scoped.transport.jobs.map(j=>j.jobRef),detail.transport.jobs.map(j=>j.jobRef));
  assert.ok(scoped.transport.jobs.every(j=>!Object.hasOwn(j,'destinationName')));
  assert.equal(errorCode(await c.tool('uptime.routes.read',{id},{token:restricted.token})),'insufficient_scope');
  const exposed=JSON.stringify([detail,scoped,route]);
  for(const value of [address,key,control.signingSecret,'unmapped','private receiver response','webhookTemplate'])assert.ok(!exposed.includes(value));
  assert.equal(allDeliveredMessages().length,messages+2,'only the trigger and recovery went to the mail fixture');
  assert.deepEqual(calls,[['Lamp','trigger']]);
  console.log('PASS read-only MCP separates retained trigger and recovery outcomes, no contacts and the current route');
 }finally{await target.close()}
},{bindings:{LAMP_INTAKE_ORIGIN:origin}});
