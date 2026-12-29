import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {autonomousPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {prepareIncident} from './agent-conformance/incident.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';
import {drillTarget} from './disposable-check-target.mjs';

// A real scheduled checkout failure and recovery through the signed runner.
// Only the target's DNS, TLS and HTTP responses are supplied by the fixture.
await withDrillInstallation(async({c,cookie,directory,db})=>{
 const client={request:fetch,origin:c.origin,cookie},http=nativeHttp(client);
 await freshFactor(client);
 const foreign=await prepareIncident(http);
 // A page can end between two locations on the same scheduled slot.
 const vantage=async cursor=>(await c.tool('uptime.monitors.history',{id:foreign.observedMonitor.id,limit:1,cursor})).result.structuredContent;
 const east=await vantage(),west=await vantage(east.nextCursor);
 assert.equal(east.items[0].id,west.items[0].id);
 assert.deepEqual([east.items[0].probe,west.items[0].probe],['local-a','local-b']);
 assert.equal(west.nextCursor,null);
 const target=await drillTarget(http,directory);
 try{
  const from=Date.now();
  const definition={...target.definition,tags:['checkout'],enabled:true,intervalMs:9000,freshnessMs:5000};
  const monitor=await http.json('/api/monitors',definition);
  const {token,credential}=await http.json('/api/credentials',{name:'Checkout support',scopes:['monitoring:read'],
   expiresAt:from+3600000,resources:{mode:'selection',monitorIds:[],tags:['checkout']}});
  const name='uptime.monitors.history';
  const tool=(await c.mcp('tools/list',{}, {token})).result.tools.find(t=>t.name===name);
  assert.ok(tool.annotations.readOnlyHint&&tool.inputSchema.properties.from&&tool.inputSchema.properties.to);
  const call=args=>c.tool(name,args,{token});
  const read=async args=>{
   const response=await call(args);
   assert.equal(response.result?.isError,false,errorCode(response)??'missing MCP result');
   return response.result.structuredContent;
  };
  const listed=(await c.tool('uptime.monitors.list',{},{token})).result.structuredContent.items;
  assert.deepEqual(listed.map(m=>m.id),[monitor.id]);
  const [{id}]=listed;
  await target.check(id,'timeout');
  await delay(30);
  const during=Date.now();
  const open=await read({id,from,to:during});
  assert.equal(open.incidents.items.length,1);
  const [trigger]=open.incidents.items;
  assert.equal(trigger.endedAt,null);
  assert.equal(trigger.recoveryId,null);
  assert.equal(open.items[0].result,'not_passing');
  assert.equal(open.items[0].attempts[0].status,null);
  assert.equal(open.items[0].attempts[0].timeoutRecorded,true);
  assert.equal(open.items[0].attempts[0].outcome,'target_failure');
  assert.ok(open.availability.notPassingMs>0);
  // Claim the recovery slot late so its due time and HTTP completion are distinct.
  await delay(open.items[0].dueAt+definition.intervalMs+250-Date.now());
  await target.check(id,200);
  const change=patch=>http.json('/api/monitors/'+id,{...definition,...patch},{method:'PATCH'});
  await change({maintenanceUntil:Date.now()+60000});
  await target.check(id,503);
  await change({enabled:false});
  await delay(30);
  const to=Date.now(),range={id,from,to};
  const snapshot=async()=>Promise.all(['monitors','revisions','slots','observations','outbox','availability_bucket_history','notification_jobs']
    .map(async table=>(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results));
  const before=await snapshot();
  const first=await read({...range,limit:1});
  assert.equal(first.totalChecks,3);
  assert.equal(first.nextOffset,1);
  assert.equal(first.items[0].slotId,open.items[0].slotId);
  const next={...range,limit:1,offset:first.nextOffset};
  const second=await read(next);
  assert.equal(second.nextOffset,2);
  const suppressed=await read({...next,offset:second.nextOffset});
  assert.equal(suppressed.items[0].attempts[0].status,503);
  assert.equal(suppressed.items[0].attempts[0].timeoutRecorded,false);
  assert.deepEqual(suppressed.items[0].observed,[],'maintenance preserves the attempt outside the denominator');
  assert.equal(suppressed.nextOffset,null);
  assert.equal(first.incidents.items.length,1,'suppressed failure did not open another incident');
  assert.equal(second.items[0].attempts[0].status,200);
  assert.equal(second.items[0].result,'passing');
  const recovery=second.items[0],cutoff=recovery.attempts[0].completedAt;
  assert.ok(cutoff>recovery.dueAt);
  assert.equal(recovery.observed[0].startsAt,recovery.completedAt);
  const gap=await read({id,from:open.items[0].expiresAt,to:cutoff});
  assert.equal(gap.items[0].slotId,recovery.slotId);
  assert.equal(gap.items[0].result,'unknown');
  assert.deepEqual(gap.items[0].attempts,[],'the 200 at the exclusive end is outside this window');
  assert.equal(gap.availability.unknownMs,cutoff-gap.from);
  assert.equal(gap.availability.uptimePercent,null);
  assert.deepEqual(second.availability,first.availability);
  const a=first.availability;
  assert.ok(a.pausedMs>0&&a.maintenanceMs>0&&a.upMs>0&&a.notPassingMs>0&&a.unknownMs>0);
  assert.equal(a.observedMs+a.pausedMs+a.maintenanceMs+a.unknownMs,to-from);
  assert.deepEqual(first.exclusions.map(e=>e.kind),['maintenance','paused']);
  const [incident]=first.incidents.items;
  assert.equal(incident.triggerId,trigger.triggerId);
  assert.ok(incident.recoveryId&&incident.endedAt>during);
  const overlap=await read({id,from:during,to:incident.endedAt});
  assert.equal(overlap.incidents.items[0].startedBeforeWindow,true);
  assert.equal(overlap.incidents.items[0].overlapFrom,during);
  assert.equal(overlap.items[0].observed[0].startsAt,during);
  assert.equal(overlap.items[0].observed[0].endsAt,open.items[0].expiresAt);
  assert.equal(overlap.gaps[0].expired.slotId,open.items[0].slotId);
  assert.equal(overlap.gaps[0].startsAt,open.items[0].expiresAt);
  assert.ok(overlap.availability.unknownMs>0,'expired failure cannot cover the wait for recovery');
  assert.equal((await read({id,from:incident.endedAt,to})).incidents.items.length,0);
  assert.equal((await read({id,from,to:trigger.startedAt})).incidents.items.length,0);
  assert.equal((await read({id})).items.length,3,'recent history is still available');
  const newest=await read({id,limit:1});
  assert.equal(newest.items.length,1);
  assert.equal(newest.items[0].observation.status,503);
  const older={id,limit:1,cursor:newest.nextCursor};
  const recovered=await read(older);
  assert.equal(recovered.items[0].id,recovery.slotId);
  const oldest=await read({...older,cursor:recovered.nextCursor});
  assert.equal(oldest.items[0].id,open.items[0].slotId);
  assert.equal(oldest.nextCursor,null);
  assert.equal(errorCode(await call({...range,cursor:newest.nextCursor})),'invalid_arguments');
  const empty=await read({id,from:0,to:1000});
  assert.deepEqual(empty.items,[]);
  assert.deepEqual(empty.incidents.items,[]);
  assert.deepEqual(empty.gaps,[{startsAt:0,endsAt:1000,expired:null}]);
  assert.equal(empty.availability.unknownMs,1000);
  assert.equal(empty.availability.uptimePercent,null);
  assert.ok(!JSON.stringify(first).includes(foreign.incident.id));
  assert.doesNotMatch(JSON.stringify(first),/example\.test|destination|handoff|transport|webhook|snapshot/i);
  // A dry run over an old service's outages reaches nobody, even with a contact ready to be told.
  const desk=await http.json('/api/notifications/destinations',{name:'Desk',enabled:true,kind:'webhook',url:'https://desk.example.com/hook'});
  const event=(start,end,alertedAt)=>({address:definition.url,from:start,to:end,alertedAt});
  const dry=(await c.tool('uptime.dry_runs.run',{from:from-7200000,to,service:'Old monitor',
   events:[event(from-3600000,from-3300000,from-3400000),event(trigger.startedAt,incident.endedAt,trigger.startedAt)]})).result.structuredContent;
  assert.deepEqual([dry.cases,dry.basis],[3,'replay']);
  assert.deepEqual(dry.examples.map(e=>[e.better,/^(Would have alerted .* \(Desk\)|Opened an incident.*; today's alert rules would have alerted .* \(Desk\)|Opened an incident.*, but no alert: nobody could be told before (it was over|the end of the period): Desk)/.exec(e.new)?.[0].slice(0,18),...(e.better==='old'?[/no alert/.test(e.new)]:[])]),
   Math.ceil(trigger.startedAt/60000)*60000<=incident.endedAt?[[null,'Opened an incident'],['new','Would have alerted'],['same','Opened an incident']]
    :[['old','Opened an incident',true],[null,'Opened an incident'],['new','Would have alerted']],
   'the other monitor\'s own incident, one replayed outage, and one from the record, which may end before the full minute that sends its alert');
  assert.match(await (await http.send(new URL(dry.url).pathname)).text(),/Every case \(3\)/);
  // An outage with only its last seconds after the minute that sends the alert: nobody can tell, and it counts as no alert.
  const rehearse=async(...events)=>(await c.tool('uptime.dry_runs.run',{from:from-7200000,to:from-60000,service:'Old monitor',events})).result.structuredContent;
  const early=Math.floor(from/60000)*60000-3600000;
  const between=await rehearse(event(early+20000,early+75000,early+25000));
  assert.match(between.headline,/on 0 of the 1 outage .* on 1 nobody can tell from this record/);
  assert.deepEqual(between.examples.map(e=>[e.new.slice(0,15),e.better]),[['Cannot be told:',null]]);
  // This check is off. Alone it is taken as switched on; beside one that runs it counts as silent.
  const long=event(early,early+600000,early+30000);
  assert.match((await rehearse(long)).headline,/once its checks are switched on, Uptime would have alerted on 1 of the 1 outage .* One outage is too few to choose a service by\.$/);
  const beside=await rehearse(long,{monitorId:foreign.observedMonitor.id,from:early,to:early+600000});
  assert.doesNotMatch(beside.headline,/switched on/);
  assert.match(beside.examples.find(e=>e.new.includes('off today')).new,/^No alert: this check is off today\. If it were on: Would have alerted /);
  // A long outage and one of a second. An old service that told nobody is worse or no better; without that knowledge nobody is judged.
  const judged=async alertedAt=>(await rehearse(event(early,early+600000,alertedAt),event(early+1200000,early+1201000,alertedAt))).examples.map(e=>[e.at===new Date(early).toISOString(),e.better]).sort();
  assert.deepEqual(await judged(null),[[false,'same'],[true,'new']]);
  assert.deepEqual(await judged(undefined),[[false,null],[true,null]]);
  // An old check counts more as down than no answer. This one has no rule for slow answers or for text.
  const found=async failures=>(await rehearse({...long,failures})).examples[0].new;
  assert.match(await found(['content']),/^No alert: this check does not look at what the page says$/);
  assert.match(await found(['no_answer','slow']),/^Cannot be told: .* If it did not answer: Would have alerted .* If it was only slow: No alert: /);
  // The old service noticed late: an outage too short to alert as recorded may have been long enough.
  const late=async startLagMs=>(await rehearse({...event(early+600000,early+601000,early+600000),startLagMs})).examples[0].new;
  // A check can fall inside that second and open an incident; it is over before an alert leaves.
  assert.match(await late(0),/^(No alert|Seen, but no alert|Would have opened an incident .*, but no alert): /);
  assert.match(await late(600000),/^Cannot be told: the outage can have begun up to 10 min before its recorded start/);
  const twice=await rehearse(long,long,event(early+600000,early+900000,early+610000));
  assert.deepEqual([twice.cases,twice.examples.map(e=>e.note).filter(note=>/Listed 2 times, counted once\.|One incident with case 1\./.test(note)).length],[2,2]);
  assert.deepEqual(await snapshot(),before);
  const native=await http.json('/api/v1/monitors/'+id+'/uptime?'+new URLSearchParams({from,to,timeZone:'UTC'}));
  assert.deepEqual(a,native.availability);
  const stale=await read({id,from:open.items[0].expiresAt,to:open.items[0].expiresAt+1});
  assert.equal(stale.availability.unknownMs,1);
  assert.equal(stale.gaps[0].expired.slotId,open.items[0].slotId);
  assert.equal(stale.incidents.items[0].startedBeforeWindow,true);
  for(const args of [{id,from},{id,to},{...range,limit:0},{...range,from:0},{...range,to:from},{...range,to:Date.now()+60000}]){
   assert.ok(['invalid_range','invalid_arguments'].includes(errorCode(await call(args))));
  }
  for(const other of [foreign.observedMonitor.id,'missing'])assert.equal(errorCode(await call({...range,id:other})),'not_found');
  const blocked=autonomousPolicy();blocked.rules.unshift({id:'deny',class:'standard',do:'blocked'});
  await c.adopt(blocked);
  assert.equal(errorCode(await call(next)),'policy_blocked');
  await c.adopt(autonomousPolicy(),{paused:true});
  assert.equal(errorCode(await call(next)),'agents_paused');
  await c.adopt(autonomousPolicy());
  await change({enabled:false,tags:[]});
  assert.equal(errorCode(await call(next)),'not_found','losing the selected tag closes later pages');
  assert.equal(errorCode(await call(older)),'not_found');
  await change({enabled:false,tags:['checkout']});
  assert.equal((await read(next)).items[0].slotId,recovery.slotId);
  await http.json('/api/credentials/'+credential.id,undefined,{method:'DELETE'});
  const revoked=await call(next);
  assert.equal(revoked.status,401);
  assert.equal(revoked.result?.structuredContent,undefined);
  const page=async run=>(await http.send(new URL(run.url).pathname)).status;
  assert.equal(await page(dry),200);
  await http.json('/api/notifications/destinations/'+desk.id,undefined,{method:'DELETE'});
  assert.equal(await page(dry),404,'a dry run that names a contact is erased with the contact');
  console.log('PASS MCP checkout window, expired coverage, late 200, incident boundaries, read selection, policy, Stop and revocation');
 }finally{await target.close()}
});

// The same read doors after moving a monitor into a fresh installation.
await import('./portable-incidents.mjs');
