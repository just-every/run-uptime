import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {join} from 'node:path';
import surface from '../agent-surface.json' with {type:'json'};
import {accessToken,autonomousPolicy,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {authRequest,sessionCookie,testAuthBindings} from './auth-test-support.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';
import {freePort} from '../scripts/local-ports.mjs';
import {cleanupDirectory,migratedWorker,runtimeDirectory} from './notify-acceptance-runtime.mjs';
import {isolateRoute,observeFailure,observeRecovery,removeWhileFailing} from './disposable-check-recovery.mjs';
import {drillTarget} from './disposable-check-target.mjs';

const directory=await runtimeDirectory(),port=await freePort(),origin='http://127.0.0.1:'+port;
const {privateKey,publicKey}=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const issuer='https://business.example.test',kid='drill',installationId=randomUUID(),sub=randomUUID(),business=randomUUID();
const keys={[kid]:await webcrypto.subtle.exportKey('jwk',publicKey)},signer={issuer,kid,privateKey,installationId};
const bindings={...testAuthBindings,RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,
 RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),
 RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys})};
const email=bindings.OWNER_EMAIL,sign=(type,fields)=>signJws(privateKey,kid,type,{v:1,iss:issuer,aud:origin,email,iat:seconds(),exp:seconds()+300,jti:randomUUID(),...fields});
let worker,db,target;
let outbound=0;
async function start(installation){
 const local={...bindings,RER_OWNER_CLAIM_INSTALLATION_ID:installation,
  RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installation,keys})};
 const runtime=await migratedWorker({port,persist:join(directory,'worker'),bindings:local,outboundService:()=>{
  outbound++;throw Error('Unexpected outbound request');
 }});
 worker=runtime.worker;db=runtime.DB;
}
try{
 await start(installationId);
 const call=authRequest(origin);
 const cookie=sessionCookie(await call('/auth/owner-claim',{token:await sign('rer-owner-claim+jwt',{installationId}),displayName:'Drill owner',returnTo:'/app'}));
 const settings=await sign('rer-business-settings+jwt',{sub:installationId,business,owner_id:sub,rev:1,values:{},logo:null,team:null});
 assert.equal((await call('/api/rer/business-settings',{settings})).status,200);
 const native={request:fetch,origin,cookie},http=nativeHttp(native);
 await freshFactor(native);
 target=await drillTarget(http,directory);
 const destination=await http.json('/api/notifications/destinations',{kind:'webhook',name:'Ordinary route fixture',url:'https://sink.example.com/events',enabled:true});
 const c=createProtocol({fetch,origin,surface,signer,person:{email,cookie,sub},business,consent:randomUUID(),points:[],agentId:randomUUID(),seq:0,revision:0,listed:new Map()});
 const invoke=(name,args={},options)=>{
  const tool=surface.tools.find(t=>t.name==='uptime.'+name);
  return c.tool(tool.name,tool.readOnly?args:{idempotency_key:randomUUID(),...args},options);
 };
 const ok=async(name,args)=>{const a=await invoke(name,args);assert.equal(a.result?.isError,false,name+' '+errorCode(a));return a.result.structuredContent};
 await c.adopt(autonomousPolicy());
 const messages=allDeliveredMessages().length;
 const ordinary=await ok('monitors.create',{definition:{...target.definition,type:'http',network:'public',enabled:false}});
 const [create,dispose]=['monitors.create','monitors.dispose'];
 for(const invalid of [{enabled:true},{network:'private'},{type:'api'},{method:'POST'}]){
  assert.equal(errorCode(await invoke(create,{lifecycle:'creator_managed',definition:{...target.definition,...invalid}})),'invalid_arguments');
 }
 const args={lifecycle:'creator_managed',definition:target.definition,idempotency_key:randomUUID()};
 const m=await ok(create,args),id=m.id;
 assert.equal(m.current.state,'Paused');assert.deepEqual(await ok(create,args),m);
 assert.equal((await ok('monitors.list')).items.length,2);
 const changed=await ok('monitors.update',{id:ordinary.id,version:ordinary.revision,definition:{name:m.name,disposable:true}});
 assert.equal(errorCode(await invoke(dispose,{id:ordinary.id,version:changed.revision})),'not_found');
 assert.equal(errorCode(await invoke('privacy.erase',{id:ordinary.id,confirmation:m.name})),'native_proof_required');
 const cleanup={id,version:m.revision};
 // Even the same signed principal and the same persisted monitor/owner IDs
 // cannot use this creation grant under another installation's trust binding.
 for(const installation of [randomUUID(),installationId]){
  await worker.dispose();await start(installation);
  signer.installationId=installation;
  await c.adopt(autonomousPolicy());
  assert.equal((await ok('monitors.read',{id})).id,id);
  if(installation!==installationId)assert.equal(errorCode(await invoke(dispose,cleanup)),'not_found');
 }
 const archived=await http.json('/api/archive');
 assert.ok(archived.payload.tables.monitors.some(row=>row.id===id));
 assert.equal(JSON.stringify(archived).includes('creator_binding'),false);
 assert.equal(Object.hasOwn(archived.payload.tables,'uptime_agent_disposable_monitors'),false);
 assert.equal(Object.hasOwn(archived.payload.productTables,'uptime_agent_disposable_monitors'),false);
 for(const claims of [{act:{sub:randomUUID(),name:'Other manager',specialist:surface.specialist}},{consent:randomUUID()},{client_id:'other-client'}]){
  const token=await accessToken(c,claims);
  assert.equal((await invoke('monitors.read',{id},{token})).result?.structuredContent?.id,id);
  assert.equal(errorCode(await invoke(dispose,cleanup,{token})),'not_found');
 }
 assert.equal(errorCode(await invoke(dispose,cleanup,{token:await accessToken(c,{scope:'uptime:read'})})),'insufficient_scope');
 const blocked=autonomousPolicy();blocked.rules.unshift({id:'retain',class:'destructive',do:'blocked'});
 await c.adopt(blocked);
 assert.equal(errorCode(await invoke(dispose,cleanup)),'policy_blocked');
 await c.adopt(autonomousPolicy());
 console.log('PASS creation retry, ordinary erasure proof, relabel refusal, creator, consent, client, scope and policy');

 await isolateRoute(ok,id);
 const ordinaryRoute=await ok('routes.read',{id:ordinary.id});
 assert.deepEqual(ordinaryRoute.recipients.filter(row=>row.eligible).map(row=>row.id),[destination.id]);
 const running=await ok('monitors.resume',{id,version:m.revision});
 assert.equal(errorCode(await invoke(dispose,{id,version:running.revision})),'pause_required');
 const incident=await observeFailure(ok,target,id);
 await observeRecovery(ok,target,id,incident);
 assert.deepEqual((await db.prepare('SELECT kind FROM outbox WHERE monitor_id=? ORDER BY rowid').bind(id).all()).results.map(r=>r.kind),['trigger','recovery']);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM notification_jobs').first()).n,0);
 console.log('PASS explicit empty monitor route, ordinary ready recipient, signed scheduled failure and recovery, zero delivery jobs');

 const paused=await ok('monitors.pause',{id,version:running.revision});
 assert.equal(errorCode(await invoke(dispose,cleanup)),'revision_conflict');
 const linked=await ok('monitors.update',{id:ordinary.id,version:changed.revision,definition:{dependencies:[id]}});
 assert.equal(errorCode(await invoke(dispose,{id,version:paused.revision})),'revision_conflict');
 assert.equal((await ok('monitors.read',{id})).current.state,'Paused');
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM uptime_erasure_receipts').first()).n,0);
 await ok('monitors.update',{id:ordinary.id,version:linked.revision,definition:{dependencies:[]}});
 const removal={id,version:paused.revision,idempotency_key:randomUUID()},removed=await ok(dispose,removal);
 assert.equal(removed.id,id);assert.equal(removed.removed,true);assert.ok(removed.receiptId);
 assert.deepEqual(await ok(dispose,removal),removed);
 assert.equal(errorCode(await invoke(dispose,removal,{token:await accessToken(c,{consent:randomUUID()})})),'not_found');
 for(const installation of [randomUUID(),installationId]){
  await worker.dispose();await start(installation);signer.installationId=installation;
  await c.adopt(autonomousPolicy());
  if(installation!==installationId)assert.equal(errorCode(await invoke(dispose,removal)),'not_found');
  else assert.deepEqual(await ok(dispose,removal),removed);
 }
 await c.adopt(autonomousPolicy(),{paused:true});
 assert.equal(errorCode(await invoke(dispose,removal)),'agents_paused');
 await c.adopt(autonomousPolicy());
 assert.equal(errorCode(await invoke(dispose,{id,version:paused.revision})),'not_found');
 assert.equal(errorCode(await invoke('monitors.read',{id})),'not_found');
 assert.deepEqual((await ok('monitors.list')).items.map(r=>r.id),[ordinary.id]);
 assert.deepEqual(await ok('routes.read',{id:ordinary.id}),ordinaryRoute);
 for(const table of ['uptime_agent_disposable_monitors','uptime_agent_revisions','uptime_agent_handoffs','revisions','slots','outbox','failure_snapshots','incident_timeline']){
  assert.equal(await db.prepare('SELECT 1 FROM '+table+' WHERE monitor_id=?').bind(id).first(),null,table);
 }
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM uptime_erasure_receipts').first()).n,1);
 const after=await http.json('/api/archive');
 assert.deepEqual(after.payload.tables.monitors.map(row=>row.id),[ordinary.id]);
 assert.ok(after.payload.productTables.uptime_erasure_receipts.some(row=>row.id===removed.receiptId));
 const control=await removeWhileFailing(ok,invoke,target);
 const {payload}=await http.json('/api/archive');
 assert.equal(Object.hasOwn(payload.productTables,'uptime_agent_disposable_receipts'),false);
 assert.equal(Object.hasOwn(payload.tables,'uptime_agent_disposable_receipts'),false);
 assert.equal(JSON.stringify(payload).includes('replay_binding'),false);
 const journal=payload.productTables.uptime_erasure_receipts;
 for(const [receiptId,events] of [[removed.receiptId,2],[control.receiptId,1]]){
  const row=journal.find(receipt=>receipt.id===receiptId);
  assert.equal(JSON.parse(row.counts).outbox,events);
 }
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM notification_jobs').first()).n,0);
 assert.deepEqual(await ok('routes.read',{id:ordinary.id}),ordinaryRoute);
 assert.equal(allDeliveredMessages().length,messages);assert.equal(outbound,0);
 console.log('PASS cleanup receipt, exact replay, later read/list, removed check history, surviving ordinary monitor and route, zero sends');
 const shared=await ok(create,{lifecycle:'creator_managed',definition:target.definition});
 const edited=await invoke('monitors.update',{id:shared.id,version:shared.revision,definition:{name:'Shared check'}},{token:await accessToken(c,{consent:randomUUID()})});
 assert.equal(edited.result.isError,false);
 assert.equal(errorCode(await invoke(dispose,{id:shared.id,version:edited.result.structuredContent.revision})),'revision_conflict');
 const retained=await ok(create,{lifecycle:'creator_managed',definition:target.definition});
 await c.adopt(autonomousPolicy(),{revoked:{agents:[],consents:[c.consent]}});
 for(const [name,args] of [[create,{lifecycle:'creator_managed',definition:target.definition}],[dispose,{id:retained.id,version:retained.revision}],[dispose,removal]]){
  assert.equal((await invoke(name,args)).status,401,'revoked consent cannot create, delete or replay');
 }
 const viewer=await accessToken(c,{consent:randomUUID(),scope:'uptime:read'});
 const inventory=(await invoke('monitors.list',{},{token:viewer})).result.structuredContent.items;
 assert.deepEqual(inventory.map(row=>row.id).sort(),[ordinary.id,retained.id,shared.id].sort());
 console.log('PASS signed consent revocation fences creation, owned cleanup and receipt replay; existing records survive');
}finally{await target?.close();await worker?.dispose();await cleanupDirectory(directory)}
