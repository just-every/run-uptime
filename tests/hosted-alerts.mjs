import {proveHostedProbeIdentification} from './hosted-probe-identification-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import assert from 'node:assert/strict';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import {splitSql} from './migration-support.mjs';
import {proveRelayMail} from './relay-mail-support.mjs';
import {proveOwnerOnlyMail} from './owner-only-mail-support.mjs';
import {proveUncertainSigninMail} from './signin-uncertain-mail-support.mjs';
import {proveUntakenAlarm} from './untaken-alarm-support.mjs';
import {proveRefusedMail} from './refused-mail-support.mjs';
// A hosted install with no private runner: HTTP setup -> real scheduled handler -> webhook and Slack receivers.
// Only public DNS/HTTP network edges are faked.
const directory=await mkdtemp(join(tmpdir(),'uptime-hosted-alerts-')),origin='https://uptime.example.test';
const headerSecret=randomBytes(32).toString('hex');
const received=[],mail=[];let requests=0;
const bindings={...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'synthetic-uptime-550'};
// Legacy hosted installs select SendGrid through the runtime fallback.
delete bindings.MAIL_PROVIDER;
let worker;
try{
 const outbound=async request=>{
  requests++;const url=new URL(request.url);if(url.hostname==='api.sendgrid.com'){mail.push(await request.json());return new Response(null,{status:202})}
  if(url.origin==='https://cloudflare-dns.com'){
   const name=url.searchParams.get('name'),a=url.searchParams.get('type')==='A';
   return Response.json(['gone.example.test','synthetic-uptime-401.test'].includes(name)?{Status:3}:{Status:0,Answer:[{type:a?1:28,data:a?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
  }
  if(['https://hooks.example.com','https://hooks.slack.com'].includes(url.origin)){
   received.push({origin:url.origin,url:request.url,method:request.method,headers:Object.fromEntries(request.headers),body:await request.text()});
   return new Response('ok',{status:200});
  }
  assert.ok(url.origin==='https://example.com'||url.hostname.endsWith('.example.test'),'only declared targets and receivers leave the Worker');
  if(url.hostname==='service-7.example.test')return new Response('Forbidden',{status:403});
  if(['service-0.example.test','service-1.example.test'].includes(url.hostname)&&url.pathname==='/health'){
   return new Response(null,{status:302,headers:{location:'/ready'}});
  }
  return url.hostname==='down.example.test'?new Response('maintenance',{status:503}):new Response('service ready',{status:200,headers:{'content-type':'text/plain'}});
 };
 worker=await hostedRuntime(directory,bindings,outbound);
 const db=await worker.getD1Database('DB');
 for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
 const call=(path,body,cookie,method=body===undefined?'GET':'POST')=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url:origin+path,method,headers:{host:'uptime.example.test',origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.1',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})});
 const scheduled=async()=>{const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204,await response.text())};
 const tick=async at=>assert.equal((await (await worker.getWorker()).scheduled({scheduledTime:new Date(at),cron:'* * * * *'})).outcome,'ok');
 const owner=await call('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(owner.status,303,await owner.clone().text());
 const cookie=owner.headers.get('set-cookie').split(';')[0],json=async response=>{assert.ok(response.ok,await response.clone().text());return response.json()};
 await completeSecondFactor(origin,cookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body),cookie));
 // DIAG-001: hosted DNS retains the failure with explicitly unavailable socket/route evidence.
 const dnsCreated=await call('/api/monitors',{name:'synthetic-uptime-401',type:'dns',dns:{name:'synthetic-uptime-401.test',resolvers:['cloudflare']},intervalMs:60000,retries:1,confirmSlots:1,recoverSlots:1},cookie);
 assert.equal(dnsCreated.status,201,await dnsCreated.clone().text());const dnsMonitor=await dnsCreated.json();
 await scheduled();
 // Saving starts the first hosted check asynchronously; a concurrent Cron call may find its lease already claimed.
 let dnsHistory=[];
 for(let attempt=0;attempt<100;attempt++){dnsHistory=await json(await call('/api/monitors/'+dnsMonitor.id+'/history',undefined,cookie));if(dnsHistory.some(slot=>slot.status==='complete'))break;await new Promise(resolve=>setTimeout(resolve,50))}
 assert.ok(dnsHistory.some(slot=>slot.status==='complete'&&slot.observations.some(observation=>observation.outcome==='target_failure')),'the hosted DNS failure completes through the scheduled intake');
 const retained=await call('/api/monitors/'+dnsMonitor.id+'/failure-snapshots',undefined,cookie);assert.equal(retained.status,200);
 // Both attempts of the failing check keep their own snapshot, stored together and read back one per attempt.
 const retainedItems=(await retained.json()).items,failedAttempts=dnsHistory.find(slot=>slot.status==='complete').observations.filter(o=>o.outcome==='target_failure');
 assert.equal(failedAttempts.length,2);assert.deepEqual(retainedItems.map(item=>[item.observation_id,item.attempt,item.captured_at]).sort(),failedAttempts.map(o=>[o.id,o.attempt,o.completedAt]).sort());
 const diagnostic=retainedItems[0].snapshot.diagnostics;
 assert.equal(diagnostic.category,'dns');assert.equal(diagnostic.route.reason,'hosted-transport');assert.deepEqual(diagnostic.route.hops,[]);
 for(const phase of ['dnsMs','connectMs','tlsMs','ttfbMs'])assert.equal(diagnostic.phases[phase],null);
 assert.equal((await call('/api/monitors/'+dnsMonitor.id,{...dnsMonitor.definition,enabled:false},cookie,'PATCH')).status,200);
 const webhook=await json(await call('/api/notifications/destinations',{name:'Receiver',kind:'webhook',url:'https://hooks.example.com/uptime'},cookie));
 const teamChannel=await json(await call('/api/notifications/destinations',{name:'Team channel',kind:'slack',url:'https://hooks.slack.com/services/T000/B000/XXXX'},cookie));
 const down=await json(await call('/api/monitors',{name:'Down service',url:'https://down.example.test/health',retries:0,confirmSlots:1,recoverSlots:1},cookie));
 const gone=await json(await call('/api/monitors',{name:'Lapsed domain',url:'https://gone.example.test/',retries:0,confirmSlots:1,recoverSlots:1},cookie));

 await scheduled();
 const overview=await json(await call('/api/overview',undefined,cookie)),state=id=>overview.monitors.find(m=>m.id===id).state;
 assert.equal(state(down.id).targetState,'Failing');assert.equal(state(gone.id).targetState,'Failing','a name that does not resolve is a target outage');
 const [goneCheck]=(await json(await call(`/api/monitors/${gone.id}/history`,undefined,cookie)))[0].observations;
 assert.equal(goneCheck.outcome,'target_failure');assert.equal(goneCheck.checks[0].assertion,'unresolved');assert.match(goneCheck.checks[0].reason,/NXDOMAIN/);
 // The Worker sent each trigger to both receivers in the same run, in the runner's signed and Slack formats.
 const hooks=received.filter(r=>r.origin==='https://hooks.example.com'),slack=received.filter(r=>r.origin==='https://hooks.slack.com');
 assert.equal(hooks.length,2);assert.equal(slack.length,2);
 for(const hook of hooks){
  const expected=createHmac('sha256',webhook.signingSecret).update(`${hook.headers['x-lamp-timestamp']}.${hook.body}`).digest('base64url');
  assert.equal(hook.headers['x-lamp-signature'],expected,'webhook carries the destination signature');
  const event=JSON.parse(hook.body);assert.equal(event.kind,'trigger');assert.ok([down.id,gone.id].includes(event.monitorId));
 }
 for(const message of slack)assert.ok(JSON.parse(message.body).text,'Slack incoming-webhook message');
 const notes=(await json(await call('/api/notifications',undefined,cookie)));
 assert.deepEqual(notes.deliveries.map(d=>d.state),['accepted','accepted','accepted','accepted']);
 assert.equal(notes.runnerContact.state,'Never seen','Worker checks and sends are not runner contact');

 // Model an eviction after claim: the check never returned, so only its claim remains on
 // the monitor. A later Cron invocation must still record that check in history.
 const {next_due:abandonedDue}=await db.prepare('SELECT next_due FROM monitors WHERE id=?').bind(down.id).first();
 const abandoned=`${down.id}:${down.revision}:${abandonedDue}`;
 await db.prepare(`UPDATE monitors SET next_due=next_due+60000,hosted_slot=?1,
   hosted_claim=json_object('id',?1,'revision',revision,'dueAt',next_due,'leaseUntil',?2,'missedCount',0,
    'hosted',json_object('runnerId',json_extract(definition,'$.assignments."local-a".runnerId'),
     'deliveredAt',next_due,'assignments',json_extract(definition,'$.assignments'),'cronNextDueAt',next_due+60000))
   WHERE id=?3`).bind(abandoned,Date.now()-1000,down.id).run();
 await scheduled();
 const expiredSlot=(await json(await call(`/api/monitors/${down.id}/history`,undefined,cookie))).find(slot=>slot.id===abandoned);
 assert.equal(expiredSlot?.status,'interrupted','Cron records a claimed hosted check that never returned as interrupted');
 assert.equal(expiredSlot.due_at,abandonedDue,'the interrupted check keeps its scheduled time');
 assert.equal(expiredSlot.observations.length,0,'lease expiry does not manufacture evidence');

 // Nothing is sent twice: a later run finds no queued work.
 await scheduled();assert.equal(received.length,4);

 // DRILL-001: the Worker sends the confirmation link itself, and a person who opens it confirms the drill.
 for(const id of [webhook.id,teamChannel.id])await json(await call(`/api/notifications/destinations/${id}/drill`,{},cookie));
 await scheduled();
 const drills=received.splice(4);assert.equal(drills.length,2);
 const signedDrill=drills.find(d=>d.origin==='https://hooks.example.com'),slackDrill=drills.find(d=>d.origin==='https://hooks.slack.com');
 assert.ok(JSON.parse(signedDrill.body).drill.confirmUrl.startsWith(origin+'/alert-drill?token='));
 const slackLink=/Confirm you received it: (\S+)/.exec(JSON.parse(slackDrill.body).blocks.map(block=>block.text?.text??'').join('\n'))?.[1];
 assert.ok(slackLink?.startsWith(origin+'/alert-drill?token='),'a Slack drill from the Worker carries its confirmation link');
 assert.match(await (await call(new URL(slackLink).pathname+new URL(slackLink).search)).text(),/Confirm I received this drill/);

 // Custom query requests use the same hosted claim and attempt boundary, without a private runner.
 const custom=await json(await call('/api/notifications/destinations',{name:'Custom query receiver',kind:'webhook',enabled:false,url:'https://hooks.example.com/custom?tenant=hosted-private',webhookTemplate:{version:1,method:'GET',mode:'query',template:{name:'{{monitor.name}}',kind:'{{alert.name}}'},headerNames:['X-Api-Key']},webhookHeaders:{'X-Api-Key':headerSecret}},cookie));
 await json(await call(`/api/notifications/destinations/${custom.id}/test`,{},cookie));await scheduled();
 const sent=received.at(-1);assert.equal(received.length,5);assert.equal(sent.method,'GET');assert.equal(sent.body,'');assert.equal(new URL(sent.url).searchParams.get('kind'),'Test');assert.equal(sent.headers['x-api-key'],headerSecret);assert.equal(sent.headers['x-uptime-signature-input'],'query');
 assert.equal(sent.headers['x-lamp-signature'],createHmac('sha256',custom.signingSecret).update(sent.headers['x-lamp-timestamp']+'.'+new URL(sent.url).search.slice(1)).digest('base64url'));
 const customNotes=await json(await call('/api/notifications',undefined,cookie));assert.equal(customNotes.deliveries.find(d=>d.destinationId===custom.id).status,200);assert.ok(!JSON.stringify(customNotes).includes(headerSecret));

 // Hold the console kick so only Cron can claim the new one-minute monitors.
 // The next real Cron invocation must share its outbound budget across checks,
 // ordinary email and incident mentions, leaving excess mentions unreserved.
 await db.prepare("UPDATE monitoring_watch SET at=?,outcome='running' WHERE id='console-worker-kick'").bind(Date.now()+3600000).run();
 // A clean-up statement that fails, here because another table still points at an expired session, stops neither the checks nor
 // the alerts. The Worker's row on the location list names the failing part until a later run succeeds.
 const workerRow=async()=>(await json(await call('/api/runners',undefined,cookie))).find(runner=>runner.hosted);
 const sessionColumns=(await db.prepare("SELECT name FROM pragma_table_info('oa_sessions')").all()).results.map(({name})=>name);
 const expiredSession={id:"'synthetic-expired'",token_hash:"'synthetic-expired'",expires_at:'1'};
 await db.batch([
  db.prepare(`INSERT INTO oa_sessions(${sessionColumns}) SELECT ${sessionColumns.map(name=>expiredSession[name]??name)} FROM oa_sessions LIMIT 1`),
  db.prepare('CREATE TABLE synthetic_session_reference(session_id TEXT REFERENCES oa_sessions(id))'),
  db.prepare("INSERT INTO synthetic_session_reference VALUES('synthetic-expired')"),
 ]);
 const outage=await json(await call('/api/monitors',{name:'Outage during clean-up',url:'https://down.example.test/clean-up',retries:0,confirmSlots:1,recoverSlots:1},cookie));
 const alerted=()=>received.filter(r=>r.origin==='https://hooks.example.com'&&r.method==='POST'&&JSON.parse(r.body).monitorId===outage.id).map(r=>JSON.parse(r.body).kind);
 await scheduled();
 assert.equal((await json(await call(`/api/monitors/${outage.id}/history`,undefined,cookie)))[0]?.status,'complete','checks run while a clean-up statement fails');
 assert.deepEqual(alerted(),['trigger'],'the alert goes out while a clean-up statement fails');
 assert.deepEqual((await workerRow()).housekeeping?.failed,[{part:'sessions',errorClass:'d1_constraint'}],'the location list names the failing clean-up');
 await db.prepare('DROP TABLE synthetic_session_reference').run();
 await scheduled();
 assert.equal((await workerRow()).housekeeping,undefined,'a successful clean-up clears the failure');
 assert.equal(await db.prepare("SELECT id FROM oa_sessions WHERE id='synthetic-expired'").first(),null);
 for(const monitor of [down,gone,outage]){
  assert.equal((await call('/api/monitors/'+monitor.id,{...monitor.definition,enabled:false},cookie,'PATCH')).status,200);
 }
 const services=[];for(let index=0;index<8;index++)services.push(await json(await call('/api/monitors',{name:`Service ${index}`,url:`https://service-${index}.example.test/health`},cookie)));
 // A monitor left due through an earlier tick uses the current minute and retains the gap.
 const firstTick=Math.floor(Date.now()/60000)*60000,late=services[0],lateDue=firstTick-120000;
 await db.prepare("UPDATE monitors SET next_due=? WHERE json_extract(definition,'$.name') LIKE 'Service %'").bind(firstTick).run();
 await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(lateDue,late.id).run();
 requests=0;await tick(firstTick);
 assert.ok(requests<=50,`one Cron invocation made ${requests} outbound requests`);
 const histories=await Promise.all(services.map(m=>call(`/api/monitors/${m.id}/history`,undefined,cookie).then(json)));
 const checked=histories.map(history=>history[0]);
 const latePass=checked[0].observations[0];
 assert.deepEqual(histories[0].map(slot=>slot.due_at),[firstTick],'only the current minute has an observed check');
 assert.equal(latePass.outcome,'pass');
 assert.equal(latePass.canary.outcome,'pass');
 assert.equal(checked[0].missed_count,(firstTick-lateDue)/60000,'history counts the skipped minutes beside the completed pass');
 const snapshot=await json(await call('/api/overview',undefined,cookie));
 const {availability}=snapshot.monitors.find(m=>m.id===late.id);
 const query=new URLSearchParams({period:'custom',from:String(snapshot.now-86400000),to:String(snapshot.now),timeZone:'UTC',bucket:'raw'});
 const report=await json(await call(`/api/v1/monitors/${late.id}/report?${query}`,undefined,cookie));
 assert.deepEqual({
  outcomes:checked.map(slot=>slot?.observations.at(-1)?.outcome??null), rawSamples:report.latency.statistics.count,
  overviewCountsLatePass:availability.last24h.upMs>0, reportCountsLatePass:report.availability.upMs>0,
 },{outcomes:[...Array(7).fill('pass'),'target_failure'],rawSamples:1,overviewCountsLatePass:true,reportCountsLatePass:true},
 'one tick completes all eight checks and the accepted late pass contributes to both reports');
 assert.equal(report.availability.upMs,availability.last24h.upMs);
 const self=await json(await call('/api/access/self',undefined,cookie));
 const inbox=await json(await call('/api/notifications/destinations',{name:'synthetic-uptime-551',kind:'email',address:testAuthBindings.OWNER_EMAIL,enabled:false},cookie));
 const emailJobs=[];
 for(let index=0;index<3;index++)emailJobs.push(await json(await call(`/api/notifications/destinations/${inbox.id}/test`,{},cookie)));
 const incident=(await json(await call(`/api/monitors/${down.id}/incidents`,undefined,cookie)))[0];
 await db.prepare("CREATE TRIGGER synthetic_mention_interruption BEFORE UPDATE OF outcome ON incident_mentions WHEN OLD.outcome='pending' AND NEW.outcome='submitting' BEGIN SELECT RAISE(ABORT,'synthetic-uptime-552'); END").run();
 for(let index=0;index<11;index++)assert.equal((await call(`/api/incidents/${incident.id}/comments`,{text:`synthetic-uptime-${560+index}`,mentions:[self.id]},cookie)).status,503);
 await db.prepare('DROP TRIGGER synthetic_mention_interruption').run();
 const queued=(await db.prepare("SELECT * FROM incident_mentions WHERE outcome='pending'").all()).results;assert.equal(queued.length,11);
 await worker.dispose();worker=await hostedRuntime(directory,bindings,outbound,{now:Date.now()+61000});
 const resumedDB=await worker.getD1Database('DB'),mentions=()=>mail.filter(message=>message.subject==='Uptime incident mention');
 requests=0;await tick(firstTick+60000);
 assert.ok(requests<=50,'the Cron invocation stays within the combined Worker outbound budget');
 const nextChecks=await Promise.all(services.map(async m=>json(await call(`/api/monitors/${m.id}/history`,undefined,cookie))));
 assert.ok(nextChecks.every(history=>history.length===2&&history.every(slot=>slot.status==='complete'&&slot.observations.length>0)),
  'every monitor completes another check on the next tick while notifications are due');
 assert.ok(mentions().length>0&&mentions().length<queued.length,'busy checks and email leave some mention submissions for a later invocation');
 const remaining=(await resumedDB.prepare("SELECT * FROM incident_mentions WHERE outcome='pending'").all()).results;
 assert.equal(remaining.length,queued.length-mentions().length);assert.ok(remaining.every(row=>row.submitted_at===null&&row.finished_at===null));
 const notifications=await json(await call('/api/notifications',undefined,cookie));
 assert.ok(emailJobs.every(job=>notifications.deliveries.some(delivery=>delivery.id===job.deliveryId&&delivery.state==='accepted')));
 await scheduled();await scheduled();
 assert.equal(mentions().length,queued.length);
 for(const row of queued)assert.equal(mentions().filter(message=>message.custom_args.rer_delivery_id===row.id).length,1);
 console.log('PASS hosted Cron checks all eight monitors, retains late passes in both reports and shares its outbound budget with notifications');
 console.log('PASS hosted Worker sends webhook and Slack alerts without a runner, fails unresolved names and submits each stable delivery ID once');
 // A deploy or a skipped Cron leaves the built-in Worker's own contact ten minutes old with its monitors enabled. The owner has no
 // host to review, so the watch sends no owner mail; the runner list keeps the gap readable for the manager.
 const hostedId='self-00000000-0000-4000-8000-000000000019',workerNow=(await json(await call('/api/overview',undefined,cookie))).now,gapSince=workerNow-600000;
 await resumedDB.prepare("UPDATE monitors SET next_due=? WHERE json_extract(definition,'$.enabled')=1").bind(workerNow+86400000).run();
 await resumedDB.prepare('UPDATE runners SET last_contact_at=? WHERE runner_id=?').bind(gapSince,hostedId).run();
 await scheduled();await scheduled();
 assert.deepEqual(mail.filter(message=>message.subject==='Uptime runner contact is stale').map(message=>message.subject),[],'the hosted Worker\'s contact gap never mails the owner');
 assert.deepEqual((await resumedDB.prepare("SELECT job_id FROM auxiliary_attempts WHERE job_id LIKE 'runner-stale:%'").all()).results,[]);
 const hostedRow=(await json(await call('/api/runners',undefined,cookie))).find(runner=>runner.runnerId===hostedId);
 assert.deepEqual({hosted:hostedRow.hosted,lastContactAt:hostedRow.lastContactAt},{hosted:true,lastContactAt:gapSince},'the manager reads the hosted contact gap on the runner list');
 console.log('PASS hosted Worker contact gap: no owner notice or attempt, gap readable on the runner list');
 // A Pingdom check with a private header arrives without a location, says why and what to do, and cannot be switched on before.
 // One an earlier release tied to the private location nobody uses mails nobody, and the hourly run brings it to the same state.
 const secret='synthetic-uptime-header-value',moveCheck={id:8101,name:'Partner portal API',type:'http',hostname:'partner.example.test',resolution:1,status:'up',tags:[],probe_filters:['region: EU']};
 const capture={format:'pingdom-api-3.1',capturedAt:Math.floor(Date.now()/1000),responses:{'/checks':{checks:[{...moveCheck,severity_level:'HIGH'}]},'/alerting/contacts':{contacts:[]},'/alerting/teams':{teams:[]},'/maintenance':{maintenance:[]},
  '/checks/8101':{check:{...moveCheck,sendnotificationwhendown:2,notifyagainevery:0,notifywhenbackup:true,userids:'',teams:[],type:{http:{url:'/v1/status',encryption:true,verify_certificate:true,port:443,requestheaders:{'X-Api-Key':secret}}}}},
  '/summary.outage/8101':{summary:{states:[]}}}};
 const movePlan=await json(await call('/api/definitions/pingdom-move/preview',{capture},cookie)),moved=await json(await call('/api/definitions/pingdom-move/apply',{capture,digest:movePlan.digest},cookie)),heldId=moved.checks[0].target;
 const why='This check is not running. It sends a private header, login or body, and Uptime never stores its value. Enter the value in pingdom-8101.json on a location you run (add one under Locations), then switch the check on.';
 const heldState=async()=>{const m=(await json(await call('/api/overview',undefined,cookie))).monitors.find(m=>m.id===heldId);return {enabled:m.definition.enabled,assignments:m.definition.assignments,request:m.definition.request,setup:m.setup,reason:m.state.reason}};
 const arrived={enabled:false,assignments:{},request:{credentialRef:'pingdom-8101'},setup:why,reason:why};
 assert.ok(movePlan.losses.some(loss=>loss.id===8101&&loss.reason===why),'the preview says it before anything is written');
 assert.deepEqual(await heldState(),arrived);
 const early=await call('/api/monitors/'+heldId,{...JSON.parse((await resumedDB.prepare('SELECT definition FROM monitors WHERE id=?').bind(heldId).first()).definition),enabled:true},cookie,'PATCH');
 assert.equal(early.status,400);assert.equal((await early.json()).error,why);
 const unused=(await json(await call('/api/runners',undefined,cookie))).find(runner=>runner.builtIn&&!runner.hosted);assert.equal(unused.lastContactAt,null);
 await resumedDB.batch([resumedDB.prepare("UPDATE monitors SET definition=json_remove(json_set(definition,'$.enabled',json('true'),'$.assignments',json(?)),'$.request') WHERE id=?").bind(JSON.stringify({'local-a':{runnerId:unused.runnerId,networkLabel:unused.networkLabel}}),heldId),
  resumedDB.prepare('UPDATE runners SET registered_at=registered_at-600000 WHERE runner_id=?').bind(unused.runnerId),resumedDB.prepare("DELETE FROM alert_routes WHERE scope_value=?").bind(heldId)]);
 const hour=Math.floor(Date.now()/3600000)*3600000;await tick(hour+60000);
 assert.equal((await heldState()).setup,why.replace('switch the check on','choose that location for this check'),'an earlier import says so as soon as the release is installed');
 await tick(hour);assert.deepEqual(await heldState(),arrived);
 assert.deepEqual(mail.filter(message=>message.subject==='Uptime runner contact is stale'),[],'nobody is mailed about a machine that does not exist');
 assert.deepEqual((await resumedDB.prepare("SELECT id FROM notification_jobs WHERE id LIKE 'checker-stopped:%'").all()).results,[]);
 for(const table of ['monitors','revisions','pingdom_move_receipts'])assert.ok(!JSON.stringify((await resumedDB.prepare(`SELECT * FROM ${table}`).all()).results).includes(secret));
 console.log('PASS Pingdom check with a private header: no location, one reason, no runner mail, and an earlier import follows');
 // The same public notification door in demo mode reports acceptance without sending to recipients.
 await worker.dispose();worker=null;let demoSends=0;await mkdir(join(directory,'demo'));
 worker=await hostedRuntime(join(directory,'demo'),{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,RER_DEMO:'1'},request=>{
  if(request.method!=='GET'){demoSends++;throw Error('Demo notification reached the network edge')}
  const url=new URL(request.url);
  return url.origin==='https://cloudflare-dns.com'?Response.json({Status:0,Answer:[{type:1,data:'93.184.215.14'}]}):new Response('service ready',{status:200});
 });
 const demoDB=await worker.getD1Database('DB');
 for(const file of(await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await demoDB.prepare(sql).run();
 const demoOwner=await call('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Demo owner'});assert.equal(demoOwner.status,303);
 const demoCookie=demoOwner.headers.get('set-cookie').split(';')[0];
 await completeSecondFactor(origin,demoCookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body),demoCookie));
 const demoDestination=(await json(await call('/api/notifications',undefined,demoCookie))).destinations.find(d=>d.kind==='webhook');assert.ok(demoDestination);
 const demoDelivery=await json(await call(`/api/notifications/destinations/${demoDestination.id}/test`,{},demoCookie));
 await scheduled();
 const demoNotes=await json(await call('/api/notifications',undefined,demoCookie));
 assert.equal(demoNotes.deliveries.find(d=>d.id===demoDelivery.deliveryId)?.state,'accepted');assert.equal(demoSends,0,'demo acceptance conveys no external recipient delivery');

}finally{await worker?.dispose();await rm(directory,{recursive:true,force:true})}

await proveHostedProbeIdentification();
await proveRelayMail();
await proveOwnerOnlyMail();
await proveUncertainSigninMail();
await proveUntakenAlarm();
await proveRefusedMail();
