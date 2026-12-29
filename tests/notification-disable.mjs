// NOTIFY-001 / DRILL-001. Run after build:app. For the upgrade and code
// return, pass a directory whose dist/ was built from unmodified 0.5.114.
// With no argument, every restart uses the current build.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {runRunner} from '../runners/src/private-runner.mjs';
import {proveAlertPresentation} from './alert-presentation-support.mjs';
import {startLocalWorker} from './mail-provider-fixture.mjs';
import {fixture} from './resilience/support.mjs';

async function journey(route,previous,delayed=false){
 const sent=[],lookups=[],unexpected=[];
 const receiver='queue.example.com',duty='duty.example.com';
 const relay='https://relay.example.test/mail';
 let interrupted;
 // Both transports must cross their real grant. Only DNS and receivers are local edges.
 const outbound=async request=>{
  const url=new URL(request.url);
  if(delayed&&request.url===relay){
   if((await request.json()).to!=='delay@example.test')return Response.json({},{status:202});
   sent.push({via:'relay'});
   return new Response(null,{status:429,headers:{'Retry-After':'120'}});
  }
  if(url.hostname==='api.sendgrid.com'){
   const body=await request.json();
   if(body.subject==='Uptime runner contact is stale')assert.deepEqual(body.personalizations[0].to,[{email:f.bindings.OWNER_EMAIL}]);
   sent.push({via:'email',id:body.custom_args.rer_delivery_id});
   return new Response(null,{status:202});
  }
  if(url.hostname==='cloudflare-dns.com'&&[receiver,duty].includes(url.searchParams.get('name'))){
   lookups.push(url.searchParams.get('name'));
   const v4=url.searchParams.get('type')==='A';
   return Response.json({Status:0,Answer:[{type:v4?1:28,data:v4?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
  }
  if(![receiver,duty].includes(url.hostname))unexpected.push('worker');
  sent.push({via:'worker',id:request.headers.get('webhook-id')});
  return new Response('ok');
 };
 const f=await fixture(delayed?{MAIL_PROVIDER:'rer',MAIL_API_KEY:randomUUID(),MAIL_RELAY_URL:relay}
  :{MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:randomUUID()},outbound);
 let worker=f.worker;
 const restart=async(hosted=false,root=process.cwd(),extra={})=>{
  await worker.dispose();
  const bindings={...f.bindings,...(hosted?{UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:'https://uptime.example.test'}:{}),...extra};
  worker=await startLocalWorker({root,port:Number(new URL(f.origin).port),persist:f.directory,bindings,outboundService:outbound});
 };
 const call=async(path,body,method)=>{const response=await f.request(path,{body,method});assert.ok(response.status>=200&&response.status<300,`${path} returned ${response.status}`);return response.data};
 const notes=()=>call('/api/notifications'),contacts='/api/notifications/destinations';
 const edit=(d,enabled)=>call(contacts+'/'+d.id,{name:d.name,enabled},'PATCH');
 const queue=async(d,action='drill')=>(await call(contacts+'/'+d.id+'/'+action,{})).deliveryId;
 const poll=async body=>{const response=await f.request('/api/runner/notifications',{body,runner:f.first});assert.equal(response.status,200);return response.data};
 const reserve=async id=>{
  const reservation=randomUUID(),claim=await poll({operation:'claim',id,reservation});
  assert.ok(claim);
  return async()=>assert.equal(await poll({operation:'releaseUnstarted',id,claim,reservation}),true);
 };
 const run=()=>runRunner({origin:f.origin,key:f.first.key,runnerId:f.first.runnerId,once:true,localReview:true,transport:{async send(wire,start){
  if(![receiver,duty].includes(new URL(wire.url).hostname))unexpected.push('runner');
  await start();
  const id=wire.headers['webhook-id'];sent.push({via:'runner',id});
  if(interrupted?.id===id){
   interrupted.link=JSON.parse(wire.body).drill.confirmUrl;
   await edit(interrupted.destination,false);
   return {status:500,body:'',headers:{}};
  }
  return {status:200,body:'ok',headers:{}};
 }}});
 const tick=async()=>assert.equal((await (await worker.getWorker()).scheduled({scheduledTime:new Date(),cron:'* * * * *'})).outcome,'ok');
 const visit=async()=>{
  await restart(route==='worker');
  if(route==='worker'){await tick();await tick();await restart()}else{await run();await run()}
 };
 const row=(view,id)=>view.deliveries.find(d=>d.id===id);
 const destination=(view,d)=>view.destinations.find(n=>n.id===d.id);
 try{
  if(previous)await restart(false,previous);
  if(delayed){
   // This must be the only pending work. A second job could wake the
   // dispatcher and hide a wait until the relay's Retry-After deadline.
   const address=await call(contacts,{name:'Deferred test',kind:'email',address:'delay@example.test'});
   const id=await queue(address);
   await poll({operation:'poll'});
   const refused=row(await notes(),id);
   assert.equal(refused.code,'provider_rate_limited');assert.equal(refused.attempts,1);
   await edit(address,false);await restart();
   const pending=row(await notes(),id);
   assert.equal(pending.state,'queued');assert.equal(pending.code,'destination_disabled');
   assert.equal(pending.nextTryAt,undefined);
   if(route==='runner')await run();
   else{await restart(true);await tick();await restart()}
   const view=await notes(),stopped=row(view,id);
   assert.ok(Date.now()<refused.nextTryAt);
   assert.equal(stopped.state,'rejected');assert.equal(stopped.code,'destination_disabled');
   assert.deepEqual(stopped.attemptHistory,refused.attemptHistory);
   if(route==='runner')await proveAlertPresentation({origin:f.origin,cookie:f.cookie,notes:view,mode:'refused',destinationId:address.id});
   await edit(address,true);await visit();
   assert.deepEqual(row(await notes(),id),stopped);assert.deepEqual(sent,[{via:'relay'}]);
   console.log(`${route} upgrade: first run cancelled a delayed test. Relay refusal 1, repeats 0.`);
   return;
  }
  const inbox=await call(contacts,{name:'Drill inbox',kind:'email',address:f.bindings.OWNER_EMAIL});
  const hook=await call(contacts,{name:'Drill receiver',kind:'webhook',url:'https://'+receiver+'/test'});
  const quick=await call(contacts,{name:'Switch back',kind:'email',address:'switch@example.test'});
  const returning=await call(contacts,{name:'Return after switch',kind:'webhook',url:'https://'+receiver+'/return'});
  const alarm=await call(contacts,{name:'Duty receiver',kind:'webhook',url:'https://'+duty+'/incident'});
  sent.length=0;
  // A previous send already crossed the transport boundary. Disable while the
  // receiver has the request, lose the acknowledgement and keep its real link.
  interrupted={id:await queue(hook),destination:hook};
  await run();
  const uncertain=row(await notes(),interrupted.id);
  assert.equal(uncertain.state,'uncertain');assert.equal(uncertain.attempts,1);
  assert.deepEqual(sent,[{via:'runner',id:interrupted.id}]);sent.length=0;
  await edit(hook,true);
  // Two envelopes are cached. Two more have live, unstarted reservations.
  const prepared=await queue(hook,'test'),cached=await queue(hook),held=await queue(hook);
  const late=await queue(returning,'test');
  const jobs=(await poll({operation:'poll'})).jobs;
  for(const id of [prepared,cached,held,late])assert.ok(jobs.some(j=>j.id===id));
  const release=await reserve(held),releaseLate=await reserve(late);
  const old=[prepared,await queue(inbox),await queue(hook),await queue(quick,'test'),cached];
  const unaffected=await queue(alarm,'test');
  for(const d of [hook,inbox,quick,returning])await edit(d,false);
  // An older direct request on a disabled destination is indistinguishable
  // from the backlog. Only a new request can establish that intent.
  if(previous)old.push(await queue(quick));
  const queued=await notes();
  for(const id of old)assert.equal(row(queued,id).state,previous?'queued':'rejected');
  for(const id of [held,late])assert.equal(row(queued,id).state,'sending','disable cannot recall a committed claim');
  // A scheduled failure and passing independent check must still tell the
  // enabled contact. Capture the incident before the first cold dispatch.
  const monitor=await f.monitor({runners:[f.first],canary:true,intervalMs:300000});
  const task=await f.claim(f.first);assert.equal(task.monitorId,monitor.id);
  assert.equal((await f.submit(f.first,task,[await f.evidence(task)])).status,200);
  const incident=(await call('/api/overview')).alerts;
  assert.equal(incident.length,1);
  const [trigger]=(await notes()).deliveries.filter(d=>d.event.kind==='trigger');
  assert.equal(trigger.destinationId,alarm.id);
  await restart();
  assert.equal(await poll({operation:'claim',id:cached,reservation:randomUUID()}),null,'a prior poll gives no authority after disable');
  await release();
  await edit(returning,true);await releaseLate();
  old.push(held,late); // Both claimants returned the work without a grant.
  await edit(quick,true); // No poll on this build has run yet.
  assert.equal(row(await notes(),old[3]).code,'destination_disabled');
  await visit();
  assert.deepEqual(sent.map(s=>s.id).sort(),[unaffected,trigger.id].sort(),'only the enabled test and the incident leave');
  assert.ok(sent.every(s=>s.via===route));
  assert.ok(!lookups.includes(receiver),'no DNS request for the disabled receiver');
  sent.length=0;
  const stopped=await notes();
  assert.equal(row(stopped,trigger.id).state,'accepted');
  assert.equal(row(stopped,unaffected).state,'accepted');
  for(const id of old){
   const d=row(stopped,id);
   assert.deepEqual([d.state,d.code,d.attempts],['rejected','destination_disabled',0]);
   assert.ok(d.attemptHistory.every(a=>a.started_at===null&&a.code==='destination_disabled'));
  }
  for(const id of [prepared,cached,held,late])assert.equal(row(stopped,id).attemptHistory.length,1,'the unused schedule is retained');
  assert.equal((await poll({operation:'get',id:prepared})).state,'rejected');
  const db=await worker.getD1Database('DB');
  const links=await db.prepare(`SELECT count(*) n FROM alert_drills a JOIN notification_jobs j ON j.id=a.delivery_id
   WHERE j.code='destination_disabled' AND (a.token_hash IS NOT NULL OR a.token_ciphertext IS NOT NULL)`).first();
  assert.equal(links.n,0,'unsent drills retire their confirmation material');
  assert.equal(await poll({operation:'claim',id:prepared,reservation:randomUUID()}),null,'a cached poll cannot claim a cancelled delivery');
  for(const d of [inbox,hook]){
   const drill=destination(stopped,d).latestDrill;
   assert.equal(drill.submittedAt,null);assert.equal(drill.confirmation,'not_sent');
  }
  assert.deepEqual(row(stopped,interrupted.id),uncertain);
  if(route==='runner')await proveAlertPresentation({origin:f.origin,cookie:f.cookie,notes:stopped,mode:'disabled',destinationId:inbox.id});
  const confirmation=await fetch(f.origin+'/alert-drill',{method:'POST',headers:{origin:f.origin},body:new URLSearchParams({token:new URL(interrupted.link).searchParams.get('token')})});
  assert.equal(confirmation.status,200,'a previous recipient can still confirm');
  const proof=destination(await notes(),hook).proof;
  assert.equal(proof.state,'proven');
  // Agent Pause is independent of owner requests and the stale-runner watch.
  assert.equal((await call('/agents/api/pause',{paused:true})).paused.local,true);
  // A new, direct test while disabled can leave once. Even a saved edit that
  // leaves it disabled is not another switch from enabled to disabled.
  const test=await queue(hook,'test');
  assert.ok((await poll({operation:'poll'})).jobs.some(j=>j.id===test));
  const releaseTest=await reserve(test);await releaseTest();
  const mail=await queue(inbox);
  await edit(hook,false);
  const waiting=await notes();
  for(const id of [mail,test])assert.equal(row(waiting,id).code,'test_while_disabled');
  await visit();
  assert.deepEqual(sent,[{via:'email',id:mail},{via:route,id:test}]);
  const done=await notes();
  for(const d of [hook,inbox])assert.equal(destination(done,d).enabled,false);
  for(const id of [mail,test])assert.deepEqual([row(done,id).state,row(done,id).attempts],['accepted',1]);
  for(const id of old)assert.deepEqual(row(done,id),row(stopped,id));
  assert.deepEqual((await call('/api/overview')).alerts,incident);
  sent.length=0;
  // A later switch off cancels even an explicit test of a disabled contact.
  await edit(returning,false);await edit(quick,false);
  const superseded=await queue(quick,'test');
  await edit(quick,true);await edit(quick,false);
  assert.equal(row(await notes(),superseded).code,'destination_disabled');
  // The direct owner warning is independent even when that same inbox is
  // disabled as a destination. Only the enabled contact gets a routed warning.
  await restart(true,process.cwd(),{UPTIME_RUNNER_STALE_MS:'1'});await tick();await restart();
  const watched=await notes(),warnings=watched.deliveries.filter(d=>d.event.kind==='checker_stopped');
  assert.deepEqual(warnings.map(d=>[d.destinationId,d.state]),[[alarm.id,'accepted']]);
  assert.equal(sent.length,2);assert.equal(sent[0].via,'email');assert.match(sent[0].id,/^runner-stale:/);
  assert.deepEqual(sent[1],{via:'worker',id:warnings[0].id});sent.length=0;
  // Return the code only, with the newer decisions, history and proof in place.
  await edit(hook,true);await edit(quick,true);
  for(const root of [previous,process.cwd()]){
   await restart(false,root);await run();
   const returned=await notes();
   assert.deepEqual(returned.deliveries,watched.deliveries);
   assert.deepEqual((await call('/api/overview')).alerts,incident);
   assert.deepEqual(destination(returned,hook).proof,proof);
   assert.deepEqual([inbox,hook,quick].map(d=>destination(returned,d).enabled),[false,true,true]);
   assert.equal((await call('/agents/api/state')).paused.local,true);
   assert.equal((await f.request('/api/archive')).status,200);
  }
  assert.deepEqual(sent,[]);
  assert.deepEqual(unexpected,[]);
  console.log(`${route} ${previous?'upgrade':'restart'}: ${old.length} old tests stopped, 0 sent. Unaffected test 1. Fresh email 1, webhook 1. Earlier uncertain send 1, repeats 0. Incident 1, checker warning 1, owner notice 1. Receipt retained.`);
 }finally{try{await worker.dispose()}finally{await f.close()}}
}
export async function proveDisabledQueue(previous){
 for(const route of ['runner','worker']){
  await journey(route,previous);
  if(previous)await journey(route,previous,true);
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await proveDisabledQueue(process.argv[2]&&resolve(process.argv[2]));
