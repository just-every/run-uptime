import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {accessToken,autonomousPolicy,policyEnvelope,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {sessionCookie,testAuthBindings} from './auth-test-support.mjs';
import {seedTool} from './business-monitor-mcp.mjs';
import {cadenceTarget,dispatchCron,migrate,migrationPlan,minute,origin,runtime} from './cron-d1-history-fixture.mjs';
import {cleanupDirectory,runtimeDirectory} from './notify-acceptance-runtime.mjs';

export async function proveAgentCadence(){
 const directory=await runtimeDirectory();
 const {privateKey,publicKey}=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const signer={privateKey,kid:'cadence-fixture',issuer:'https://business.example.test',installationId:randomUUID()};
 const keys={[signer.kid]:await webcrypto.subtle.exportKey('jwk',publicKey)};
 const {OWNER_EMAIL:email}=testAuthBindings;
 const business=randomUUID(),sub=randomUUID(),first=Math.ceil(Date.now()/minute)*minute+minute;
 const now=first-2000;
 const signed=(type,fields)=>signJws(privateKey,signer.kid,type,{
  v:1,iss:signer.issuer,aud:origin,email,jti:randomUUID(),iat:seconds(now),exp:seconds(now)+300,...fields,
 });
 let worker;
 try{
  const bindings={MAIL_PROVIDER:'none',UPTIME_START_URL:cadenceTarget,BUSINESS_NAME:'Alder Instruments',
    RER_OWNER_CLAIM_ISSUER:signer.issuer,RER_OWNER_CLAIM_INSTALLATION_ID:signer.installationId,
    RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),
    RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:signer.issuer,audience:origin,subject:signer.installationId,keys})};
  // Cloudflare D1 counts each binding batch once on Workers Free.
  worker=await runtime('dist',directory,{queryLimit:50,cronStart:first,cronLags:[7000,7000,7000,7000],bindings});
  const db=await worker.getD1Database('DB');
  const {initial,buckets,compact}=await migrationPlan();
  await migrate(db,[...initial,...buckets,...compact]);
  const request=(url,{method='GET',headers={},body}={})=>{
   const target=new URL(url,origin);
   return worker.dispatchFetch(target.href,{method,redirect:'manual',body,
    headers:{origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.10','x-d1-meter-time':String(now),...headers}});
  };
  const post=(url,body)=>request(url,{method:'POST',body:JSON.stringify(body)});
  const claimed=await post('/auth/owner-claim',{
   token:await signed('rer-owner-claim+jwt',{installationId:signer.installationId}),displayName:'Nora Vale',returnTo:'/app',
  });
  const cookie=sessionCookie(claimed);
  const setup=await db.prepare('SELECT id FROM monitors').first();
  assert.ok(setup,'normal provisioned setup creates its own website monitor');
  const settings=await signed('rer-business-settings+jwt',{
   sub:signer.installationId,business,owner_id:sub,rev:1,values:{display_name:'Alder Instruments'},logo:null,team:null,
  });
  assert.equal((await post('/api/rer/business-settings',{settings})).status,200);
  const manager={origin,signer,person:{email,sub},business,consent:randomUUID(),agentId:'company-manager',
   now:()=>now,seq:0,revision:0,surface:{specialist:'monitoring-operator',tools:[{scope:'uptime:operate'},{scope:'uptime:read'}]}};
  const {policy}=await policyEnvelope(manager,autonomousPolicy());
  assert.equal((await post('/api/rer/agent-policy',{policy})).status,200);
  const access={resource:origin+'/mcp',access_token:await accessToken(manager)};
  const ids=[setup.id];
  for(const name of ['Storefront API','Customer portal','Public docs']){
   const {result}=await seedTool(request,access,'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{name,url:cadenceTarget}});
   assert.equal(result?.isError,false);
   ids.push(result.structuredContent.id);
  }
  const service=await worker.getWorker();
  const scheduled=[first,first+minute,first+2*minute,first+3*minute];
  for(const due of scheduled)await dispatchCron(service,due);
  for(const id of ids){
   const response=await request('/api/monitors/'+id+'/history',{headers:{cookie,'x-d1-meter-time':String(first+4*minute)}});
   assert.equal(response.status,200);
   const history=await response.json();
   assert.deepEqual(history.map(slot=>[slot.due_at,slot.status,slot.observations[0]?.outcome]),
    [first+3*minute,first+2*minute,first+minute,now].map(due=>[due,'complete','pass']),
    'setup and concurrently dispatched agent monitors persist each scheduled pass within the provider query budget');
  }
  // Upgrade this populated installation to the declared queue topology.
  // Deliver the minute twice and count real target requests and accepted slots.
  for(let index=ids.length;index<25;index++){
   const {result}=await seedTool(request,access,'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{name:'Service '+index,url:cadenceTarget}});
   assert.equal(result?.isError,false);
   ids.push(result.structuredContent.id);
  }
  await worker.dispose();
  const boundary=first+4*minute;
  let probes=0;
  worker=await runtime('dist',directory,{bindings,queueTime:boundary+2000,onProbe:()=>{probes++;return new Response('Ready')}});
  const queued=await worker.getWorker(),database=await worker.getD1Database('DB');
  const dispatch=()=>queued.scheduled({scheduledTime:new Date(boundary),cron:'* * * * *'});
  const ticks=await Promise.all([dispatch(),dispatch()]);
  assert.ok(ticks.every(tick=>tick.outcome==='ok'));
  const deadline=Date.now()+30_000;
  let completed=[];
  while(Date.now()<deadline){
   completed=(await database.prepare("SELECT DISTINCT monitor_id FROM slots WHERE status='complete' AND manual=0 AND due_at=?").bind(boundary).all()).results;
   if(completed.length===ids.length-1)break;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.deepEqual(completed.map(row=>row.monitor_id).sort(),ids.slice(1).sort(),'each manager monitor has an accepted slot at the boundary');
  assert.equal(probes,ids.length,'duplicate ticks send one real target probe per monitor including the setup monitor');
  console.log('AGENT-CADENCE passed: setup and three manager-created monitors complete concurrent minute checks.');
 }finally{await worker?.dispose();await cleanupDirectory(directory)}
}
