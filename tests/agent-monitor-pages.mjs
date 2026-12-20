import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {hostRequest} from './auth-test-support.mjs';
import {freshFactor} from './agent-conformance/http.mjs';
import {advertisedLifetime,longBearer} from '../src/base/modules/agent-door/conformance/day-bearer.mjs';
import {autonomousPolicy,heldPolicy,seconds} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';

await withDrillInstallation(async({c,cookie,native})=>{
 const call=(verb,args,options)=>c.tool('uptime.monitors.'+verb,args,options);
 const ok=async(verb,args)=>{
  const response=await call(verb,args);
  assert.equal(response.result?.isError,false,verb+' '+errorCode(response));
  return response.result.structuredContent;
 };
 const adopted=seconds(),lifetime=await advertisedLifetime(c);
 const created=[];
 for(let i=0;i<501;i++){
  const definition={type:'http',network:'public',name:'Paused '+i,url:'https://synthetic.example.test/'+i,enabled:false};
  const response=await call('create',{definition});
  assert.equal(response.result?.isError,false,'monitor '+(i+1)+' '+errorCode(response));
  assert.equal(response.decision.disposition,'autonomous');
  const row=response.result.structuredContent;
  assert.equal(row.current.state,'Paused');
  created.push(row.id);
 }
 const listed=[];
 let cursor;
 do{
  const page=await ok('list',{limit:40,cursor});
  assert.ok(page.items.length<=40);
  listed.push(...page.items.map(row=>row.id));
  cursor=page.nextCursor;
 }while(cursor);
 assert.deepEqual(listed,created.slice().sort());
 const definitions=await c.tool('uptime.definitions.read',{limit:1,cursor:listed.at(-2)});
 assert.deepEqual(definitions.result.structuredContent.monitors.map(m=>m.id),[listed.at(-1)]);
 assert.equal(definitions.result.structuredContent.nextCursor,null);
 await freshFactor({request:fetch,origin:c.origin,cookie});
 const archive=await native('/api/archive');
 assert.deepEqual(archive.payload.tables.monitors.map(m=>m.id).sort(),listed);
 await withDrillInstallation(async receiving=>{
  await freshFactor({request:fetch,origin:receiving.origin,cookie:receiving.cookie});
  await receiving.native('/api/restore',archive);
  // Read back on a fresh connection after the large restore transaction.
  const exported=await hostRequest(receiving.origin,'/api/archive',new URL(receiving.origin).host,{cookie:receiving.cookie,connection:'close'});
  assert.equal(exported.status,200);
  const restored=(await exported.json()).payload.tables;
  assert.deepEqual(restored.monitors.map(m=>m.id).sort(),listed);
  assert.ok(restored.monitors.every(m=>JSON.parse(m.definition).enabled===false));
  // Restore preserves every immutable original and appends the receiving installation's inactive revision.
  const originals=archive.payload.tables.revisions;
  assert.deepEqual(restored.revisions.slice(0,originals.length),originals);
  const inactive=restored.revisions.slice(originals.length);
  assert.equal(inactive.length,listed.length);
  const current=new Map(restored.monitors.map(m=>[m.id,m]));
  for(const [i,row] of inactive.entries()){
   const original=originals[i],monitor=current.get(original.monitor_id);
   assert.equal(row.monitor_id,monitor.id);
   assert.equal(row.revision,original.revision+1);
   assert.equal(row.revision,monitor.revision);
   assert.equal(row.definition,original.definition);
   assert.equal(row.definition,monitor.definition);
  }
 });
 const selected=[listed[1],listed.at(-2)];
 const viewer=await native('/api/credentials',{name:'Two endpoints',scopes:['monitoring:read'],expiresAt:Date.now()+3600000,
  resources:{mode:'selection',monitorIds:selected,tags:[]}});
 const scoped=async cursor=>(await call('list',{limit:1,cursor},{token:viewer.token})).result.structuredContent;
 const first=await scoped(),last=await scoped(first.nextCursor);
 assert.deepEqual([...first.items,...last.items].map(m=>m.id),selected);
 assert.equal(last.nextCursor,null);
 assert.deepEqual((await scoped(listed.at(-3))).items.map(m=>m.id),selected.slice(1));
 await native('/api/credentials/'+viewer.credential.id,undefined,'DELETE');
 assert.equal((await call('list',{cursor:first.nextCursor},{token:viewer.token})).status,401);
 const id=created.at(-1),initial=await ok('read',{id});
 const edit={id,version:initial.revision,definition:{name:'Revised'}};
 const token=await longBearer(c,lifetime,adopted,{scope:'uptime:read'});
 assert.equal((await call('read',{id},{token})).result.structuredContent.id,id);
 assert.equal(errorCode(await call('update',edit,{token})),'insufficient_scope');
 await c.adopt(heldPolicy());
 assert.equal((await call('read',{id},{token})).status,401,'a newer policy ends the previous long bearer');
 const change=await call('update',edit);
 assert.equal(change.decision.disposition,'review');
 assert.equal(change.result.structuredContent.name,'Revised');
 const version=change.result.structuredContent.revision;
 const resume={id,version,idempotency_key:randomUUID()};
 const pending=await call('resume',resume);
 assert.equal(pending.decision.disposition,'approval');
 assert.equal((await ok('read',{id})).enabled,false);
 await c.adopt(autonomousPolicy());
 assert.equal((await call('resume',resume)).result.resultType,'input_required','a policy change cannot execute an outstanding approval');
 assert.equal((await ok('read',{id})).revision,version);
 const latest=await ok('revisions',{id,limit:1});
 assert.equal(latest.items[0].definition.name,'Revised');
 const next={id,limit:1,cursor:latest.nextCursor};
 assert.equal((await ok('revisions',next)).items[0].definition.name,initial.name);
 await c.adopt(autonomousPolicy(),{revoked:{agents:[],consents:[c.consent]}});
 assert.equal((await call('list',{cursor:listed[0]})).status,401);
 assert.equal((await call('revisions',next)).status,401);
 assert.equal((await call('resume',{id,version})).status,401);
 console.log('PASS MCP monitor creation beyond 500, scoped inventory, inactive restore, review, approval hold and revoked consent');
},{outbound:()=>{throw Error('Unexpected network request')}});
