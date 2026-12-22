import {ownerRemoval} from './disposable-custody-support.mjs';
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
 const service='Synthetic checkout',definition={...target.definition,service};
 const ordinary=await ok('monitors.create',{definition:{...definition,name:'Ordinary control',enabled:false}});
 const reportsPath=`/api/monitors/${ordinary.id}/report-schedules`;
 const reportInput={service,destinationId:email.id,period:{period:'24h',timeZone:'UTC'}};
 const memberIds=report=>report.service.monitors.map(monitor=>monitor.id).sort();
 const readReport=id=>native(`${reportsPath}/${id}`);

 const shared=await ok('monitors.create',{lifecycle:'creator_managed',definition:{...definition,name:'Frozen report member'}});
 const snapshot=await native(reportsPath,{...reportInput,dueAt:Date.now()+3600000});
 assert.deepEqual(memberIds(snapshot.report),[ordinary.id,shared.id].sort());
 assert.equal(errorCode(await invoke('drills.prepare',{id:shared.id,version:shared.revision})),'disposable_in_use');
 assert.deepEqual(await readReport(snapshot.id),snapshot,'preparation refusal preserves the existing ordinary snapshot');
 await ok('monitors.update',{id:shared.id,version:shared.revision,definition:{service:'Synthetic inventory'}});

 const disposable=await ok('monitors.create',{lifecycle:'creator_managed',definition});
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
 const {incidents}=await ok('reports.read',{id,period:'24h'});
 assert.equal(incidents.length,1);
 const incident=await ok('incidents.read',{id:incidents[0].id});
 const first=await ok('incidents.acknowledge',{id:incident.id,version:incident.version});
 const text='Checkout rehearsal completed without contacting the on-call team.';
 const note=await ok('incidents.note',{id:incident.id,text});
 assert.equal((await ok('incidents.read',{id:incident.id})).version,first.version);
 await ok('incidents.acknowledge',{id:incident.id,version:first.version});
 assert.deepEqual((await target.pollNotifications()).jobs,[],'a private runner cannot claim the isolated handoff');
 assert.deepEqual(edge.calls,[],'runner intake queues the isolated event without sending it');
 const recurrence=await native(reportsPath,{...reportInput,dueAt:Date.now()+3000,recurrence:{frequency:'daily',timeZone:'UTC'}});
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
 const {runs}=await readReport(recurrence.id);
 assert.equal(runs.length,1,'the ordinary recurrence generates its scheduled occurrence');
 const [run]=runs;
 assert.equal(run.state,'accepted');
 assert.deepEqual(memberIds(run.report),[ordinary.id]);
 assert.deepEqual(run.report.members.map(member=>member.monitor.id),[ordinary.id]);
 assert.equal(run.report.incidentSummary.count,0);
 assert.equal(allDeliveredMessages().length,mailBeforeDrill+1,'only the ordinary service report reaches the mail edge');
 const summaryBody=mail()[0]?.text.match(/\{[^\n]*\}/)?.[0];
 assert.ok(summaryBody,'the ordinary mailbox receives the service summary');
 const summary=JSON.parse(summaryBody);
 assert.deepEqual([summary.service,summary.monitorCount,summary.incidents.count],[service,1,0]);

 const archive=JSON.stringify(await native('/api/archive'));
 for(const authority of [edge.routeId,prepared.credential_sha256])assert.ok(!archive.includes(authority),'isolated sending authority stays local');
 const count=edge.calls.length;
 const paused=await ok('monitors.pause',{id,version:running.revision});
 const cleanup={id,version:paused.revision,idempotency_key:randomUUID()};
 ownerRemoval(await invoke('monitors.dispose',{...cleanup,idempotency_key:randomUUID()},outside));
 const removed=await ok('monitors.dispose',cleanup);
 assert.equal(removed.removed,true);
 assert.equal(removed.receipt.counts.incident_work,1);
 assert.equal(removed.receipt.counts.incident_timeline,3);
 assert.equal(removed.receipt.counts.incident_comments,1);
 const record={receipt_id:removed.receiptId};
 assert.equal(errorCode(await invoke('drills.inspect',record,outside)),'not_found');
 const retained=await ok('drills.inspect',record);
 assert.deepEqual(retained.comments.map(c=>[c.id,c.text]),[[note.id,text]]);
 assert.ok(!JSON.stringify(removed).includes(text));
 assert.deepEqual(await ok('monitors.dispose',cleanup),removed);
 assert.equal(errorCode(await invoke('incidents.read',{id:incident.id})),'not_found');
 assert.equal(errorCode(await invoke('drills.inspect',{id})),'not_found');
 assert.equal(await job('trigger'),null);
 assert.equal(await job('recovery'),null);
 assert.deepEqual((await readReport(run.reportId)).report,run.report,'creator disposal preserves the ordinary recurring snapshot');
 assert.deepEqual(await readReport(snapshot.id),snapshot,'the original ordinary snapshot still retains its full membership');

 await selectOrdinaryRoute([email.id]);
 await ok('monitors.resume',{id:ordinary.id,version:ordinary.revision});
 await target.check(ordinary.id,503);
 await tick();
 const deliveries=(await native('/api/notifications')).deliveries.filter(row=>row.event.monitorId===ordinary.id&&row.event.kind==='trigger');
 assert.deepEqual(deliveries.map(row=>[row.destinationId,row.state]),[[email.id,'accepted']]);
 assert.equal(mail().length,2,'the ordinary route still delivers after isolated cleanup');
 assert.equal(edge.calls.length,count,'ordinary incidents and later ticks cannot use the retired child route');
 edge.verify(prepared.credential_sha256);
 console.log('PASS isolated drill custody, scheduled retry and suppressed receipts, ordinary reports, local disposal and ordinary alert delivery');
}

