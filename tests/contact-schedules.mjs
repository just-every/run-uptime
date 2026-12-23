// ROUTING-002: real scheduled confirmation, wall-clock delay and reminders.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startLocalWorker} from './mail-provider-fixture.mjs';
import {fixture} from './resilience/support.mjs';
import {dispatchNotifications} from '../runners/src/notification-dispatch.mjs';

test('contact schedules survive restart, stop on recovery/ack, and never replay uncertain attempts',{timeout:190000},async()=>{
 const f=await fixture();let restarted;
 try{
  const ok=async(path,body,options={})=>{const r=await f.request(path,{...options,...(body===undefined?{}:{body})});assert.ok(r.status>=200&&r.status<300,`${path}: ${r.status} ${JSON.stringify(r.data)}`);return r.data};
  const contacts=[];
  for(const name of ['Operations now','Escalation delayed','No recovery','Stop on acknowledgement'])contacts.push(await ok('/api/notifications/destinations',{name,kind:'webhook',url:`https://alerts.example.com/${contacts.length}`}));
  const monitor=await f.monitor({name:'Checkout API',runners:[f.first],canary:true}),fast=await f.monitor({name:'Short outage',runners:[f.first],canary:true});
  const route=id=>`/api/monitors/${id}/alert-route`;
  const settings=Object.fromEntries(contacts.map((c,i)=>[c.id,{delayMinutes:i===1||i===3?1:0,repeatMinutes:i===1||i===3?1:0,maxRepeats:1,recovery:i!==2,stopOnAck:i===3}]));
  for(const m of [monitor,fast]){
   const input={scope:'monitor',mode:'selected',destinationIds:contacts.map(c=>c.id),contactSettings:settings,expectedRevision:0};
   const plan=await ok(route(m.id)+'/preview',input);assert.deepEqual(plan.recipients.find(d=>d.id===contacts[1].id).contactSettings,settings[contacts[1].id]);
   await ok(route(m.id)+'/apply',{...input,digest:plan.digest});
  }
  const bad={scope:'monitor',mode:'selected',destinationIds:[contacts[0].id],expectedRevision:1,contactSettings:{[contacts[0].id]:{delayMinutes:-1}}};
  assert.equal((await f.request(route(monitor.id)+'/preview',{body:bad})).status,400);
  for(const source of ['uptimerobot','pingdom']){
   const document=JSON.stringify(source==='uptimerobot'?{assignedAlertContacts:[{alertContactId:123,threshold:10,recurrence:30}]}:{check:{integrationids:[123],resolution:1,sendnotificationwhendown:10,notifyagainevery:30,notifywhenbackup:true}});
   const plan=await ok(route(monitor.id)+'/import-preview',{source,document,contactMap:{123:contacts[1].id},scope:'monitor',expectedRevision:1});
   assert.equal(plan.input.contactSettings[contacts[1].id].delayMinutes,10);assert.equal(plan.input.contactSettings[contacts[1].id].repeatMinutes,30);
  }
  for(let i=0;i<2;i++){const task=await f.claim(f.first);assert.ok(task);assert.equal((await f.submit(f.first,task,[await f.evidence(task)])).status,200)}
  const received=[],transport={async send(wire,beforeRequest){await beforeRequest();const event=JSON.parse(wire.body);received.push({url:wire.url,event});return {status:wire.url.endsWith('/1')&&event.kind==='reminder'?500:200,headers:{},body:''}}};
  const rpc=async(_path,body)=>ok('/api/runner/notifications',body,{runner:f.first});
  await dispatchNotifications(rpc,transport);
  assert.equal(received.filter(r=>r.url.endsWith('/1')).length,0,'delay sends nothing at confirmation');
  assert.equal(received.filter(r=>r.url==='https://alerts.example.com/0'&&r.event.monitorId===monitor.id&&r.event.kind==='trigger').length,1,'the immediate contact receives exactly one trigger at confirmation');
  const initial=await ok('/api/notifications'),trigger=initial.deliveries.find(j=>j.event.monitorId===monitor.id&&j.event.kind==='trigger').event;
  const followup=await ok(`/api/v1/incidents/${encodeURIComponent(trigger.id)}`);
  assert.equal(followup.nextDue,trigger.observedAt+60000,'next-due follows the exact confirmation-anchored delay');
  assert.equal(followup.nextDueKind,'notification');
  // Recover the short outage inside the one-minute delay through real scheduled work.
  f.modes.target=200;await new Promise(r=>setTimeout(r,5200));
  for(let i=0;i<2;i++){const task=await f.claim(f.first);if(!task)break;if(task.monitorId===fast.id)await f.submit(f.first,task,[await f.evidence(task)]);else{f.modes.target=503;await f.submit(f.first,task,[await f.evidence(task)]);f.modes.target=200}}
  await dispatchNotifications(rpc,transport);
  assert.ok(!received.some(r=>r.event.monitorId===fast.id&&r.url.endsWith('/1')));
  await ok(`/api/incidents/${encodeURIComponent(trigger.id)}/actions`,{kind:'acknowledge',version:0});
  // Recreate the Worker isolate while keeping its real durable D1 and sessions.
  await f.worker.dispose();restarted=await startLocalWorker({persist:f.directory,port:Number(new URL(f.origin).port),bindings:f.bindings});await restarted.ready;
  const due=trigger.observedAt+60500;await new Promise(r=>setTimeout(r,Math.max(0,due-Date.now())));
  await dispatchNotifications(rpc,transport);
  assert.equal(received.filter(r=>r.event.monitorId===monitor.id&&r.url.endsWith('/1')&&r.event.kind==='trigger').length,1);
  assert.equal(received.filter(r=>r.event.monitorId===monitor.id&&r.url.endsWith('/3')&&r.event.kind==='trigger').length,1,'acknowledgement stops repeats while preserving a delayed initial notice for an open incident');
  assert.equal(received.filter(r=>r.event.monitorId===monitor.id&&r.url.endsWith('/3')&&r.event.kind==='reminder').length,0,'selected acknowledgement policy stops reminders');
  await new Promise(r=>setTimeout(r,Math.max(0,trigger.observedAt+120500-Date.now())));
  await dispatchNotifications(rpc,transport);await dispatchNotifications(rpc,transport);
  const reminders=received.filter(r=>r.event.monitorId===monitor.id&&r.url.endsWith('/1')&&r.event.kind==='reminder');assert.equal(reminders.length,1);assert.equal(reminders[0].event.incidentKey,trigger.incidentKey);
  const rows=(await ok('/api/notifications')).deliveries;assert.equal(rows.find(j=>j.event.id===reminders[0].event.id).state,'queued','signed reminders reuse their stable key on bounded transport retries');
  const archived=await f.request('/api/archive');assert.equal(archived.status,200,JSON.stringify(archived.data));
  assert.ok(!received.some(r=>r.event.monitorId===fast.id&&r.url.endsWith('/1')),'early recovery suppresses delayed trigger and recovery');
 }finally{await restarted?.dispose();await f.close()}
});

