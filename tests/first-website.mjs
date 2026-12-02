// Exercise the emitted hosted Worker with migrated local D1. Bootstrap is the
// real owner sign-in. No provider or target is needed to schedule a monitor.
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings,deliveredLink} from './auth-test-support.mjs';
import {splitSql} from './migration-support.mjs';

const origin='https://juniper-ledger.example.test',website='https://www.iana.org/';
const longHost='a'.repeat(60)+'.'+'b'.repeat(55)+'.net';
assert.equal(longHost.length,120);
const cases=[
 {name:'owner claims before readiness',site:website,claimFirst:true},
 {name:'External check refusal keeps its private query out of setup',site:'https://status.example.test',customCanary:'https://status.example.test/ping?key=fixture',problem:/same site/i},
 {site:website,claimedUpgrade:true}, {editEmail:true}, {site:website,ownerEmail:'owner@bücher.test'},
 {site:'https://example.net/status?api_key=fixture',problem:/credential/i},
 {site:website}, {site:'https://example.com'}, {site:'https://unreachable.invalid'},
 {site:'https://'+longHost,problem:/100 characters max/},
 {site:origin,problem:/cannot monitor itself/}, {site:'https://127.0.0.1',problem:/forbidden/},
 {site:'https://example.org',problem:/same site as this monitor/}, {}, {site:website,upgrade:true},
];
// A DNS refusal is a result of a scheduled check, independent of readiness.
async function unreachableNetwork(request){
 const url=new URL(request.url);
 if(url.hostname==='example.org')return new Response('Independent check ready');
 assert.equal(url.hostname,'cloudflare-dns.com');
 if(url.searchParams.get('name')==='unreachable.invalid')return Response.json({Status:3});
 assert.equal(url.searchParams.get('name'),'example.org');
 const ipv4=url.searchParams.get('type')==='A';
 return Response.json({Status:0,Answer:[{type:ipv4?1:28,data:ipv4?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
}
const migrations=(await readdir('migrations')).filter(file=>file.endsWith('.sql')).sort();
for(const scenario of cases)await test(scenario.name??(
 scenario.claimedUpgrade?'upgrade of a claimed empty installation':
 scenario.editEmail?'type a website while updating the sign-in address':
 scenario.ownerEmail?'unavailable email destination':
 scenario.upgrade?'upgrade of a paused monitor':scenario.site?new URL(scenario.site).hostname:'website omitted'
),async()=>{
 const {site,problem,upgrade,claimedUpgrade,editEmail,ownerEmail,claimFirst,customCanary}=scenario;
 const directory=await mkdtemp(join(tmpdir(),'uptime-first-website-'));
 const bindings={...testAuthBindings,UPTIME_ORIGIN:origin,UPTIME_LOCAL_REVIEW:'false',MAIL_PROVIDER:'none'};
 if(site)bindings.UPTIME_START_URL=site;
 if(ownerEmail)bindings.OWNER_EMAIL=ownerEmail;
 let outbound;
 if(editEmail){
  bindings.MAIL_PROVIDER='sendgrid';bindings.SENDGRID_API_KEY='fixture';
  outbound=async request=>{assert.equal(new URL(request.url).hostname,'api.sendgrid.com');return new Response(null,{status:202})};
 }else if(site==='https://unreachable.invalid')outbound=unreachableNetwork;
 const worker=await hostedRuntime(directory,bindings,outbound);
 try{
  const db=await worker.getD1Database('DB');
  const apply=async file=>{
   for(const statement of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(statement).run();
  };
  for(const file of migrations){
   if(file==='0102_first_website.sql'&&upgrade){
    // Populate via the previous schema before the decision table exists.
    await db.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)')
     .bind('existing',2,JSON.stringify({name:'Existing',url:'https://existing.example.test',enabled:false}),123,'{}').run();
   }
   if(file==='0102_first_website.sql'&&claimedUpgrade){
    await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('original',?,'Existing owner','owner','active',1)").bind(testAuthBindings.OWNER_EMAIL).run();
    await db.prepare("INSERT INTO oa_bootstrap VALUES(1,'original',1)").run();
   }
   await apply(file);
  }
  if(customCanary)await db.prepare('UPDATE external_check SET url=? WHERE id=1').bind(customCanary).run();
  let cookie;
  const call=(path,body)=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',body:JSON.stringify({
   url:origin+path,method:body===undefined?'GET':'POST',headers:{host:new URL(origin).host,origin,'cf-connecting-ip':'192.0.2.1',
    'content-type':typeof body==='string'?'application/x-www-form-urlencoded':'application/json',...(cookie?{cookie}:{})},
   ...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)}),
  })});
  const monitors=async()=>(await db.prepare('SELECT id,definition FROM monitors').all()).results.map(row=>({id:row.id,...JSON.parse(row.definition)}));
  const decision=()=>db.prepare('SELECT added,decided_at FROM uptime_first_website').first();
  assert.equal((await call('/login')).status,200);
  if(!claimFirst)assert.deepEqual((await Promise.all([call('/health'),call('/health')])).map(r=>r.status),[200,200]);
  if(claimedUpgrade){
   assert.deepEqual(await monitors(),[],'upgrading a claimed installation leaves its empty monitor list alone');
   assert.equal((await decision()).added,0);
   return;
  }
  const signin=await call('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Juniper Ledger'});
  assert.equal(signin.status,303);
  cookie=signin.headers.get('set-cookie').split(';')[0];
  if(claimFirst){
   assert.equal((await call('/health')).status,200);
   const listed=await (await call('/api/notifications/destinations')).json();
   assert.deepEqual(listed.map(d=>d.address),[testAuthBindings.OWNER_EMAIL],'health binds an already-admitted owner before /setup opens');
   assert.deepEqual(JSON.parse((await db.prepare("SELECT destination_ids FROM alert_routes WHERE scope_kind='monitor'").first()).destination_ids),[listed[0].id]);
  }
  if(site==='https://example.com')assert.equal((await db.prepare('SELECT count(*) n FROM notification_destinations').first()).n,1,'owner claim set up the destination before /setup opened');
  const responses=await Promise.all([call('/health'),call('/setup'),call('/setup')]);
  assert.deepEqual(responses.map(r=>r.status),[200,200,200]);
  const page=await responses[1].text();
  if(customCanary){
   const saved=await db.prepare('SELECT problem FROM uptime_first_website').first();
   assert.ok(!saved.problem.includes(customCanary)&&!page.includes(customCanary),'the refusal and setup output withhold the private External check URL');
  }
  if(ownerEmail){
   assert.match(page,/Watching https:\/\/www.iana.org\/ every minute/);
   assert.match(page,/email alerts.*(unavailable|could not|not enabled)/i);
   assert.equal((await call('/setup','')).status,303);
   assert.deepEqual((await db.prepare('SELECT id FROM notification_destinations').all()).results,[]);
   return;
  }
  if(editEmail){
   // The sign-in link terminates at the local test mail sink.
   assert.equal((await call('/auth/magic-link',{email:testAuthBindings.OWNER_EMAIL,returnTo:'/setup'})).status,202);
   const link=await deliveredLink(call,{email:testAuthBindings.OWNER_EMAIL});
   const verified=await call('/auth/confirm',{token:link.searchParams.get('token')});
   assert.equal(verified.status,303);
   cookie=verified.headers.get('set-cookie').split(';')[0];
   const changed='new-owner@example.test';
   const saved=await call('/setup',new URLSearchParams({start_url:website,email:changed}).toString());
   assert.equal(saved.status,303);
   assert.equal((await db.prepare("SELECT email FROM oa_operators WHERE role='owner'").first()).email,changed);
   const listed=await (await call('/api/notifications/destinations')).json();
   assert.deepEqual(listed.map(d=>d.address),[testAuthBindings.OWNER_EMAIL]);
   assert.deepEqual(JSON.parse((await db.prepare("SELECT destination_ids FROM alert_routes WHERE scope_kind='monitor'").first()).destination_ids),[listed[0].id]);
   return;
  }
  if(upgrade){
   assert.deepEqual(await monitors(),[{id:'existing',name:'Existing',url:'https://existing.example.test',enabled:false}]);
   assert.equal((await decision()).added,0);
   assert.equal((await db.prepare('SELECT url FROM external_check').first()).url,'https://example.com/');
   assert.match(page,/existing monitor choices/);
   console.log('PASS upgrade preserved the paused monitor and External check');
   return;
  }
  if(problem||!site){
   assert.equal((page.match(/name="start_url"/g)??[]).length,1);
   assert.match(page,/>Your website</);
   assert.deepEqual(await monitors(),[]);
   assert.equal((await decision())?.decided_at??null,null);
   if(problem)assert.match(page,problem);
   const typed=await call('/setup',new URLSearchParams({start_url:longHost,displayName:'Proposed new name'}).toString());
   assert.equal(typed.status,400);
   assert.equal((await db.prepare("SELECT display_name FROM oa_operators WHERE role='owner'").first()).display_name,'Juniper Ledger','a refused form leaves the owner profile unchanged');
   const form=await typed.text();
   assert.ok(form.includes(`value="${longHost}"`));assert.match(form,/100 characters max/);
   assert.equal((await call('/health')).status,200);assert.equal((await call('/setup')).status,200);
   assert.equal((await decision()).decided_at,null);
   if(!site){
    const skip=await call('/setup','skip=1');
    assert.equal(skip.status,303);assert.equal((await decision()).added,0);
    assert.deepEqual(await monitors(),[]);
   }else{
    const corrected=await call('/setup','start_url=www.iana.org');
    assert.equal(corrected.status,303);assert.equal(corrected.headers.get('location'),'/app/monitors');
    assert.deepEqual((await monitors()).map(m=>[m.url,m.intervalMs,m.enabled]),[[website,60000,true]]);
   }
  }else{
   const target=new URL(site).href;
   assert.ok(page.includes(`Watching ${target} every minute`));assert.match(page,/Reachability is unknown/);
   const watched=await monitors();
   assert.deepEqual(watched.map(m=>[m.url,m.intervalMs,m.enabled,m.assignments['local-a'].canaryUrl]),[[target,60000,true,'https://example.org/']]);
   if(site==='https://example.com'){
    const first=(await (await call('/api/notifications/destinations')).json());
    assert.deepEqual(first.map(d=>d.address),[testAuthBindings.OWNER_EMAIL],'setup routes the first website to its admitted owner');
    await completeSecondFactor(origin,cookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body)));
    const other=await call('/api/notifications/destinations',{name:'Another team',kind:'email',address:'other@example.test'});
    assert.equal(other.status,201);
    const route=await db.prepare("SELECT mode,destination_ids FROM alert_routes WHERE scope_kind='monitor'").first();
    assert.equal(route.mode,'selected');assert.deepEqual(JSON.parse(route.destination_ids),[first[0].id]);
   }
   if(site==='https://unreachable.invalid'){
    const tick=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});
    assert.equal(tick.status,204);
    const history=await (await call('/api/monitors/'+watched[0].id+'/history')).json();
    assert.ok(history.some(slot=>slot.observations.some(o=>o.outcome==='target_failure')));
    const after=await call('/setup');assert.equal(after.status,200);
    assert.match(await after.text(),/Last scheduled status: (Degraded|Failing)/);
    assert.equal((await call('/health')).status,200);
   }
   assert.equal((await call('/setup','')).status,303);
   assert.equal((await decision()).added,1);
   // Remove through the owner API, then hit readiness again.
   if(site===website){
    await completeSecondFactor(origin,cookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body)));
    const removed=await call('/api/monitors/'+watched[0].id+'/erase',{name:watched[0].name});
    assert.equal(removed.status,200);
    assert.equal((await call('/health')).status,200);assert.deepEqual(await monitors(),[]);
   }
  }
  const destinations=await call('/api/notifications/destinations');
  assert.equal(destinations.status,200);
  const listed=await destinations.json();
  if(site==='https://example.com')assert.equal(listed.filter(d=>d.address==='other@example.test').length,1);
  assert.deepEqual(listed.filter(d=>site!=='https://example.com'||d.address!=='other@example.test').map(d=>[d.address,d.kind,d.enabled]),site?[[testAuthBindings.OWNER_EMAIL,'email',true]]:[]);
  if(site===website||!site){
   await db.prepare('DROP TABLE uptime_first_website').run();
   assert.equal((await call('/health')).status,503,'a missing migration remains unhealthy');
  }
  console.log(`PASS ${site?new URL(site).hostname:'omitted'}: /login, /health and signed-in /setup 200; ${problem?'refusal shown, typed input retained, correction watched':site?'one enabled one-minute monitor':'one optional box, skip retained'}`);
 }finally{await worker.dispose();await rm(directory,{recursive:true,force:true})}
});
