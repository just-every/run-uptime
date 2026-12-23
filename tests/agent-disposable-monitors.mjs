import {importDependencyIntegrity} from './import-dependency-integrity.mjs';
import {decide} from './business-monitor-approvals.mjs';
import {previousInstallation,restoredWithoutGrant} from './disposable-put-back.mjs';
import {completedExport,ownerRemoval,interruptDisposal,attachedImport,proveSharedActivity,proveNativeRevocation,interruptedApproval,importArchiveCall} from './disposable-custody-support.mjs';
import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {join} from 'node:path';
import surface from '../agent-surface.json' with {type:'json'};
import {accessToken,autonomousPolicy,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {authRequest,emailSignIn,sessionCookie,testAuthBindings} from './auth-test-support.mjs';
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
const previous=process.argv[2]==='--put-back'?await previousInstallation(process.argv[3]):null;
let worker,db,target;
let outbound=0;
async function start(installation,boot=migratedWorker){
 const local={...bindings,RER_OWNER_CLAIM_INSTALLATION_ID:installation,
  RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installation,keys})};
 const runtime=await boot({port,persist:join(directory,'worker'),bindings:local,outboundService:()=>{
  outbound++;throw Error('Unexpected outbound request');
 }});
 worker=runtime.worker;db=runtime.DB;
}
try{
 await start(installationId,previous?.migratedWorker);
 const call=authRequest(origin);
 sessionCookie(await call('/auth/owner-claim',{token:await sign('rer-owner-claim+jwt',{installationId}),displayName:'Drill owner',returnTo:'/app'}));
 // The owner decides from a session he confirmed by mail.
 const cookie=await emailSignIn(origin,{bindings,secondFactor:false});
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
 let priorArchive;
 if(previous){
  priorArchive=await http.json('/api/archive');
  assert.ok(priorArchive.payload.tables.monitors.some(m=>m.id===ordinary.id));
  await previous.upgrade(db);await worker.dispose();await start(installationId);
  assert.equal(await db.prepare('SELECT count(*) n FROM uptime_agent_disposable_monitors').first('n'),0);
  await worker.dispose();await start(installationId,previous.migratedWorker);
  for(const [path,body] of [['/api/archive',undefined],['/api/restore',priorArchive]]){
   const refused=await http.send(path,body);
   assert.equal(refused.status,400);
   assert.match((await refused.json()).error,/unclassified table/i,'even empty grant tables block the .55 product archive path');
  }
  await worker.dispose();await start(installationId);
  assert.equal((await ok('monitors.read',{id:ordinary.id})).id,ordinary.id);
 }
 const [create,dispose]=['monitors.create','monitors.dispose'];
 for(const invalid of [{enabled:true},{network:'private'},{type:'api'},{method:'POST'}]){
  assert.equal(errorCode(await invoke(create,{lifecycle:'creator_managed',definition:{...target.definition,...invalid}})),'invalid_arguments');
 }
 const refusedStart=await invoke(create,{lifecycle:'creator_managed',definition:{...target.definition,enabled:true}});
 assert.match(JSON.stringify(refusedStart),/definition\.enabled must be false or left out/,'the refusal names the argument');
 const args={lifecycle:'creator_managed',definition:{...target.definition,enabled:false},idempotency_key:randomUUID()};
 const unrelatedExport=await completedExport(http),unrelatedDigest=await unrelatedExport.download();
 const m=await ok(create,args),id=m.id;
 assert.equal(m.current.state,'Paused');assert.deepEqual(await ok(create,args),m);
 // A new check says who would hear about an outage, where it watches from and which outside page it relies on.
 for(const made of [m,ordinary]){
  assert.deepEqual([made.alerts.reaches,made.warnings],[[{id:destination.id,kind:'webhook'}],undefined]);
  assert.equal(made.watchedFrom.locations.length,1);assert.equal(made.watchedFrom.externalCheck.chosen,'this_monitor');
 }
 assert.equal((await ok('monitors.list')).items.length,2);
 assert.equal(errorCode(await invoke('monitors.update',{id:ordinary.id,version:ordinary.revision,definition:{name:m.name,disposable:true}})),'native_operation_refused');
 const changed=await ok('monitors.update',{id:ordinary.id,version:ordinary.revision,definition:{name:m.name}});
 assert.match(ownerRemoval(await invoke(dispose,{id:ordinary.id,version:changed.revision})),/not created with lifecycle/);
 assert.equal(errorCode(await invoke('privacy.erase',{id:ordinary.id,confirmation:m.name})),'native_proof_required');
 const cleanup={id,version:m.revision};
 // Even the same signed principal and the same persisted monitor/owner IDs
 // cannot use this creation grant under another installation's trust binding.
 for(const installation of [randomUUID(),installationId]){
  await worker.dispose();await start(installation);
  signer.installationId=installation;
  if(installation===installationId){await c.adopt(autonomousPolicy());assert.equal((await ok('monitors.read',{id})).id,id);continue}
  // The store stays with the installation whose policy it holds, so another one is refused before any call of its agents.
  await assert.rejects(c.adopt(autonomousPolicy()),/policy_stale/);
  const foreign=await invoke(dispose,cleanup);
  assert.notEqual(foreign.result?.isError,false,JSON.stringify(foreign.result));assert.equal(foreign.result?.structuredContent,undefined);
 }
 const archived=await http.json('/api/archive');
 if(!previous)await restoredWithoutGrant(directory,archived,id);
 assert.ok(archived.payload.tables.monitors.some(row=>row.id===id));
 assert.equal(JSON.stringify(archived).includes('creator_binding'),false);
 assert.equal(Object.hasOwn(archived.payload.tables,'uptime_agent_disposable_monitors'),false);
 assert.equal(Object.hasOwn(archived.payload.productTables,'uptime_agent_disposable_monitors'),false);
 for(const claims of [{act:{sub:randomUUID(),name:'Other manager',specialist:surface.specialist}},{consent:randomUUID()},{client_id:'other-client'}]){
  const token=await accessToken(c,claims);
  assert.equal((await invoke('monitors.read',{id},{token})).result?.structuredContent?.id,id);
  assert.match(ownerRemoval(await invoke(dispose,cleanup,{token})),/consent that created/);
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
 const heldExport=await completedExport(http),captureDigest=await heldExport.download();
 const removal={id,version:paused.revision,idempotency_key:randomUUID()};
 assert.equal(errorCode(await invoke(dispose,{id,version:paused.revision})),'disposable_in_use');
 assert.equal(await heldExport.download(),captureDigest,'owner retains the complete associated download');
 await heldExport.abort();
 const removed=await interruptDisposal({db:()=>db,c,invoke,ok,removal,restart:async()=>{await worker.dispose();await start(installationId)}});
 assert.ok(await heldExport.downloadStatus()>=400,'the associated local download is unavailable after disposal');
 assert.equal(await unrelatedExport.download(),unrelatedDigest,'unrelated completed download survives');
 await unrelatedExport.abort();
 const dangling=await invoke('monitors.update',{id:ordinary.id,version:linked.revision+1,definition:{dependencies:[id]}});
 const lateCreate=await invoke('monitors.create',{definition:{...target.definition,type:'http',network:'public',enabled:false,dependencies:[id]}});
 assert.equal(lateCreate.result?.isError,true,'ordinary creation requires the dependency target to exist');
 assert.equal(dangling.result?.isError,true,'a dependency cannot be committed after its target is removed');
 assert.equal(removed.id,id);assert.equal(removed.removed,true);assert.ok(removed.receiptId);
 assert.deepEqual(await ok(dispose,removal),removed);
 assert.equal(errorCode(await invoke(dispose,removal,{token:await accessToken(c,{consent:randomUUID()})})),'not_found');
 for(const installation of [randomUUID(),installationId]){
  await worker.dispose();await start(installation);signer.installationId=installation;
  if(installation===installationId){await c.adopt(autonomousPolicy());assert.deepEqual(await ok(dispose,removal),removed);continue}
  await assert.rejects(c.adopt(autonomousPolicy()),/policy_stale/);
  const foreign=await invoke(dispose,removal);
  assert.notEqual(foreign.result?.isError,false);assert.equal(JSON.stringify(foreign.message).includes(removed.receiptId),false,'another installation reads no receipt');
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
 assert.match(ownerRemoval(await invoke(dispose,{id:shared.id,version:edited.result.structuredContent.revision})),/edited the monitor/);
 await proveSharedActivity({definition:target.definition,http,ok,invoke,foreign:await accessToken(c,{consent:randomUUID()}),db});
 await interruptedApproval({definition:target.definition,http,c,db,invoke,ok});
 await proveNativeRevocation({definition:target.definition,http,c,invoke});
 const attachment=await ok(create,{lifecycle:'creator_managed',definition:{...target.definition,name:'Synthetic import custody'}});
 const upload=await attachedImport({http,name:attachment.name});
 const removeAttachment=()=>invoke(dispose,{id:attachment.id,version:attachment.revision});
 assert.equal(errorCode(await removeAttachment()),'disposable_in_use','unmatched upload stays in owner custody');
 await http.json('/api/business-import-settings',{enabled:true,revokedKeyIds:[]});
 const archiveCall=(action,body)=>importArchiveCall(origin,sign,installationId,action,body);
 const archiveResponse=await archiveCall('archive',{uploadId:upload.uploadId,tool:'uptimerobot',takenAt:'2026-01-01T00:00:00.000Z'});
 assert.equal(archiveResponse.status,200);
 const archivedUpload=await archiveResponse.json();
 const prepared=await upload.plan();
 assert.equal(errorCode(await removeAttachment()),'disposable_in_use','an unapplied plan retains its namespace');
 const peer=await ok(create,{lifecycle:'creator_managed',definition:{...target.definition,name:'Unrelated fixture'}});
 assert.equal((await ok(dispose,{id:peer.id,version:peer.revision})).removed,true);
 await upload.cancel(prepared.planId);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_plans WHERE id=?').bind(prepared.planId).first('n'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_uploads WHERE id=?').bind(upload.uploadId).first('n'),0);
 const restoreCheck=()=>archiveCall('restore-check',{archiveId:archivedUpload.archiveId});
 assert.equal((await (await restoreCheck()).json()).archiveId,archivedUpload.archiveId);
 assert.equal(errorCode(await removeAttachment()),'disposable_in_use','the independent archive alone retains restoration custody');
 const replannedUpload=await attachedImport({http,name:attachment.name});
 const planned=await replannedUpload.plan();
 const ownerArgs={id:attachment.id,confirmation:attachment.name};
 const proof=await http.json('/agents/native-proof',{agent_id:c.agentId,tool:'uptime.privacy.erase',arguments:ownerArgs});
 const named=autonomousPolicy();named.rules.unshift({id:'owner-erasure',class:'destructive',do:'approval',approver:['sponsor'],wait:'PT1H'});
 await c.adopt(named);
 const ownerCall={...ownerArgs,idempotency_key:randomUUID()};
 const ownerErase=()=>c.tool('uptime.privacy.erase',ownerCall,{proofReference:proof.reference});
 await decide(http,await ownerErase(),'privacy.erase','approve');
 const erased=await ownerErase();
 await c.adopt(autonomousPolicy());
 assert.equal(erased.result?.structuredContent?.erased,true,'verified owner retires the namespace through the public action');
 const ownerReceipt=erased.result.structuredContent.receipt;
 assert.deepEqual(await db.prepare("SELECT actor_kind,actor_ref FROM uptime_audit WHERE action='erase' AND subject_ref=?").bind(ownerReceipt.id).first(),{actor_kind:'feature',actor_ref:'agent:'+c.agentId});
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_plans WHERE id=?').bind(planned.planId).first('n'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_uploads WHERE id=?').bind(upload.uploadId).first('n'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_uploads WHERE id=?').bind(replannedUpload.uploadId).first('n'),0);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM ik_door_archive_chunks WHERE archive_id=?').bind(archivedUpload.archiveId).first('n'),0);
 const unavailableArchive=await restoreCheck();
 assert.equal(unavailableArchive.status,410);
 console.log('PASS public import archive survives cancellation, refuses scoped disposal and is withdrawn by the approved owner namespace erasure; unrelated custody survives');
 const retained=await ok(create,{lifecycle:'creator_managed',definition:target.definition});
 if(previous){
  const grants=await db.prepare('SELECT * FROM uptime_agent_disposable_monitors ORDER BY monitor_id').all();
  await worker.dispose();await start(installationId,previous.migratedWorker);
  assert.equal((await ok('monitors.read',{id:retained.id})).id,retained.id);
  assert.equal(errorCode(await invoke('monitors.read',{id:removal.id})),'not_found');
  assert.equal(errorCode(await invoke(dispose,removal)),'tool_not_found');
  for(const [path,body] of [['/api/archive',undefined],['/api/restore',priorArchive]]){
   const response=await http.send(path,body);
   assert.ok(response.status>=400,path+' must refuse on put-back');
   const message=await response.json();
   console.log('PUT-BACK',path,response.status,String(message.error??message.code).slice(0,140));
  }
  assert.deepEqual((await db.prepare('SELECT * FROM uptime_agent_disposable_monitors ORDER BY monitor_id').all()).results,grants.results);
  await worker.dispose();await start(installationId);
  assert.deepEqual(await ok(dispose,removal),removed);
  const rollForward=await ok(dispose,{id:retained.id,version:retained.revision});
  assert.equal(rollForward.removed,true);
  console.log('PASS populated .55 upgrade, same-D1 .55 put-back, retained grant and completed receipt on forward upgrade');
 }
 await c.adopt(autonomousPolicy(),{revoked:{agents:[],consents:[c.consent]}});
 for(const [name,args] of [[create,{lifecycle:'creator_managed',definition:target.definition}],[dispose,{id:retained.id,version:retained.revision}],[dispose,removal]]){
  assert.equal((await invoke(name,args)).status,401,'revoked consent cannot create, delete or replay');
 }
 const viewer=await accessToken(c,{consent:randomUUID(),scope:'uptime:read'});
 const inventory=(await invoke('monitors.list',{},{token:viewer})).result.structuredContent.items;
 assert.deepEqual(inventory.map(row=>row.id).sort(),[ordinary.id,...(previous?[]:[retained.id]),shared.id].sort());
 if(!previous)await importDependencyIntegrity({http,db,origin,sign,installationId,definition:target.definition,disposedId:removal.id});
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM notification_jobs').first('n'),0);
 assert.equal(allDeliveredMessages().length,messages);assert.equal(outbound,0);
 console.log('PASS signed consent revocation fences creation, owned cleanup and receipt replay; existing records survive');
}finally{await target?.close();await worker?.dispose();await cleanupDirectory(directory)}