test('an outage from before maintenance still reaches its later contact and ends during the window; the work itself is silent',{timeout:120000},async()=>{
 const f=await fixture()
 try{
  const api=async(path,body,runner)=>{
   const r=await f.request(path,{body,runner})
   assert.ok(r.status>=200&&r.status<300,path+' '+r.status)
   return r.data
  }
  const rpc=(path,body)=>api(path,body,f.first)
  const calls=[]
  const dispatch=()=>dispatchNotifications(rpc,{async send(wire,start){
   await start()
   calls.push(new URL(wire.url).pathname.slice(1)+' '+JSON.parse(wire.body).kind)
   return {status:200,headers:{},body:''}
  }})
  const contact=await api('/api/notifications/destinations',{name:'Duty',kind:'webhook',url:'https://alerts.example.com/duty'})
  const later=await api('/api/notifications/destinations',{name:'Manager',kind:'webhook',url:'https://alerts.example.com/manager'})
  const monitor=await f.monitor({runners:[f.first],canary:true})
  const route={scope:'monitor',mode:'selected',destinationIds:[contact.id,later.id],expectedRevision:0,
   contactSettings:{[later.id]:{delayMinutes:1,repeatMinutes:0,maxRepeats:null,recovery:true,stopOnAck:false}}}
  const plan=await api(`/api/monitors/${monitor.id}/alert-route/preview`,route)
  await api(`/api/monitors/${monitor.id}/alert-route/apply`,{...route,digest:plan.digest})
  const check=async target=>{
   if(target){f.modes.target=target;await new Promise(resolve=>setTimeout(resolve,5100))}
   const task=await f.claim(f.first)
   assert.equal(task.monitorId,monitor.id)
   assert.equal((await f.submit(f.first,task,[await f.evidence(task)])).status,200)
  }
  const monitorIds=[monitor.id]
  const work=async mode=>{
   const input={monitorIds,window:{id:'work',name:'Upgrade',mode,timeZone:'UTC',startsAt:Date.now(),endsAt:Date.now()+600000}}
   const {digest}=await api('/api/maintenance/preview',input)
   await api('/api/maintenance/apply',{...input,digest})
  }
  const finish=()=>api('/api/maintenance/cancel',{monitorIds,windowId:'work'})
  const job=async()=>(await api('/api/notifications')).deliveries.find(j=>j.event.kind==='trigger'&&j.destinationId===contact.id)

  // A window that pauses the checks holds the alarm: nothing shows that the outage goes on.
  await check()
  const before=await job()
  await work('pause')
  await api('/api/notifications/destinations/'+contact.id+'/test',{})
  await dispatch()
  assert.equal((await job()).attempts,0)
  await finish()
  await dispatch()
  assert.deepEqual(calls,['duty test'])
  await check(503)
  await dispatch()
  const after=await job()
  assert.equal(after.id,before.id)
  assert.equal(after.state,'accepted')
  assert.equal(after.attempts,1)

  // A window that keeps checking lets this older outage go on: the later contact is told when due.
  await work('suppress')
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,before.event.observedAt+60000-Date.now())))
  await check(503)
  await dispatch()
  assert.deepEqual(calls,['duty test','duty trigger','manager trigger'])
  // It ends during the window, and both hear so then.
  await check(200)
  await dispatch()
  assert.deepEqual(calls.slice(3).sort(),['duty recovery','manager recovery'])
  // The work takes the target down and up again. Nobody hears of that, nor of the recovery once more afterwards.
  await check(503)
  await dispatch()
  await check(200)
  await finish()
  await check(200)
  await dispatch()
  assert.equal(calls.length,5)
 }finally{await f.close()}
})

