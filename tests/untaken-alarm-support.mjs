import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';

// DELIVERY-002: the on-call tool is down when the outage starts. Hosted Worker, real D1; only sites, the tool and the mail edge are fake.
export async function proveUntakenAlarm(){
 const directory=await mkdtemp(join(tmpdir(),'uptime-untaken-')),origin='https://uptime.example.test',offers=[],mail=[],down=new Set();let answer=503,worker;
 try{
  worker=await hostedRuntime(directory,{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'synthetic-untaken'},async request=>{
   const url=new URL(request.url);
   if(url.hostname==='api.sendgrid.com'){const body=await request.json();mail.push({subject:body.personalizations[0].subject??body.subject,to:body.personalizations[0].to[0].email,text:body.content[0].value});return new Response(null,{status:202})}
   if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:[{type:url.searchParams.get('type')==='A'?1:28,data:url.searchParams.get('type')==='A'?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
   if(url.hostname==='oncall.example.com'){const event=JSON.parse(await request.text());offers.push({id:request.headers.get('webhook-id'),site:event.monitorName,kind:event.kind,taken:answer===202});return new Response(null,{status:answer})}
   return new Response('x',{status:down.has(url.hostname)?503:200});
  });
  const db=await worker.getD1Database('DB');
  for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
  const send=(path,body,cookie,method=body===undefined?'GET':'POST')=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url:origin+path,method,headers:{host:new URL(origin).host,origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.52',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})});
  const owner=await send('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(owner.status,303,await owner.clone().text());
  const cookie=owner.headers.get('set-cookie').split(';')[0],api=async(...call)=>{const response=await send(call[0],call[1],cookie,call[2]);assert.ok(response.ok,await response.clone().text());return response.json()};
  await completeSecondFactor(origin,cookie,(url,init)=>send(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body),cookie,init.method));
  const run=async()=>{const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204,await response.text())};
  // Time passes for what is stored: every time of the deliveries and of the run's own notes moves back by the same amount.
  const pass=async minutes=>{const ms=minutes*60000;await db.batch([
   `UPDATE integration_deliveries SET created_at=created_at-${ms},next_at=next_at-${ms}`,`UPDATE integration_attempts SET started_at=started_at-${ms},finished_at=finished_at-${ms}`,
   `UPDATE notification_delivery_attempts SET scheduled_at=scheduled_at-${ms},started_at=started_at-${ms},finished_at=finished_at-${ms}`,
   `UPDATE notification_claim_custody SET created_at=created_at-${ms},started_at=started_at-${ms}`,`UPDATE monitoring_watch SET at=at-${ms} WHERE id GLOB 'run-untaken:*' OR id='run-quiet:untaken'`].map(sql=>db.prepare(sql)));await run()};
  const site=async(name,host)=>{down.add(host);return api('/api/monitors',{name,url:`https://${host}/`,retries:0,confirmSlots:1,recoverSlots:1})};
  const of=(name,kind='trigger')=>offers.filter(offer=>offer.site===name&&offer.kind===kind),told=()=>mail.filter(message=>/On-call tool/.test(message.text));
  const tool=await api('/api/notifications/destinations',{name:'On-call tool',kind:'webhook',url:'https://oncall.example.com/hook'});
  // A client who hears only of its own site confirmed a drill: the messages about alarms name other clients' sites and are not for it.
  const client=await api('/api/notifications/destinations',{name:'Harbour client',kind:'email',address:'harbour@client.example.test'});
  const only={mode:'selected',destinationIds:[tool.id],expectedRevision:0},{digest}=await api('/api/alert-route/preview',only);await api('/api/alert-route/apply',{...only,digest});
  await api(`/api/notifications/destinations/${client.id}/drill`,{});await run();
  const token=new URL(/https:\S+alert-drill\?token=\S+/.exec(mail.find(message=>message.to==='harbour@client.example.test').text)[0]).searchParams.get('token');
  const confirmed=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:origin+'/alert-drill',method:'POST',headers:{host:new URL(origin).host,origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token}).toString()})});assert.equal(confirmed.status,200);

  // A limit the company saved itself is the end of it, and the owner hears that nothing more is sent.
  await api('/api/notifications/preferences',{retryPolicy:{maxAttempts:2,windowMs:600000}},'PATCH');
  await site('Archive','archive.example.test');await run();
  for(let minute=0;minute<8;minute++)await pass(3);
  assert.equal(of('Archive').length,2,'the saved retry setting still ends the delivery');
  assert.equal(told().length,1);assert.equal(told()[0].to,testAuthBindings.OWNER_EMAIL);assert.match(told()[0].text,/Archive, down since .*: On-call tool did not take the alarm \(it answered HTTP 503\)\. Uptime does not send this one again\./);
  await api('/api/notifications/preferences',{retryPolicy:{maxAttempts:6,windowMs:600000}},'PATCH');

  // The standard setting: offered on, a few minutes apart, as one event the tool can recognise, and the owner hears once.
  await site('Shop','shop.example.test');await site('Blog','blog.example.test');await run();
  assert.equal(of('Shop').length,1);assert.equal(told().length,1,'one failed try is not worth a message');
  for(let minute=0;minute<5;minute++)await pass(1);
  assert.equal(told().length,2);assert.match(told()[1].text,/Shop, down since .*Blog, down since .*Uptime keeps offering them every few minutes until taken or the outage is over/s);
  const quick=of('Shop').length;assert.equal(quick,6);
  await pass(3);assert.equal(of('Shop').length,quick,'the first tries over, no storm');
  for(let time=0;time<4;time++)await pass(7);
  assert.equal(of('Shop').length,quick+4,'still offered long after ten minutes');assert.equal(new Set(of('Shop').map(offer=>offer.id)).size,1);
  assert.equal(told().length,2);

  // The blog is up again while the tool is still down: its alarm is over and never arrives late. The shop's is taken, once.
  down.delete('blog.example.test');await new Promise(resolve=>setTimeout(resolve,60050-Date.now()%60000));
  await db.prepare('UPDATE monitors SET next_due=?').bind(Math.floor(Date.now()/60000)*60000).run();await run();
  const over=of('Blog').length;answer=202;await pass(20);await pass(20);await run();
  assert.equal(of('Blog').length,over,'no page for an outage that is over');assert.equal(of('Blog','recovery').length,0,'and no all-clear for one never heard of');
  assert.deepEqual(of('Shop').filter(offer=>offer.taken).length,1);
  const last=told().slice(2).map(message=>message.text).join('\n');
  assert.match(last,/On-call tool took the alarm for Shop at /);assert.match(last,/Blog recovered at .*; On-call tool never took the alarm/);
  assert.ok(told().every(message=>message.to===testAuthBindings.OWNER_EMAIL));
  // What is stored stays within what every release exports: the first tries and the latest two.
  const delivery=(await api('/api/notifications')).deliveries.find(d=>d.event.kind==='trigger'&&d.event.monitorName==='Shop');
  assert.equal(delivery.state,'accepted');assert.deepEqual(delivery.attemptHistory.map(attempt=>attempt.number),[1,2,3,4,5,6,7,8]);
  assert.equal((await api('/api/archive')).payload.productTables.notification_delivery_attempts.filter(attempt=>attempt.delivery_id===delivery.id).length,8);
  console.log('PASS an alarm the on-call tool did not take is offered until taken or over, the owner hears by mail, and a saved limit is kept');
 }finally{await worker?.dispose();await rm(directory,{recursive:true,force:true})}
}
