import assert from 'node:assert/strict';
import {join} from 'node:path';
import {availablePorts,migratedWorker,runtimeDirectory,cleanupDirectory} from './notify-acceptance-runtime.mjs';
import {signInOwner,definitionDoor} from './auth-test-support.mjs';
import {nativeHttp} from './agent-conformance/http.mjs';
import {translateSuite} from '../scripts/playwright-import/parse.mjs';

const [port,practice]=await availablePorts(2),url='http://127.0.0.1:'+practice+'/';
const directory=await runtimeDirectory();
async function installation(name,prove){
 const origin='http://127.0.0.1:'+port;
 const {worker}=await migratedWorker({port,persist:join(directory,name),bindings:{UPTIME_SYNTHETIC_PORT:String(practice)},
  outboundService:async()=>{throw Error('No outbound work expected')}});
 try{
  const cookie=await signInOwner(origin);
  return await prove({...nativeHttp({request:fetch,origin,cookie}),door:definitionDoor({origin,cookie})});
 }finally{await worker.dispose()}
}
try{
 const archive=await installation('source',async({json,send,door})=>{
  await json('/api/overview');
  const suite="import {test,expect} from '@playwright/test';\nimport fixtures from './fixtures.json';\n"+
   Array.from({length:8},(_,i)=>`test('Trip ${i}',async({page})=>{await page.goto('${url}');await expect(page).toHaveURL('/');});`).join('\n');
  const monitors=translateSuite('trips.spec.ts',suite,{network:'synthetic'});
  const file={format:'uptime.monitors',version:8,monitors};
  const plan=await door.preview(file);
  assert.equal(plan.status,200);
  assert.equal(plan.body.counts.create,8);
  const applied=await door.apply(plan.body);
  assert.equal(applied.body.job?.state,'completed');
  const saved=await json('/api/definitions/export');
  assert.ok(saved.monitors.every(m=>!m.enabled));
  assert.equal((await door.preview(saved)).body.counts.unchanged,8);
  const list=async()=> (await json('/api/overview')).monitors;
  const initial=await list(),ids=initial.map(m=>m.id);
  assert.equal(ids.length,8);
  const preview=input=>json('/api/catalog/preview',input);
  const apply=async input=>json('/api/catalog/apply',{...input,digest:(await preview(input)).digest});
  const bulk={action:'resume',monitorIds:ids};
  const capacity=await preview(bulk);
  assert.equal(capacity.quota.savedFlows,8);
  assert.equal(capacity.quota.activeFlows,5);
  assert.equal(capacity.counts.refused,3);
  await apply({...bulk,monitorIds:ids.slice(0,4)});
  const enable=m=>send('/api/monitors/'+m.id,{...m.definition,enabled:true},{method:'PATCH'});
  const raced=await Promise.all(initial.slice(4).map(enable));
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,400,400,400]);
  for(const r of raced)if(!r.ok)assert.match((await r.json()).error,/active flow limit/i);
  const current=await list(),running=current.filter(m=>m.definition.enabled),waiting=current.find(m=>!m.definition.enabled);
  assert.equal(running.length,5);
  assert.ok(current.every(m=>m.flowUsage.recordedAttempts===0));
  assert.equal((await send('/api/monitors',{...monitors[0],enabled:true})).status,400);
  const clone={action:'clone',monitorIds:[running[0].id]};
  assert.equal((await preview({...clone,enableAfterCreate:true})).counts.refused,1);
  assert.equal((await apply(clone)).created.length,1);
  const other=await json('/api/monitors',{name:'Convert',network:'synthetic',url,enabled:true});
  const conversion={...file,monitors:[{...monitors[0],name:other.definition.name}]};
  assert.equal((await door.preview(conversion)).body.counts.refused,1);
  const pause=await apply({action:'pause',monitorIds:clone.monitorIds});
  const eligible=await door.preview(conversion);
  assert.equal(eligible.body.counts.change,1);
  const converted=await door.apply(eligible.body);
  assert.equal(converted.body.job?.state,'completed');
  assert.equal((await list()).find(m=>m.id===other.id).flowUsage.active,true);
  assert.equal((await door.undo(converted.body)).body.job?.state,'undone');
  assert.equal((await enable(waiting)).status,200);
  const undo='/api/definitions/batches/'+pause.batchId+'/undo';
  assert.equal((await send(undo,{})).status,400);
  const afterUndo=await list();
  assert.equal(afterUndo.filter(m=>m.definition.enabled&&m.definition.type==='flow').length,5);
  assert.equal(afterUndo.find(m=>m.id===other.id).definition.type,'http');
  assert.equal(afterUndo.find(m=>m.id===other.id).definition.enabled,true);
  await apply({action:'pause',monitorIds:[waiting.id]});
  assert.equal((await json(undo,{})).outcomes[0].outcome,'restored');
  // Restoring the paused schedule competes with a direct activation for the last slot.
  const again=await apply({action:'pause',monitorIds:clone.monitorIds});
  const restore='/api/definitions/batches/'+again.batchId+'/undo';
  const contenders=await Promise.all([send(restore,{}),enable(waiting)]);
  assert.deepEqual(contenders.map(r=>r.status).sort(),[200,400]);
  const winner=(await list()).find(m=>[waiting.id,...clone.monitorIds].includes(m.id)&&m.definition.enabled);
  assert.equal(winner.id,contenders[0].ok?clone.monitorIds[0]:waiting.id);
  const backup=await json('/api/archive');
  assert.equal(backup.payload.tables.monitors.filter(m=>{const d=JSON.parse(m.definition);return d.type==='flow'&&d.enabled}).length,5);
  assert.equal(backup.payload.tables.slots.length,0);

  // Only one of these writes is safe. A follower cannot confirm its own outage.
  await apply({action:'pause',monitorIds:[winner.id]});
  const site='https://flow.example.test/',settings='/api/external-check';
  await json(settings,{url:'https://independent.example.org/'});
  const follower=await json('/api/monitors',{type:'flow',name:'Follower',url:site,enabled:false,
   flow:{intent:'Open home',steps:[{kind:'goto',url:site}],outcomes:[{id:'home',what:'url',value:'/'}]}});
  const [resume,replace]=await Promise.all([enable(follower),send(settings,{url:site})]);
  assert.equal(Number(resume.ok)+Number(replace.ok),1);
  assert.ok([400,409].includes((resume.ok?replace:resume).status));
  assert.equal((await list()).find(m=>m.id===follower.id).definition.enabled,resume.ok);
  assert.equal((await json(settings)).url===site,replace.ok);
  return backup;
 });
 await installation('destination',async({json,send})=>{
  await json('/api/restore',archive);
  const restored=(await json('/api/archive')).payload.tables,original=archive.payload.tables;
  assert.deepEqual(restored.revisions.slice(0,original.revisions.length),original.revisions);
  assert.equal(restored.monitors.filter(m=>JSON.parse(m.definition).type==='flow').length,9);
  assert.ok(restored.monitors.every(m=>!JSON.parse(m.definition).enabled));
  assert.equal(restored.slots.length,0);
  // The old installation's assignments are history. A paused edit can keep
  // them, but no runner in the new installation inherits authority.
  const row=restored.monitors.find(m=>JSON.parse(m.definition).type==='flow');
  const path='/api/monitors/'+row.id,prior=JSON.parse(row.definition);
  const {assignments,...draft}=prior;
  const edit=await json(path,{...draft,name:'Restored draft'},{method:'PATCH'});
  assert.deepEqual(edit.definition.assignments,assignments);
  assert.equal((await send(path,{...draft,enabled:true},{method:'PATCH'})).status,400);
  assert.equal((await send(path,{...edit.definition,enabled:true},{method:'PATCH'})).status,400);
  assert.equal((await json(path+'/revisions'))[0].definition.enabled,false);
 });
 console.log('PASS definition import, activation races, catalog clone and undo, inactive archive round-trip');
}finally{await cleanupDirectory(directory)}