test('a contact whose first notice failed still gets its reminder and then the recovery',{timeout:150000},async()=>{
 const f=await fixture();
 try{
  const ok=async(path,body,options={})=>{const r=await f.request(path,{...options,...(body===undefined?{}:{body})});assert.ok(r.status>=200&&r.status<300,`${path}: ${r.status} ${JSON.stringify(r.data)}`);return r.data};
  const contact=async(name,repeatMinutes)=>({...(await ok('/api/notifications/destinations',{name,kind:'webhook',url:`https://alerts.example.com/${name.toLowerCase()}`})),repeatMinutes});
  const contacts=[await contact('Repeats',1),await contact('Once',0)],fallback=await contact('Fallback',0),monitor=await f.monitor({name:'Checkout API',runners:[f.first],canary:true}),route=`/api/monitors/${monitor.id}/alert-route`;
  const input={scope:'monitor',mode:'selected',destinationIds:contacts.map(c=>c.id),contactSettings:Object.fromEntries(contacts.map(c=>[c.id,{delayMinutes:0,repeatMinutes:c.repeatMinutes,maxRepeats:1,recovery:true,stopOnAck:false}])),fallback:{destinationIds:[fallback.id],deadlineSeconds:60},expectedRevision:0};
  await ok(route+'/apply',{...input,digest:(await ok(route+'/preview',input)).digest});
  const check=async()=>{const task=await f.claim(f.first);assert.equal(task.monitorId,monitor.id);assert.equal((await f.submit(f.first,task,[await f.evidence(task)])).status,200)};
  // The receiver refuses the first notice for good, as a text-message company does while it is out of order for one request.
  const received=[],dispatch=()=>dispatchNotifications(async(_path,body)=>ok('/api/runner/notifications',body,{runner:f.first}),{async send(wire,beforeRequest){await beforeRequest();const {kind,observedAt}=JSON.parse(wire.body);received.push([new URL(wire.url).pathname.slice(1),kind,observedAt]);return {status:kind==='trigger'?400:200,headers:{},body:''}}});
  const seen=name=>received.filter(([to])=>to===name).map(([,kind])=>kind);
  await check();await dispatch();
  assert.deepEqual(seen('repeats'),['trigger']);assert.deepEqual(seen('once'),['trigger']);
  await new Promise(r=>setTimeout(r,Math.max(0,received[0][2]+60500-Date.now())));
  await dispatch();await dispatch();
  assert.deepEqual(seen('repeats'),['trigger','reminder'],'the failed first notice is not sent again, its reminder is');
  assert.deepEqual(seen('fallback'),['trigger'],'also where a fallback contact stepped in, which may not take its notice either');
  f.modes.target=200;await check();await dispatch();await dispatch();
  assert.deepEqual(seen('repeats'),['trigger','reminder','recovery'],'a contact told by a reminder hears of the recovery');
  assert.deepEqual(seen('once'),['trigger'],'a contact who accepted nothing gets no recovery');
 }finally{await f.close()}
});
