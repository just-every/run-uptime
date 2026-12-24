import assert from 'node:assert/strict';
import {autonomousPolicy,heldPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {drillTarget} from './disposable-check-target.mjs';
import {observeFailure,observeRecovery} from './disposable-check-recovery.mjs';

await withDrillInstallation(async({c,cookie,directory,native})=>{
 const client={request:fetch,origin:c.origin,cookie};
 await freshFactor(client);
 const target=await drillTarget(nativeHttp(client),directory);
 try{
  const tools=(await c.mcp('tools/list')).result.tools;
  const call=(name,args,options)=>{
   const tool=tools.find(t=>t.name==='uptime.'+name);
   assert.ok(tool,name);
   return c.tool(tool.name,args,options);
  };
  const ok=async(name,args)=>{
   const answer=await call(name,args);
   assert.equal(answer.result?.isError,false,name+' '+errorCode(answer));
   return answer.result.structuredContent;
  };
  await c.adopt(heldPolicy());
  const paused=await call('monitors.create',{definition:{...target.definition,enabled:false}});
  assert.equal(paused.decision.disposition,'review','native public HTTP defaults still describe a paused monitor');
  const {id,revision}=paused.result.structuredContent;
  const edit={id,version:revision,definition:{enabled:true,intervalMs:7000}};
  const hold=await call('monitors.update',edit);
  assert.equal(hold.decision.disposition,'approval');
  assert.equal((await ok('monitors.read',{id})).enabled,false);
  assert.equal((await c.decideApproval(hold,'reject')).body.approval.state,'rejected');
  const blocked=autonomousPolicy();
  blocked.rules.push({id:'hold-live',class:'live',do:'blocked'});
  await c.adopt(blocked);
  assert.equal(errorCode(await call('monitors.update',edit)),'policy_blocked');
  assert.equal((await ok('monitors.read',{id})).revision,revision);
  await c.adopt(autonomousPolicy());
  // A setting Uptime does not know must never look saved.
  const wrong=await call('monitors.update',{id,version:revision,definition:{slowPolicy:{thresholdMs:1500}}});
  assert.equal(errorCode(wrong),'native_operation_refused');
  assert.ok(wrong.result._meta['com.runeditrun/error'].reason.includes('slowPolicy'));
  assert.equal((await ok('monitors.read',{id})).revision,revision);
  // Planned work an agent cannot book rings people at night, so a refused window says what to correct.
  const window={id:'upgrade',name:'Upgrade',timeZone:'Europe/London',mode:'suppress',startsAt:'2030-11-04T22:00',endsAt:'2030-11-04T23:00:00Z'};
  const unbooked=await call('maintenance.preview',{monitorIds:[id],window});
  assert.equal(errorCode(unbooked),'native_operation_refused');
  assert.match(unbooked.result._meta['com.runeditrun/error'].reason,/startsAt requires an ISO time with UTC offset/);
  assert.equal((await ok('maintenance.preview',{monitorIds:[id],window:{...window,startsAt:'2030-11-04T22:00:00Z'}})).occurrences.length,1);
  edit.definition.slow={thresholdMs:1500,mode:'consecutive',slots:2};
  const running=await ok('monitors.update',edit);
  assert.equal(running.definition.slow.thresholdMs,1500);
  assert.equal(running.current.slow,null);
  assert.equal(running.current.state,'Unknown');
  assert.ok(running.current.reason);
  assert.equal(running.warnings.length,1,'no slow notice can reach anyone here');
  assert.equal((await ok('monitors.read',{id})).definition.intervalMs,7000);
  const open=await observeFailure(ok,target,id);
  // One call says what is broken, and every ID in it works in the next.
  const [broken]=(await ok('incidents.list',{})).items;
  assert.equal(broken.id,open.id);assert.equal(broken.monitorId,id);
  assert.equal(broken.current.state,'Failing');assert.ok(broken.current.reason.includes('503'));
  assert.equal((await ok('incidents.read',{id:broken.key})).id,open.id);
  await ok('incidents.acknowledge',{id:broken.key,version:broken.version});
  assert.equal((await ok('incidents.read',{id:open.id})).machineState,'open');
  const {token}=await native('/api/credentials',{name:'Other monitors',scopes:['monitoring:read'],expiresAt:Date.now()+3600000,
   resources:{mode:'selection',monitorIds:[],tags:['elsewhere']}});
  const outside=(await call('incidents.list',{},{token})).result.structuredContent;
  assert.deepEqual([outside.items,outside.withoutIncident],[[],[]],'a grant for other monitors learns nothing');
  const future=await call('incidents.list',{from:0,to:Date.now()+60000});
  assert.equal(errorCode(future),'invalid_range');assert.ok(future.result._meta['com.runeditrun/error'].reason);
  await observeRecovery(ok,target,id,open);
  const after=await ok('incidents.list',{}),[over]=after.recovered;
  assert.deepEqual([after.items,over.id,over.status],[[],open.id,'resolved'],'what recovered is named apart from what is open');
  assert.equal(over.durationSeconds,(over.endedAt-over.startedAt)/1000);
  assert.ok(over.endedAt>over.startedAt);
  assert.match(over.reason,/HTTP 503/);
  assert.deepEqual((await call('incidents.list',{},{token})).result.structuredContent.recovered,[]);
  const cause={id:open.id,version:0,category_id:'capacity',text:'The database refused connections'};
  await ok('incidents.root_cause',cause);
  assert.equal(errorCode(await call('incidents.root_cause',{...cause,text:'Stale'})),'revision_conflict');
  assert.equal((await ok('incidents.read',{id:open.id})).rootCause.text,cause.text);
  // Leave manual requests unclaimed. They must neither imply health nor hide the
  // signed scheduled attempts beyond the first page of retained history.
  for(let i=0;i<200;i++)await ok('checks.run',{id,version:running.revision});
  const recent=await ok('monitors.history',{id});
  assert.equal(recent.items.length,200);
  assert.ok(recent.items.every(row=>row.manual&&row.observation===null));
  const older=await ok('monitors.history',{id,cursor:recent.nextCursor});
  assert.deepEqual(older.items.map(row=>row.observation.status),[200,503]);
  assert.equal(older.nextCursor,null);
  await ok('monitors.pause',{id,version:running.revision});
  assert.equal((await ok('monitors.read',{id})).current.state,'Paused');
  // Planned work: what the tool lists and its refusals are enough to save a window, then cancel it.
  const planned={monitorIds:[id],window:{id:'db-upgrade',name:'Database upgrade',timeZone:'UTC',mode:'suppress',startsAt:'2099-02-03T13:00:00Z',endsAt:'2099-02-03T14:00:00Z'}};
  const shape=tools.find(t=>t.name==='uptime.maintenance.preview').inputSchema.properties.window.properties;
  assert.ok(Object.keys(planned.window).every(field=>shape[field]));
  const guessed=await call('maintenance.preview',{...planned,window:{start:planned.window.startsAt,end:planned.window.endsAt}});
  assert.equal(errorCode(guessed),'native_operation_refused');
  assert.match(guessed.result._meta['com.runeditrun/error'].reason,/startsAt, endsAt/);
  const {digest}=await ok('maintenance.preview',planned);
  await ok('maintenance.update',{...planned,digest});
  assert.deepEqual((await ok('maintenance.read',{id})).windows.map(window=>window.id),['db-upgrade']);
  // The agent ends its own window. One a person planned, or moved since, stays, and the refusal says whose it is.
  const theirs={monitorIds:[id],window:{...planned.window,id:'supplier'}};
  await native('/api/maintenance/apply',{...theirs,digest:(await native('/api/maintenance/preview',theirs)).digest});
  const foreign=await call('maintenance.cancel',{monitorIds:[id],windowId:'supplier'});
  assert.equal(errorCode(foreign),'native_operation_refused');
  assert.match(foreign.result._meta['com.runeditrun/error'].reason,/^A person planned maintenance window supplier/);
  await ok('maintenance.cancel',{monitorIds:[id],windowId:'db-upgrade'});
  assert.deepEqual((await ok('maintenance.read',{id})).windows.map(window=>window.id),['supplier']);
  // Before replacing the address or a rule, the agent reads the present ones. The answer shows the new address.
  const before=await ok('monitors.read',{id});
  assert.equal(before.check.address,target.definition.url);assert.equal(before.check.assertions.status,200);
  const moved=await ok('monitors.update',{id,version:before.revision,definition:{url:target.definition.url+'?key=hush',assertions:{status:204}}});
  assert.equal(moved.check.assertions.status,204);assert.deepEqual(moved.check.redacted,['address']);
  assert.equal(new URL(moved.check.address).searchParams.get('key'),'[redacted]');assert.ok(!JSON.stringify(moved).includes('hush'));
  // The agent changes the outside page alone, and gives it up again. The answer and the next read name the page that is asked.
  const asked=async answer=>{assert.deepEqual((await ok('monitors.read',{id})).watchedFrom,answer.watchedFrom);return [answer.watchedFrom.locations[0].externalCheck,answer.watchedFrom.externalCheck.chosen]};
  const other=await ok('monitors.update',{id,version:moved.revision,definition:{canaryUrl:'https://status.example.net/ok'}});
  assert.deepEqual(await asked(other),['status.example.net','this_monitor']);
  const plain=await ok('monitors.update',{id,version:other.revision,definition:{canaryUrl:null}});
  assert.deepEqual(await asked(plain),[null,'built_in_default']);
  // Work a person planned takes longer. The agent moves the end in one call, nobody is paged at the old end, and the window stays theirs.
  await native('/api/notifications/destinations',{name:'On call',kind:'webhook',url:'https://notifications.example.com/on-call',enabled:true});
  const {id:busy}=await ok('monitors.create',{definition:{...target.definition,name:'Checkout during a release',intervalMs:5000}});
  const plan=async(windowId,endsAt)=>{
   const window={id:windowId,name:'Release '+windowId,timeZone:'UTC',mode:'suppress',startsAt:Date.now()-60000,endsAt};
   return {monitorIds:[busy],window,digest:(await ok('maintenance.preview',{monitorIds:[busy],window})).digest};
  };
  const reasonOf=answer=>answer.result._meta['com.runeditrun/error'].reason;
  const pages=async()=>(await target.pollNotifications({incidentProtocol:1})).jobs.filter(job=>job.event.monitorId===busy);
  const waitUntil=at=>new Promise(resolve=>setTimeout(resolve,Math.max(0,at-Date.now())+50));
  const oldEnd=Date.now()+4000,release=await plan('release',oldEnd);
  await native('/api/maintenance/apply',release);
  const longer={monitorIds:[busy],windowId:'release',currentEndsAt:oldEnd,endsAt:oldEnd+3600000};
  await c.adopt(blocked);assert.equal(errorCode(await call('maintenance.move_end',longer)),'policy_blocked');await c.adopt(autonomousPolicy());
  const lengthened=await ok('maintenance.move_end',longer);
  assert.deepEqual([lengthened.from,lengthened.endsAt],[oldEnd,longer.endsAt]);
  const late=await call('maintenance.move_end',{...longer,endsAt:oldEnd+60000});
  assert.equal(errorCode(late),'revision_conflict');assert.ok(reasonOf(late).includes(new Date(longer.endsAt).toISOString()),'the refusal gives the present end');
  await waitUntil(oldEnd);
  await target.check(busy,503);await target.check(busy,503);
  assert.deepEqual(await pages(),[],'nobody is paged past the old end');
  const shorter=await call('maintenance.move_end',{...longer,currentEndsAt:longer.endsAt,endsAt:Date.now()+60000});
  assert.match(reasonOf(shorter),/^A person planned maintenance window release/);
  assert.match(reasonOf(await call('maintenance.cancel',{monitorIds:[busy],windowId:'release'})),/^A person planned/,'lengthening a window does not make it the agent\'s own');
  const [seen]=(await ok('maintenance.read',{id:busy})).windows;
  assert.deepEqual(seen.monitorIds,[busy]);assert.deepEqual(seen.endMoves.map(({from,to})=>[from,to]),[[oldEnd,longer.endsAt]]);assert.ok(seen.endMoves[0].by&&seen.endMoves[0].at);
  // Its own window may also end sooner. The page goes out after the new end, and the window that is over is not revived.
  const own=await plan('follow-up',Date.now()+3600000);
  await ok('maintenance.update',own);await native('/api/maintenance/cancel',{monitorIds:[busy],windowId:'release'});
  const newEnd=Date.now()+2000;
  await ok('maintenance.move_end',{monitorIds:[busy],windowId:'follow-up',currentEndsAt:own.window.endsAt,endsAt:newEnd});
  assert.deepEqual(await pages(),[]);
  await waitUntil(newEnd);await target.check(busy,503);
  assert.equal((await pages()).length,1,'the page goes out after the new end');
  assert.match(reasonOf(await call('maintenance.move_end',{monitorIds:[busy],windowId:'follow-up',currentEndsAt:newEnd,endsAt:Date.now()+3600000})),/ended at .* Plan a new window/);
  console.log('PASS paired monitor setup, elected review, blocked and autonomous edit, scheduled failure, acknowledgment, verified recovery, planned maintenance and its moved end, and root cause');
 }finally{await target.close()}
});