// A drill acknowledgment stays inside the drill: an ordinary open incident on the
// same service label keeps its own state, and acknowledging it leaves the drill open.
export async function proveDrillAcknowledgement({c,native,origin,cookie,directory,db,edge}){
 const client={request:fetch,origin,cookie};
 await freshFactor(client);
 const target=await drillTarget(nativeHttp(client),directory);
 try{
  const ok=async(name,args)=>{
   const answer=await c.tool(`uptime.${name}`,args);
   assert.equal(answer.result?.isError,false,`${name}: ${errorCode(answer)??answer.status}`);
   return answer.result.structuredContent;
  };
  await native('/api/notifications/destinations',edge.destination);
  const definition={...target.definition,service:'Synthetic checkout'};
  const ordinary=await ok('monitors.create',{definition:{...definition,name:'Ordinary same-service control',intervalMs:300000,enabled:false}});
  await ok('monitors.resume',{id:ordinary.id,version:ordinary.revision});
  await target.check(ordinary.id,503);
  const disposable=await ok('monitors.create',{lifecycle:'creator_managed',definition});
  const staged={id:disposable.id,version:disposable.revision};
  await ok('drills.prepare',staged);
  await ok('drills.bind',{...staged,route_id:edge.routeId});
  const running=await ok('monitors.resume',staged);
  await target.check(disposable.id,503);
  const incident=async monitor=>ok('incidents.read',{id:(await db.prepare("SELECT id FROM outbox WHERE monitor_id=? AND kind='trigger'").bind(monitor).first()).id});
  const [drill,control]=[await incident(disposable.id),await incident(ordinary.id)];
  assert.deepEqual([drill.status,control.status],['open','open']);
  await ok('incidents.acknowledge',{id:drill.id,version:drill.version});
  assert.equal((await incident(disposable.id)).status,'acknowledged');
  assert.equal((await incident(ordinary.id)).status,'open','a drill acknowledgment never acknowledges an ordinary incident');
  await ok('incidents.acknowledge',{id:control.id,version:control.version});
  assert.equal((await incident(ordinary.id)).status,'acknowledged');
  const after=await incident(disposable.id);
  assert.equal(after.timeline.filter(row=>row.kind==='acknowledged').length,1,'an ordinary acknowledgment never reaches the drill');
  const paused=await ok('monitors.pause',{id:disposable.id,version:running.revision});
  const refused=await c.tool('uptime.monitors.dispose',{id:disposable.id,version:paused.revision});
  assert.equal(errorCode(refused),'disposable_in_use','a paused, acknowledged drill still awaiting recovery stays intact');
  assert.equal((await incident(disposable.id)).status,'acknowledged');
  assert.equal((await incident(ordinary.id)).status,'acknowledged');
  console.log('PASS drill acknowledgment stays isolated from same-service ordinary incidents');
 }finally{await target.close()}
}
