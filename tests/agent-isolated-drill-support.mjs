import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {accessToken} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {nativeHttp,freshFactor} from './agent-conformance/http.mjs';
import {drillTarget} from './disposable-check-target.mjs';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';

export async function proveIsolatedDrill({c,native,worker,db,origin,cookie,directory,edge}){
 const client={request:fetch,origin,cookie};
 await freshFactor(client);
 const target=await drillTarget(nativeHttp(client),directory);
 try{await exercise({c,native,worker,db,target,edge})}finally{await target.close()}
}

async function exercise({c,native,worker,db,target,edge}){
 const invoke=(name,args,options)=>c.tool(`uptime.${name}`,args,options);
 const ok=async(name,args)=>{
  const answer=await invoke(name,args);
  assert.equal(answer.result?.isError,false,`${name}: ${errorCode(answer)??answer.status}`);
  return answer.result.structuredContent;
 };
 const scheduled=await worker.getWorker();
 const tick=async()=>assert.equal((await scheduled.scheduled()).outcome,'ok');
 const inbox=`isolated-control-${randomUUID()}@recipient.example.test`;
 const mail=()=>allDeliveredMessages().filter(({message})=>message.personalizations.some(p=>p.to.some(to=>to.email===inbox)));
 const parent=await native('/api/notifications/destinations',edge.destination);
 const email=await native('/api/notifications/destinations',{name:'Ordinary alert recipient',kind:'email',address:inbox});
 async function selectOrdinaryRoute(destinationIds){
  const current=await native('/api/alert-route');
  const input={mode:'selected',destinationIds,expectedRevision:current.revision};
  const preview=await native('/api/alert-route/preview',input);
  await native('/api/alert-route/apply',{...input,digest:preview.digest});
 }
 await selectOrdinaryRoute([parent.id,email.id]);
 const ordinary=await ok('monitors.create',{definition:{...target.definition,name:'Ordinary control',enabled:false}});
 const disposable=await ok('monitors.create',{lifecycle:'creator_managed',definition:target.definition});
 const id=disposable.id,staged={id,version:disposable.revision};
 const bind={...staged,route_id:edge.routeId,idempotency_key:randomUUID()};
 const inspect=()=>ok('drills.inspect',{id});
 const outside={token:await accessToken(c,{client_id:'foreign-drill-client'})};
 const prepare={...staged,idempotency_key:randomUUID()};
 assert.equal(errorCode(await invoke('drills.prepare',{id:ordinary.id,version:ordinary.revision})),'not_found');
 assert.equal(errorCode(await invoke('drills.prepare',staged,outside)),'not_found');
 const duplicate=await native('/api/notifications/destinations',{...edge.destination,name:'Duplicate parent route'});
 assert.equal(errorCode(await invoke('drills.prepare',staged)),'oncall_handoff_unavailable');
 await native('/api/notifications/destinations/'+duplicate.id,{name:duplicate.name,enabled:false},'PATCH');
 const mailBeforeDrill=allDeliveredMessages().length;
 const prepared=await ok('drills.prepare',prepare);
 assert.ok(/^[a-f0-9]{64}$/.test(prepared.credential_sha256),'prepare returns a credential digest');
 const replay=await ok('drills.prepare',prepare);
 assert.ok(replay.credential_sha256===prepared.credential_sha256,'prepare replay preserves the child credential');
 const stagedView=await inspect();
 assert.equal(stagedView.state,'prepared');
 assert.ok(!Object.hasOwn(stagedView,'credential_sha256'),'inspection exposes no credential digest');
 assert.equal(errorCode(await invoke('drills.inspect',{id},outside)),'not_found');
 assert.equal(errorCode(await invoke('drills.bind',{...bind,idempotency_key:randomUUID()},outside)),'not_found');
 assert.equal((await invoke('monitors.resume',staged)).result?.isError,true,'an unbound drill remains paused');
 await tick();
 assert.deepEqual((await ok('monitors.history',{id})).items,[]);
 assert.deepEqual(edge.calls,[]);

 const bound=await ok('drills.bind',bind);
 assert.equal(bound.route_id,edge.routeId);
 assert.deepEqual(await ok('drills.bind',bind),bound,'exact bind replay retains the original route');
 assert.equal(errorCode(await invoke('drills.bind',{...staged,route_id:randomUUID()})),'drill_already_bound');
 const running=await ok('monitors.resume',staged);
 await tick();
 assert.equal((await inspect()).state,'bound');
 assert.deepEqual(edge.calls,[],'resume needs a confirmed scheduled failure before sending');

 const job=kind=>db.prepare('SELECT state,code,next_at FROM uptime_monitor_drill_jobs WHERE monitor_id=? AND kind=?').bind(id,kind).first();
 const ordinaryDeliveries=async()=> (await native('/api/notifications')).deliveries.filter(row=>row.event.monitorId===id);
 async function dispatch(kind,code){
  const pending=await job(kind);
  assert.equal(pending?.state,'queued');
  await delay(Math.max(0,pending.next_at-Date.now()+25));
  const count=edge.calls.length;
  await tick();
  assert.equal(edge.calls.length,count+1,'the due attempt uses the scheduled sender once');
  assert.equal((await inspect()).jobs[kind].code,code);
 }
 await target.check(id,503);
 assert.equal((await ok('monitors.read',{id})).current.state,'Failing');
 assert.deepEqual((await target.pollNotifications()).jobs,[],'a private runner cannot claim the isolated handoff');
 assert.deepEqual(edge.calls,[],'runner intake queues the isolated event without sending it');
 await dispatch('trigger','receiver_refused');
 assert.equal((await inspect()).alert_id,null);
 await target.check(id,200);
 assert.equal((await ok('monitors.read',{id})).current.state,'Healthy');
 await dispatch('trigger','receipt_invalid');
 assert.equal((await inspect()).state,'bound','an acceptance for another service cannot open the alert');
 assert.equal((await inspect()).jobs.recovery.code,null,'queued recovery waits for an accepted opening');
 await dispatch('trigger','suppressed_receipt');
 const opened=await inspect();
 assert.equal(opened.state,'opened');
 assert.equal(opened.alert_id,edge.alertId);

 for(const message of ['active-state','unsuppressed']){
  await dispatch('recovery','receipt_invalid');
  assert.equal((await inspect()).state,'opened',`an ${message} receipt cannot recover the alert`);
 }
 await dispatch('recovery','suppressed_receipt');
 const recovered=await inspect();
 assert.equal(recovered.state,'recovered');
 assert.equal(recovered.alert_id,opened.alert_id);
 assert.equal(recovered.opened_at,opened.opened_at);
 assert.ok(recovered.recovered_at>=opened.opened_at);
 await tick();
 edge.verify(prepared.credential_sha256);
 const events=Object.groupBy(edge.calls,row=>row.event.intent);
 for(const attempts of [events.trigger,events.recover]){
  assert.equal(attempts.length,3,'after the two refused responses the accepted event settles once');
  assert.equal(new Set(attempts.map(row=>row.raw)).size,1,'the same event bytes survive retry');
 }
 assert.notEqual(events.trigger[0].event.eventId,events.recover[0].event.eventId);
 assert.deepEqual(await ordinaryDeliveries(),[],'isolated incidents generate zero ordinary deliveries');
 assert.equal(allDeliveredMessages().length,mailBeforeDrill,'no ordinary recipient or owner digest receives drill mail');

 const archive=JSON.stringify(await native('/api/archive'));
 for(const authority of [edge.routeId,prepared.credential_sha256])assert.ok(!archive.includes(authority),'isolated sending authority stays local');
 const count=edge.calls.length;
 const paused=await ok('monitors.pause',{id,version:running.revision});
 assert.equal((await ok('monitors.dispose',{id,version:paused.revision})).removed,true);
 assert.equal(errorCode(await invoke('drills.inspect',{id})),'not_found');
 assert.equal(await job('trigger'),null);
 assert.equal(await job('recovery'),null);

 await selectOrdinaryRoute([email.id]);
 await ok('monitors.resume',{id:ordinary.id,version:ordinary.revision});
 await target.check(ordinary.id,503);
 await tick();
 const deliveries=(await native('/api/notifications')).deliveries.filter(row=>row.event.monitorId===ordinary.id);
 assert.deepEqual(deliveries.map(row=>[row.destinationId,row.state]),[[email.id,'accepted']]);
 assert.equal(mail().length,1,'the ordinary route still delivers after isolated cleanup');
 assert.equal(edge.calls.length,count,'ordinary incidents and later ticks cannot use the retired child route');
 edge.verify(prepared.credential_sha256);
 console.log('PASS isolated drill custody, scheduled retry and suppressed receipts, local disposal and ordinary alert delivery');
}
