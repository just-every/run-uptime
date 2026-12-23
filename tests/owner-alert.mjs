import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';
// A stranger's first alert: the deploy names the company's website and time zone, so the first health check watches it, once, from the
// Worker; finishing setup tells the owner at their sign-in address; a check fails on the real Cron path and the provider
// receives one alert for that address only. A hosted owner with no second factor may also add their own address.
// Any other address still asks for a fresh second factor. The company's own Oncall intake, named by the deploy, saves for
// the owner alone without a factor; any other URL, mode, change or person still asks. A heartbeat monitor the deploy
// declares gets its key from the factorless owner; an undeclared one still asks, and so does the declared one once a
// factor is enrolled. With no private runner the Worker judges heartbeats itself, with no request: a heartbeat goes to it
// by default, a beat reads Healthy, silence past maxAge plus grace reads Failing and mails the owner, and a paused one is
// not judged. The company's own Lamp, on the origin the deploy names, connects for the factorless owner; any
// other URL, format, change or person still asks, and so does the same Lamp once a factor is enrolled. Only DNS, the
// canary, the target and SendGrid are faked; the Oncall and Lamp destinations stay disabled and no request reaches
// either.
const directory=await mkdtemp(join(tmpdir(),'uptime-owner-alert-')),origin='https://uptime.example.test',owner=testAuthBindings.OWNER_EMAIL;
const intake='https://oncall.example.com/api/ingress/intake:uptime-test',website='https://site.example.test/';
const lampOrigin='https://lamp-page.example.com',lampIntake=`${lampOrigin}/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/${'k'.repeat(43)}`;
const mail=[];let worker;
try{
 worker=await hostedRuntime(directory,{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'synthetic-uptime-owner-alert',ONCALL_HANDOFF_URL:intake,UPTIME_DECLARED_HEARTBEATS:'Fleet heartbeat',LAMP_INTAKE_ORIGIN:lampOrigin,UPTIME_START_URL:website,UPTIME_TIME_ZONE:'Australia/Brisbane'},async request=>{
  const url=new URL(request.url);
  if(url.hostname==='api.sendgrid.com'){mail.push(await request.json());return new Response(null,{status:202})}
  if(url.origin==='https://cloudflare-dns.com')return Response.json({Status:0,Answer:[{type:url.searchParams.get('type')==='A'?1:28,data:url.searchParams.get('type')==='A'?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
  // Finishing setup moves the network canary from example.com to example.org.
  if(url.origin==='https://example.com'||url.origin==='https://example.org')return new Response('canary ready',{status:200,headers:{'content-type':'text/plain'}});
  // Most real homepages are longer than the 64 KiB a check reads; a status-only check is not failed for that.
  if(url.origin==='https://site.example.test')return new Response('<p>the company site</p>'.repeat(4500),{status:200,headers:{'content-type':'text/html'}});
  assert.equal(url.hostname,'down.example.test','only the network canary, the targets and SendGrid leave the Worker');
  return new Response('maintenance',{status:503});
 });
 const db=await worker.getD1Database('DB');
 for(const file of(await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
 const fetcher=(url,init)=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url,method:init.method,headers:{...init.headers,'cf-connecting-ip':'192.0.2.1'},...(init.body===undefined?{}:{body:init.body})})});
 const send=(method,path,body,cookie)=>fetcher(origin+path,{method,headers:{host:'uptime.example.test',origin,'content-type':'application/json',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
 const call=(path,body,cookie)=>send(body===undefined?'GET':'POST',path,body,cookie);
 const refused=async(response,why)=>{assert.equal(response.status,403,why);assert.equal((await response.json()).code,'fresh_second_factor_required',why)};
 const json=async response=>{assert.ok(response.ok,await response.clone().text());return response.json()};
 // The deploy's health check adds the website; later health checks add nothing.
 for(let run=0;run<3;run++)assert.equal((await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({url:origin+'/health',method:'GET',headers:{host:'uptime.example.test'}})})).status,200);
 const watched=(await db.prepare('SELECT definition FROM monitors').all()).results.map(row=>JSON.parse(row.definition));
 assert.deepEqual(watched.map(d=>[d.name,d.url,d.intervalMs,d.enabled,d.assignments['local-a'].runnerId]),[['site.example.test',website,60000,true,'self-00000000-0000-4000-8000-000000000019']],'one monitor watches the website every minute from the Worker');
 const bootstrap=await call('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(bootstrap.status,303,await bootstrap.clone().text());
 const cookie=bootstrap.headers.get('set-cookie').split(';')[0];
 assert.deepEqual((await json(await call('/api/access/mfa/status',undefined,cookie))).factors,[],'the owner has enrolled nothing');
 const setup=await call('/setup',{},cookie);assert.equal(setup.status,303,await setup.clone().text());assert.equal(setup.headers.get('location'),'/app/monitors');
 assert.deepEqual((await json(await call('/api/notifications/destinations',undefined,cookie))).map(d=>[d.kind,d.address,d.enabled]),[['email',owner,true]],'finishing setup alerts the owner at their sign-in address');
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM monitors').first()).n,1,'setup added no second monitor');
 // The deploy names the company's time zone: the owner's browser zone does not replace it.
 const overview=await fetcher(origin+'/api/overview',{method:'GET',headers:{host:'uptime.example.test',origin,cookie,'x-uptime-time-zone':'America/New_York'}});
 assert.equal((await json(overview)).timeZone,'Australia/Brisbane','alert times use the deploy\'s time zone');

 const other=await call('/api/notifications/destinations',{name:'Someone else',kind:'email',address:'synthetic-uptime-other@example.test'},cookie);
 assert.equal(other.status,403);assert.equal((await other.json()).code,'fresh_second_factor_required','another address still asks for a fresh second factor');
 const hook=await call('/api/notifications/destinations',{name:'Hook',kind:'webhook',url:'https://hooks.example.com/uptime'},cookie);
 assert.equal(hook.status,403,'a URL still asks for a fresh second factor');
 const own=await call('/api/notifications/destinations',{name:'Me',kind:'email',address:owner,enabled:false},cookie);
 assert.equal(own.status,201,await own.clone().text());

 const oncall=(url,{template={},...fields}={})=>({name:'Oncall handoff',kind:'webhook',enabled:false,url,webhookSigning:true,webhookTemplate:{version:1,method:'POST',mode:'oncall',template:{source:'intake:uptime-test',service:'synthetic-service',environment:'production',...template},headerNames:['authorization']},webhookHeaders:{authorization:'Bearer '+'o'.repeat(40)},...fields});
 const exempted=async()=>(await db.prepare("SELECT COUNT(*) n FROM uptime_audit WHERE action='step_up_exempt_oncall'").first()).n;
 for(const url of[intake+'/',intake+'?',intake+'?k=1',intake+'#x','http://oncall.example.com/api/ingress/intake:uptime-test','https://oncall.example.net/api/ingress/intake:uptime-test',
  'https://oncall.example.com.attacker.example/api/ingress/intake:uptime-test','https://oncall.example.com:8443/api/ingress/intake:uptime-test','https://agent@oncall.example.com/api/ingress/intake:uptime-test',
  'https://oncall.example.com/api/ingress/intake%3Auptime-test','https://oncall.example.com/api/ingress/INTAKE:uptime-test','https://oncall.example.com/api/ingress/intake:uptime-test/../intake:uptime-other',
  'https://onc\u0430ll.example.com/api/ingress/intake:uptime-test','https://hooks.example.com/uptime'])await refused(await call('/api/notifications/destinations',oncall(url),cookie),`another Oncall URL still asks: ${url}`);
 await refused(await call('/api/notifications/destinations',oncall(intake,{template:{source:'intake:uptime-other'}}),cookie),'a source naming another intake key still asks');
 await refused(await call('/api/notifications/destinations',oncall(intake,{webhookHeaders:{authorization:'Bearer short'}}),cookie),'a malformed bearer still asks');
 await refused(await call('/api/notifications/destinations',{name:'Plain hook',kind:'webhook',url:intake},cookie),'the same URL in another request format still asks');
 assert.equal(await exempted(),0,'no refusal is recorded as an exemption');
 const handoff=await call('/api/notifications/destinations',oncall(intake),cookie);
 assert.equal(handoff.status,201,await handoff.clone().text());const handoffId=(await handoff.json()).id;
 const audit=await db.prepare("SELECT actor_kind,actor_ref,subject_kind FROM uptime_audit WHERE action='step_up_exempt_oncall'").all();
 assert.deepEqual(audit.results,[{actor_kind:'operator',actor_ref:(await db.prepare("SELECT id FROM oa_operators WHERE role='owner'").first()).id,subject_kind:'destination'}],'the exemption is audited once, to the owner');
 await refused(await send('PATCH','/api/notifications/destinations/'+handoffId,{name:'Oncall handoff',enabled:false,url:intake},cookie),'re-entering its URL still asks');
 await refused(await call(`/api/notifications/destinations/${handoffId}/rotate`,{},cookie),'rotating its key still asks');
 await refused(await send('DELETE','/api/notifications/destinations/'+handoffId,undefined,cookie),'erasing it still asks');
 await refused(await call('/api/notifications/destinations',oncall('https://oncall.example.net/api/ingress/intake:uptime-test'),cookie),'a second create aimed elsewhere still asks');
 assert.equal(await exempted(),1);
 const {id}=await own.json(),patch=body=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url:`${origin}/api/notifications/destinations/${id}`,method:'PATCH',headers:{host:'uptime.example.test',origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.1',cookie},body:JSON.stringify(body)})});
 const repointed=await patch({name:'Me',enabled:true,address:'synthetic-uptime-other@example.test'});
 assert.equal(repointed.status,403);assert.equal((await repointed.json()).code,'fresh_second_factor_required','re-pointing it at another address still asks');
 assert.equal((await patch({name:'My inbox',enabled:false})).status,200,'a rename needs nothing');

 await json(await call('/api/monitors',{name:'Down service',url:'https://down.example.test/health',retries:0,confirmSlots:1,recoverSlots:1},cookie));
 for(let run=0;run<5&&!mail.length;run++){const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204)}
 assert.equal(mail.length,1,'one alert');
 assert.deepEqual(mail[0].personalizations.flatMap(p=>[...p.to,...(p.cc??[]),...(p.bcc??[])]).map(r=>r.email),[owner],'to the owner only');
 assert.match(mail[0].subject,/Down service/);
 const site=(await db.prepare("SELECT state FROM monitors WHERE json_extract(definition,'$.url')=?").bind(website).first());
 assert.equal(JSON.parse(site.state).state,'Healthy','the website\'s long homepage passes its status check');

 // The deploy declares "Fleet heartbeat": the factorless owner issues its key, audited; an undeclared one still asks.
 const heartbeat=async(name,intervalMs)=>(await json(await call('/api/monitors',{name,type:'heartbeat',intervalMs,heartbeat:{maxAgeMs:600000,graceMs:1200000}},cookie))).id;
 const fleet=await heartbeat('Fleet heartbeat'),backup=await heartbeat('Nightly backup',300000);
 const keyed=await json(await call(`/api/monitors/${fleet}/heartbeat-key`,{},cookie));
 assert.ok(keyed.token&&keyed.capabilityPath.startsWith(`/api/heartbeats/${fleet}/url/`),'the declared monitor gets its key without a second factor');
 assert.equal((await db.prepare("SELECT COUNT(*) n FROM uptime_audit WHERE action='step_up_exempt_heartbeat' AND subject_kind='monitor'").first()).n,1,'the exemption is audited');
 await refused(await call(`/api/monitors/${backup}/heartbeat-key`,{},cookie),'an undeclared heartbeat monitor still asks');

 // With no private runner, the Worker judges heartbeats itself and sends no request for them. A new heartbeat goes to
 // the Worker with no external check, and naming the Worker is accepted. A beat reads Healthy. Silence past maxAge plus
 // grace reads Failing and mails the owner. A paused heartbeat is not judged.
 const WORKER='self-00000000-0000-4000-8000-000000000019',settings={maxAgeMs:600000,graceMs:1200000};
 const stored=async id=>(await db.prepare('SELECT definition,state FROM monitors WHERE id=?').bind(id).first());
 assert.deepEqual(JSON.parse((await stored(fleet)).definition).assignments,{'local-a':{runnerId:WORKER,networkLabel:'Cloudflare Worker'}},'a new heartbeat goes to the Worker, with no external check');
 assert.equal(JSON.parse((await stored(backup)).definition).freshnessMs,900000,'a job checked every five minutes keeps its result until the next checks');
 const named=await send('PATCH',`/api/monitors/${backup}`,{name:'Nightly backup',type:'heartbeat',heartbeat:settings,assignments:{'local-a':{runnerId:WORKER}}},cookie);
 assert.equal(named.status,200,await named.clone().text());
 const judged=async id=>{
  await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1000,id).run();
  assert.equal((await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})})).status,204);
  return JSON.parse((await stored(id)).state??'null')?.state;
 };
 const beat=await call(keyed.capabilityPath);assert.equal(beat.status,200,await beat.clone().text());
 assert.equal(await judged(fleet),'Healthy','a beat inside maxAge reads Healthy');
 const evidence=JSON.parse((await db.prepare("SELECT o.evidence FROM observations o JOIN slots s ON s.id=o.slot_id WHERE s.monitor_id=? ORDER BY s.due_at DESC LIMIT 1").bind(fleet).first()).evidence);
 assert.deepEqual([evidence.runnerVersion,evidence.outcome,evidence.canary],['uptime-worker/0.1.0','pass',undefined],'the Worker judged it from the receipt, with no request');
 const alerts=mail.length;
 await db.prepare('UPDATE heartbeat_authority SET received_at=received_at-? WHERE monitor_id=?').bind(settings.maxAgeMs+settings.graceMs+60000,fleet).run();
 let state;for(let run=0;run<5&&mail.length===alerts;run++)state=await judged(fleet);
 assert.equal(state,'Failing','no beat past maxAge plus grace reads Failing');
 assert.equal(mail.length,alerts+1,'one alert');assert.match(mail.at(-1).subject,/Fleet heartbeat/);
 assert.deepEqual(mail.at(-1).personalizations.flatMap(p=>p.to).map(r=>r.email),[owner],'to the owner');
 const paused=await send('PATCH',`/api/monitors/${fleet}`,{name:'Fleet heartbeat',type:'heartbeat',heartbeat:settings,enabled:false},cookie);
 assert.equal(paused.status,200,await paused.clone().text());
 const slots=async()=>(await db.prepare('SELECT COUNT(*) n FROM slots WHERE monitor_id=?').bind(fleet).first()).n,before=await slots();
 await judged(fleet);assert.equal(await slots(),before,'a paused heartbeat is not judged');
 // Pausing and resuming keep the check-in address. The time paused is not a missed check-in: the job starts a new period.
 assert.equal((await call(keyed.capabilityPath)).status,400,'a paused heartbeat takes no call');
 const mailed=mail.length;
 assert.equal((await send('PATCH',`/api/monitors/${fleet}`,{name:'Fleet heartbeat',type:'heartbeat',heartbeat:settings,enabled:true},cookie)).status,200);
 assert.equal(await judged(fleet),'Unknown','a resumed heartbeat waits for its next call');assert.equal(mail.length,mailed,'resuming sends no alert');
 const again=await call(keyed.capabilityPath);assert.equal(again.status,200,await again.clone().text());
 assert.equal(await judged(fleet),'Healthy','the same address counts after a pause');

 // The deploy names the company's Lamp: the factorless owner connects its intake address in the default signed JSON,
 // audited; another URL, another format, and any change, rotate or erase of it still ask.
 const lamp=(url,fields={})=>({name:'Lamp',kind:'webhook',enabled:false,url,webhookTemplate:null,...fields});
 const lampExempted=async()=>(await db.prepare("SELECT COUNT(*) n FROM uptime_audit WHERE action='step_up_exempt_lamp'").first()).n;
 for(const url of[lampOrigin,lampOrigin+'/',lampIntake+'/',lampIntake+'?',lampIntake+'?k=1',lampIntake.replace(lampOrigin,'https://lamp-page.example.net'),lampIntake.replace(lampOrigin,'https://lamp-page.example.com.attacker.example'),
  lampIntake.replace(lampOrigin,'https://lamp-page.example.com:8443'),lampIntake.replace('https://','https://agent@'),`${lampOrigin}/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB`,`${lampOrigin}/api/other/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/${'k'.repeat(43)}`,
  `${lampOrigin}/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/${'k'.repeat(42)}`,'https://hooks.example.com/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/'+'k'.repeat(43)])await refused(await call('/api/notifications/destinations',lamp(url),cookie),`another URL still asks: ${url}`);
 await refused(await call('/api/notifications/destinations',lamp(lampIntake,{webhookTemplate:{version:1,method:'POST',mode:'json',template:'{}',headerNames:[]},webhookSigning:true}),cookie),'the Lamp address in a custom format still asks');
 await refused(await call('/api/notifications/destinations',{...lamp(lampIntake),kind:'slack'},cookie),'the Lamp address as another kind still asks');
 assert.equal(await lampExempted(),0,'no refusal is recorded as an exemption');
 const connected=await call('/api/notifications/destinations',lamp(lampIntake),cookie);
 assert.equal(connected.status,201,await connected.clone().text());const lampDestination=await connected.json();
 assert.ok(lampDestination.signingSecret,'the Lamp destination is signed');
 assert.deepEqual((await db.prepare("SELECT actor_kind,actor_ref,subject_kind FROM uptime_audit WHERE action='step_up_exempt_lamp'").all()).results,[{actor_kind:'operator',actor_ref:(await db.prepare("SELECT id FROM oa_operators WHERE role='owner'").first()).id,subject_kind:'destination'}],'the exemption is audited once, to the owner');
 await refused(await send('PATCH','/api/notifications/destinations/'+lampDestination.id,{name:'Lamp',enabled:false,url:lampIntake},cookie),'re-entering its URL still asks');
 await refused(await call(`/api/notifications/destinations/${lampDestination.id}/rotate`,{},cookie),'rotating its secret still asks');
 await refused(await send('DELETE','/api/notifications/destinations/'+lampDestination.id,undefined,cookie),'erasing it still asks');
 assert.equal(await lampExempted(),1);

 // A non-owner gets no exemption: once the owner holds a factor and invites an admin, the admin's identical create asks.
 await completeSecondFactor(origin,cookie,fetcher);
 const adminEmail='synthetic-uptime-oncall-admin@example.test';
 assert.equal((await call('/auth/invite',{email:adminEmail,displayName:'Synthetic Admin',role:'admin'},cookie)).status,202);
 const invitation=mail.find(m=>m.personalizations.some(p=>p.to.some(r=>r.email===adminEmail)));assert.ok(invitation,'the invitation went out');
 const token=new URL(invitation.content.find(c=>c.type==='text/plain').value.match(/https?:\/\/\S+/)[0]).searchParams.get('token');
 const confirmed=await call('/auth/confirm',{token});assert.equal(confirmed.status,303,await confirmed.clone().text());
 await refused(await call('/api/notifications/destinations',oncall(intake),confirmed.headers.get('set-cookie').split(';')[0]),'an admin creating the same Oncall destination still asks');
 await refused(await call('/api/notifications/destinations',lamp(lampIntake),confirmed.headers.get('set-cookie').split(';')[0]),'an admin connecting the same Lamp still asks');
 assert.equal(await exempted(),1);
 // Once the owner holds a factor, the declared monitor's key asks for a fresh proof as before (five minutes on).
 await db.prepare('UPDATE uptime_mfa_proofs SET verified_at=verified_at-600000').run();
 const enrolled=await call(`/api/monitors/${fleet}/heartbeat-key`,{},cookie);
 assert.equal(enrolled.status,403);const step=await enrolled.json();
 assert.deepEqual([step.code,step.stepUp.hasFactors],['fresh_second_factor_required',true],'with a factor enrolled the step-up applies');
 const lampEnrolled=await call('/api/notifications/destinations',lamp(lampIntake),cookie);
 assert.equal(lampEnrolled.status,403);const lampStep=await lampEnrolled.json();
 assert.deepEqual([lampStep.code,lampStep.stepUp.hasFactors],['fresh_second_factor_required',true],'with a factor enrolled connecting Lamp asks again');
 assert.equal(await lampExempted(),1);
 console.log('PASS the deploy\'s website is watched once from the Worker and setup alerts the owner; a factorless owner adds their own address and a failing check mails them once; other addresses and URLs still need a fresh second factor; the owner alone adds the deploy-named Oncall intake without one, audited, and every other URL, mode, change and person still asks; a factorless owner issues the deploy-declared heartbeat key, audited, while an undeclared monitor and an enrolled factor still ask; the Worker judges heartbeats itself (Healthy on a beat, Failing and one owner mail after maxAge plus grace, unjudged when paused); a factorless owner connects the deploy-named Lamp, audited, while any other URL, format, change, person or an enrolled factor still asks');
}finally{await worker?.dispose();await rm(directory,{recursive:true,force:true})}
