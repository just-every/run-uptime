import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {splitSql} from './migration-support.mjs';
import {authRequest,sessionCookie,testAuthBindings} from './auth-test-support.mjs';
import {cleanupDirectory,runtimeDirectory} from './notify-acceptance-runtime.mjs';
import {edgeHeaders,freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';
import {checkHeldRequests,decide} from './business-monitor-approvals.mjs';
import {managerFixture} from './business-monitor-issuer.mjs';
import {autonomousPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {isolateRoute,observeFailure,observeRecovery} from './disposable-check-recovery.mjs';
import {drillTarget} from './disposable-check-target.mjs';

test('Business app.access governs the general Uptime lifecycle at the claimed installation',async t=>{
 const origin='https://uptime-production.fernhill.workers.dev',directory=await runtimeDirectory();
 let worker,target;
 t.after(async()=>{await target?.close();await worker?.dispose();await cleanupDirectory(directory)});
 let sends=0;
 const send=(url,init={})=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},
  body:JSON.stringify({url,method:init.method??'GET',headers:{host:new URL(url).host,...Object.fromEntries(new Headers(init.headers)),...edgeHeaders},body:init.body})});
 const manager=await managerFixture(t,origin,send);
 worker=await hostedRuntime(directory,{...testAuthBindings,...manager.trust,UPTIME_LOCAL_REVIEW:'false',MAIL_PROVIDER:'none',UPTIME_ORIGIN:origin,OWNER_EMAIL:'owner@example.com'},
  ()=>{sends++;throw Error('Unexpected Uptime network traffic')});
 const db=await worker.getD1Database('DB');
 for(const file of (await readdir('migrations')).filter(name=>name.endsWith('.sql')).sort()){
  for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
 }
 const native=authRequest(origin,send);
 const cookie=sessionCookie(await native('/auth/owner-claim',{token:manager.ownerClaim,displayName:'Fixture owner',returnTo:'/app'}));
 await freshFactor({request:send,origin,cookie});
 const verified=await manager.call('app.verify_owner',{app:'uptime'});
 assert.equal(verified.app?.owner.claimed,true,'platform must verify the real seed');
 assert.ok(manager.delivered.some(([path,status])=>path==='/api/rer/business-settings'&&status===200));
 const http=nativeHttp({request:send,origin,cookie}),beforeMail=allDeliveredMessages().length;
 target=await drillTarget(http,directory);
 await http.json('/api/notifications/destinations',{kind:'webhook',name:'Ordinary route',url:'https://sink.example.com/events',enabled:true});
 const policy=mode=>({...autonomousPolicy(),rules:[{id:'cleanup-risk',class:'destructive',...mode},{id:'ordinary',class:'*',do:'autonomous'}]});
 await manager.policy(policy({do:'blocked'}));
 assert.ok(manager.delivered.some(([path,status])=>path==='/api/rer/agent-policy'&&status===200),'signed company policy delivered to Uptime');
 const grant=await manager.access();assert.equal(grant.resource,origin+'/mcp');assert.ok(grant.access_token);
 const invoke=async(name,args,access=grant,meta)=>{
  const response=await send(access.resource,{method:'POST',headers:{authorization:'Bearer '+access.access_token,accept:'application/json, text/event-stream',
   'content-type':'application/json','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:'uptime.'+name,arguments:args,...(meta&&{_meta:meta})}})});
  const message=await response.json();return {result:message.result,message,status:response.status};
 };
 const mutate=(name,args,access)=>invoke(name,{idempotency_key:randomUUID(),...args},access);
 const ok=async(name,args)=>{
  const read=/\.(read|history|list)$/.test(name);
  const answer=await (read?invoke:mutate)(name,args);
  assert.equal(answer.result?.isError,false,name+' '+errorCode(answer));
  return answer.result.structuredContent;
 };
 const owned={lifecycle:'creator_managed',definition:target.definition};
 assert.equal(errorCode(await mutate('monitors.create',owned)),'policy_blocked');
 const ordinary=await ok('monitors.create',{definition:{...target.definition,type:'http',enabled:false}});
 await manager.policy(autonomousPolicy());
 const narrow=await manager.access(['uptime:read']);
 assert.equal(errorCode(await mutate('monitors.create',owned,narrow)),'insufficient_scope');
 const m=await ok('monitors.create',owned),{id}=m;
 assert.equal(m.current.state,'Paused');
 assert.equal(errorCode(await mutate('monitors.dispose',{id:ordinary.id,version:ordinary.revision})),'not_found');
 await isolateRoute(ok,id);
 const running=await ok('monitors.resume',{id,version:m.revision});
 const open=await observeFailure(ok,target,id);await observeRecovery(ok,target,id,open);
 const paused=await ok('monitors.pause',{id,version:running.revision}),cleanup={id,version:paused.revision,idempotency_key:randomUUID()};
 const renewed=await manager.access();
 assert.notEqual(renewed.consent_id,grant.consent_id);
 assert.equal(errorCode(await mutate('monitors.dispose',cleanup,renewed)),'not_found');
 await manager.policy(policy({do:'blocked'}));
 assert.equal(errorCode(await mutate('monitors.dispose',cleanup)),'policy_blocked');
 assert.equal(errorCode(await mutate('privacy.erase',{id:ordinary.id,confirmation:ordinary.name})),'policy_blocked');
 await manager.policy(autonomousPolicy());
 assert.equal(errorCode(await mutate('privacy.erase',{id:ordinary.id,confirmation:ordinary.name})),'native_proof_required');
 await checkHeldRequests({manager,policy,http,mutate,invoke,ok,ordinary,owned,cleanup});
 await manager.policy(autonomousPolicy());
 const linked=await ok('monitors.update',{id:ordinary.id,version:ordinary.revision,definition:{dependencies:[id]}});
 assert.equal(errorCode(await mutate('monitors.dispose',cleanup)),'revision_conflict');
 await ok('monitors.update',{id:ordinary.id,version:linked.revision,definition:{dependencies:[]}});
 await manager.policy(policy({do:'approval',approver:['sponsor'],wait:'PT1H'}));
 const held=await mutate('monitors.dispose',cleanup);
 assert.equal((await ok('monitors.read',{id})).current.state,'Paused');
 await decide(http,held,'monitors.dispose','approve');
 const removed=await ok('monitors.dispose',cleanup);
 assert.ok(removed.removed&&removed.receiptId);assert.deepEqual(await ok('monitors.dispose',cleanup),removed);
 assert.equal(errorCode(await invoke('monitors.read',{id})),'not_found');
 assert.deepEqual((await ok('monitors.list',{})).items.map(row=>row.id),[ordinary.id]);
 assert.equal((await ok('routes.read',{id:ordinary.id})).readyCount,1);
 await manager.policy(autonomousPolicy());
 const shared=await ok('monitors.create',owned);
 const edited=await mutate('monitors.update',{id:shared.id,version:shared.revision,definition:{name:'Second consent maintains this check'}},renewed);
 assert.equal(edited.result?.isError,false);
 assert.equal(errorCode(await mutate('monitors.dispose',{id:shared.id,version:edited.result.structuredContent.revision})),'revision_conflict');
 assert.equal((await ok('monitors.read',{id:shared.id})).name,'Second consent maintains this check');
 const outstanding=await ok('monitors.create',owned);
 await manager.revoke();
 const refused=await manager.access();assert.equal(refused.access_token,undefined);assert.equal(refused.status,401);
 // Observe the issuer/seed boundary without requiring an old bearer to remain
 // usable if the issuer later starts delivering executor revocations to seeds.
 const retained=await mutate('monitors.dispose',{id:outstanding.id,version:outstanding.revision});
 if(retained.result?.structuredContent?.removed){
  assert.equal(errorCode(await invoke('monitors.read',{id:outstanding.id})),'not_found');
  t.diagnostic('Standing disconnect denied new app.access; an outstanding five-minute bearer remained usable at Uptime.');
 }else{
  assert.ok(retained.status===401||['consent_revoked','agents_paused','policy_blocked'].includes(errorCode(retained)));
  t.diagnostic('Standing disconnect denied new app.access and Uptime refused the existing bearer.');
 }
 assert.equal((await db.prepare('SELECT count(*) n FROM notification_jobs').first()).n,0);
 assert.equal(allDeliveredMessages().length,beforeMail);assert.equal(sends,0);
});
