import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';
import {nextOffer} from '../src/domain/mail-offers.ts';

const MINUTE=60000,HOUR=60*MINUTE;
/** The pauses themselves, with no Worker: `at` is the time since the first try. */
function provePauses(){
 const offer=(at,more={})=>{const next=nextOffer({kind:'trigger',provider:'sendgrid',refused:true,firstAt:0,now:at,unknown:0,repeatMs:0,...more});return next===undefined?next:next-at+10000};
 assert.deepEqual([0,MINUTE,4*MINUTE,20*MINUTE,2*HOUR,30*HOUR].map(at=>offer(at)),[MINUTE,MINUTE,2*MINUTE,5*MINUTE,15*MINUTE,HOUR],'a clear refusal: from one minute to five, fifteen after the first hour and an hour after the first day');
 assert.ok(Number.isInteger(nextOffer({kind:'trigger',provider:'sendgrid',refused:true,firstAt:0,now:200001,unknown:0,repeatMs:0})),'the stored time is a whole millisecond');
 const unknown=(tries,more={})=>offer(3*MINUTE,{refused:false,unknown:tries,...more});
 assert.deepEqual([1,2,3,12].map(tries=>unknown(tries)),[2*MINUTE,4*MINUTE,8*MINUTE,4*HOUR],'where the mail may have arrived the pause doubles, up to four hours');
 assert.equal(unknown(6,{repeatMs:5*MINUTE}),5*MINUTE,'but never past the reminders it stands in for');
 assert.equal(unknown(6,{provider:'resend'}),1.5*MINUTE,'Resend drops the second mail, so asking again is harmless');
 assert.equal(offer(23*HOUR,{refused:false,unknown:6,provider:'resend'}),64*MINUTE,'until it forgets the delivery id');
 assert.equal(nextOffer({kind:'reminder',refused:true,notBefore:7,firstAt:0,now:5,unknown:0,repeatMs:0}),7,'a time the provider named is kept for every mail');
 assert.equal(nextOffer({kind:'trigger',refused:true,notBefore:30*MINUTE,firstAt:0,now:5,unknown:0,repeatMs:0}),30*MINUTE,'also for a Down mail');
 assert.equal(offer(2*HOUR,{notBefore:2*HOUR+1000}),15*MINUTE,'but a short one does not shorten the pause');
 assert.equal(offer(HOUR,{kind:'recovery',notBefore:25*HOUR}),undefined,'and news of the end does not wait longer than a day');
 assert.deepEqual([2,3].map(tries=>unknown(tries,{repeatMs:MINUTE,maxRepeats:2})),[MINUTE,8*MINUTE],'and only for as many as there would be');
 for(const kind of ['reminder','test','report'])assert.equal(offer(0,{kind}),undefined,`${kind}: one try`);
 assert.ok(offer(23*HOUR,{kind:'recovery'}));assert.equal(offer(24*HOUR,{kind:'recovery'}),undefined,'news of the end is offered for a day');
 assert.ok(unknown(2,{kind:'recovery'}));assert.equal(unknown(3,{kind:'recovery'}),undefined,'and at most three times where it may have arrived');
}

// DELIVERY-001: the mail provider refuses while outages start. Hosted Worker, real D1; only sites and the provider's edge are fake.
export async function proveRefusedMail(){
 provePauses();
 const directory=await mkdtemp(join(tmpdir(),'uptime-refused-')),origin='https://uptime.example.test',tries=[],ownerMail=[],down=new Set(),answers={};let clock=0,worker;
 try{
  worker=await hostedRuntime(directory,{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'synthetic-refused'},async request=>{
   const url=new URL(request.url);
   if(url.hostname==='api.sendgrid.com'){
    const body=await request.json(),to=body.personalizations[0].to[0].email,subject=body.personalizations[0].subject??body.subject,text=body.content[0].value;
    if(to===testAuthBindings.OWNER_EMAIL){ownerMail.push({subject,text});return new Response(null,{status:202})}
    // The answer depends on the site the mail is about, or on the address.
    const about=Object.keys(answers).find(name=>subject.includes(name)||to.startsWith(name)),status=answers[about]??202;
    tries.push({about,to,subject,text,at:clock,id:body.custom_args.rer_delivery_id,status});
    return new Response(null,{status});
   }
   if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:[{type:url.searchParams.get('type')==='A'?1:28,data:url.searchParams.get('type')==='A'?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
   return new Response('x',{status:down.has(url.hostname)?503:200});
  });
  const db=await worker.getD1Database('DB');
  for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
  const send=(path,body,cookie,method=body===undefined?'GET':'POST')=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url:origin+path,method,headers:{host:new URL(origin).host,origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.52',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})});
  const owner=await send('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(owner.status,303,await owner.clone().text());
  const cookie=owner.headers.get('set-cookie').split(';')[0],api=async(...call)=>{const response=await send(call[0],call[1],cookie,call[2]);assert.ok(response.ok,await response.clone().text());return response.json()};
  await completeSecondFactor(origin,cookie,(url,init)=>send(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body),cookie,init.method));
  const run=async()=>{const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204,await response.text())};
  // Time passes for what is stored: every time of the mails and of the run's own notes moves back by the same amount.
  const pass=async(minutes=1)=>{const ms=minutes*MINUTE;clock+=minutes;await db.batch([
   `UPDATE notification_jobs SET created_at=created_at-${ms},claim_until=claim_until-${ms},finished_at=finished_at-${ms}`,
   `UPDATE notification_delivery_attempts SET scheduled_at=scheduled_at-${ms},started_at=started_at-${ms},finished_at=finished_at-${ms}`,
   `UPDATE monitoring_watch SET at=at-${ms} WHERE id GLOB 'run-untaken:*' OR id='run-quiet:untaken'`].map(sql=>db.prepare(sql)));await run()};
  const minutes=async count=>{for(let minute=0;minute<count;minute++)await pass()};
  const site=(name,answer)=>{answers[name]=answer;const host=name.toLowerCase()+'.example.test';down.add(host);return api('/api/monitors',{name,url:`https://${host}/`,retries:0,confirmSlots:1,recoverSlots:1})};
  const about=name=>tries.filter(mail=>mail.about===name),told=name=>ownerMail.filter(mail=>mail.text.includes(name));
  const page=async monitor=>api('/api/incidents/'+encodeURIComponent((await api(`/api/monitors/${monitor.id}/incidents`))[0].id));
  const contact=await api('/api/notifications/destinations',{name:'Ana',kind:'email',address:'ana@team.example.test'}),other=await api('/api/notifications/destinations',{name:'Cem',kind:'email',address:'cem@team.example.test'});
  const route={mode:'selected',destinationIds:[contact.id],contactSettings:{[contact.id]:{stopOnAck:true}},expectedRevision:0},{digest}=await api('/api/alert-route/preview',route);await api('/api/alert-route/apply',{...route,digest});

  // Out of service for some minutes: the same mail is offered again with growing pauses, and the page says that nobody knows yet.
  const start=Date.now(),shop=await site('Shop',503);await run();await pass();
  let {notices}=await page(shop);
  assert.equal(notices.reached,'no');assert.equal(notices.summary,'Nobody has been told of this outage.');assert.equal(notices.waiting.length,1);
  assert.equal(notices.waiting[0].destination,'Ana');assert.equal(notices.waiting[0].tells,'down');assert.equal(notices.waiting[0].tries,2);assert.match(notices.waiting[0].reason,/HTTP 503/);assert.equal(notices.waiting[0].mayHaveArrived,false);
  assert.ok(notices.waiting[0].nextTryAt>Date.now()&&notices.waiting[0].nextTryAt<=Date.now()+MINUTE,'it is tried next within a minute');
  await minutes(7);assert.deepEqual(about('Shop').map(mail=>mail.at),[0,1,2,3,5,8],'at once, then with growing pauses');
  answers.Shop=202;await minutes(4);
  assert.equal(about('Shop').filter(mail=>mail.status===202).length,1,'taken once');assert.equal(new Set(about('Shop').map(mail=>mail.id)).size,1,'one mail, one delivery id');
  ({notices}=await page(shop));assert.equal(notices.reached,'yes');assert.deepEqual(notices.waiting,[]);
  await minutes(5);assert.equal(about('Shop').at(-1).at,12,'and not sent again');
  assert.equal(told('Shop').length,2,JSON.stringify(told('Shop')));
  assert.match(told('Shop')[0].text,/Shop, down since .*: Ana did not take the alarm \(the mail provider answered HTTP 503\)\. Uptime tries this mail again, with growing pauses/);assert.match(told('Shop')[1].text,/Ana took the alarm for Shop at /);

  // The provider took the mail but its answer is an error: it is offered again under the same id, more seldom, and the page says that it may be there.
  const begin=clock,till=await site('Till',500);await run();
  ({notices}=await page(till));assert.equal(notices.reached,'maybe');assert.equal(notices.waiting[0].mayHaveArrived,true);assert.match(notices.summary,/Nobody is known to have been told/);
  await minutes(5);answers.Till=202;await minutes(2);
  assert.deepEqual(about('Till').map(mail=>mail.at-begin),[0,2,6]);assert.equal(new Set(about('Till').map(mail=>mail.id)).size,1);
  assert.equal(about('Till').at(-1).status,202);
  assert.match(told('Till')[0].text,/Till, down since .*: it is not known whether the alarm reached Ana \(the mail provider answered HTTP 500\)/);

  // Refused for good, a test, and mails that nobody needs any more: none of them is sent again.
  await site('Portal',400);answers.cem=503;await api(`/api/notifications/destinations/${other.id}/test`,{});
  const depot=await site('Depot',503),garage=await site('Garage',503);await site('Blog',503);await run();
  const {id,version}=await page(depot);await api(`/api/incidents/${encodeURIComponent(id)}/actions`,{kind:'acknowledge',version});
  await api('/api/monitors/'+garage.id,{...garage.definition,enabled:false},'PATCH');
  await minutes(4);
  for(const name of ['Portal','cem','Depot','Garage'])assert.equal(about(name).length,1,`${name}: one try`);
  assert.ok(about('Blog').length>=4,'while the one still needed goes on');
  const deliveries=(await api('/api/notifications')).deliveries,delivery=(name,kind='trigger')=>deliveries.find(d=>d.event.kind===kind&&(kind==='test'||d.event.monitorName===name));
  assert.equal(delivery('Portal').state,'rejected');assert.equal(delivery('Depot').state,'rejected');assert.equal(delivery('Garage').state,'rejected');assert.equal(delivery('Blog').state,'queued');assert.ok(delivery('Blog').nextTryAt);
  assert.equal(delivery('','test').state,'uncertain');assert.equal(delivery('','test').attempts,1);

  // Everything is up again and the provider works: who heard hears of the end, and one mail tells of an outage nobody could be told of.
  down.clear();answers.Blog=202;answers.Depot=202;answers.Portal=202;
  await db.prepare('UPDATE monitors SET next_due=?').bind(Date.now()).run();await run();await minutes(6);
  const got=name=>about(name).filter(mail=>mail.status===202).map(mail=>mail.subject);
  assert.deepEqual(got('Shop'),['Down: Shop','Recovered: Shop']);assert.deepEqual(got('Till'),['Down: Till','Recovered: Till']);
  assert.deepEqual(got('Blog'),['Was down: Blog'],'no late Down');assert.match(about('Blog').at(-1).text,/^Blog was down from .+ to .+, for .+\. It is up again\.[^\n]*\n\nDetails\nWas down: Blog\nOriginal down reason: .*HTTP 503/);
  for(const name of ['Portal','Depot','Garage'])assert.deepEqual(got(name),[],`${name}: no news of an end to somebody who never heard of a beginning`);
  assert.equal(told('Shop').length,2,'the owner hears nothing more of an alarm that was taken');
  console.log(`PASS a mail about an outage that the provider refuses is offered again until taken or over, under one id, and the page and the owner are told (${Math.round((Date.now()-start)/1000)} s)`);
 }finally{await worker?.dispose();await rm(directory,{recursive:true,force:true})}
}
