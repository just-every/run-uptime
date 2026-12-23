// One working week at the invented shop “Larkspur & Finch”, Monday 2 to Friday 6 November 2026 (London time is UTC).
// An agent, “shop-watch”, looks after its checks through the MCP door of the emitted Worker and reports on Friday.
//
//   pnpm run build && node tests/shop-week.mjs [trace.json]
//
// It runs about 1,300 real five-minute cron ticks, each check through the company's policy, so it takes about five minutes and is not part of the test groups.
// Steps marked “owner” are the owner's own, in the signed-in console. Everything the agent knows comes from the door.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {at,minute,openShop,stamp} from './shop-week-support.mjs';

const people={owner:{name:'Maren Holt',email:'maren@larkspur.example'},oncall:'Idris Kaya',web:'Petra Nyström'};
const during=(now,from,to)=>now>=at(from)&&now<at(to);
const old='Free returns within 30 days',current='Free 60-day returns';
// Single failed answers from search on Thursday; only 10:15 and 10:20 are two in a row.
const blips=['09:10','09:40','10:15','10:20','11:05','11:45','12:10'].map(time=>at('2026-11-05 '+time));
const certificates=[
 {servedFrom:0,from:at('2026-08-20 00:00'),to:at('2026-11-18 12:00')},
 {servedFrom:at('2026-11-05 15:20'),from:at('2026-11-05 14:00'),to:at('2027-02-03 14:00')},
];
/** What the shop answers. `took` is the response time in milliseconds. */
function world(url,now){
 const [name]=url.hostname.split('.');
 // Tuesday night: the shared load balancer is down. Search runs elsewhere.
 if(name!=='search'&&during(now,'2026-11-03 02:10','2026-11-03 03:25'))return {status:503,body:'upstream unavailable',took:90};
 if(name==='checkout')return {body:'{"status":"ok"}',took:during(now,'2026-11-02 13:30','2026-11-02 15:10')?3900:420};
 // Wednesday night: the orders database is upgraded inside its announced window.
 if(name==='orders'&&during(now,'2026-11-04 22:05','2026-11-04 22:50'))return {status:503,body:'maintenance',took:60};
 if(name==='search'&&blips.includes(Math.floor(now/(5*minute))*5*minute))return {status:502,body:'bad gateway',took:700};
 if(url.pathname==='/winter-sale')return now>=at('2026-11-05 14:00')?{body:'<h1>Winter sale</h1> Up to 40% off'}:{status:404,body:'not found'};
 // Wednesday 11:00: Petra's deploy rewrites the returns promise.
 if(name==='shop')return {body:'<h1>Larkspur & Finch</h1> '+(now>=at('2026-11-04 11:00')?current:old),took:260};
 return {body:'ready'};
}

const began=Date.now(),shop=await openShop({start:at('2026-11-02 07:00'),world,certificates,people}),{call,owner}=shop;
const diary=[],note=(who,text)=>{diary.push({at:stamp(shop.now()),who,text});console.log(stamp(shop.now()),who.padEnd(8),text)};
let heard=0;
const wait=async time=>{await shop.until(at(time));for(const a of shop.alerts.slice(heard))note(a.to==='on-call-phone'?'phone':'channel',`${stamp(a.at).slice(11)} ${a.event.title}`);heard=shop.alerts.length};
const ok=async(name,args)=>{const answer=await call(name,args);assert.ok(!answer.refused,`${name} ${JSON.stringify(answer)}`);return answer};
const heardBy=(who,from,to,text)=>shop.alerts.filter(a=>a.to===who&&a.at>=at(from)&&a.at<at(to)&&(!text||a.event.title.includes(text))).map(a=>a.event.title);
try{
 // Monday 07:00. The owner's part: a second factor, the two receivers and the first five checks.
 await shop.secondFactor();
 for(const [name,path] of [['On-call phone','on-call-phone'],['Shop team channel','shop-team']])await owner('/api/notifications/destinations',{name,kind:'webhook',url:'https://hooks.larkspur.example/'+path});
 const every={intervalMs:5*minute,timeoutMs:10_000,retries:0,confirmSlots:1,recoverSlots:1};
 for(const check of [
  {name:'Storefront',url:'https://shop.larkspur.example/',service:'storefront',assertions:{status:200,bodyIncludes:old}},
  {name:'Checkout',url:'https://checkout.larkspur.example/health',service:'checkout'},
  {name:'Orders API',url:'https://orders.larkspur.example/health',service:'orders'},
  {name:'Product search',url:'https://search.larkspur.example/health',service:'search'},
  {name:'Shop certificate',type:'tls',tls:{host:'shop.larkspur.example',warnDays:[30,14,7],owner:'Web team'},service:'storefront'},
 ])await owner('/api/monitors',{...every,...check});
 note('owner','Maren adds two alert receivers and five checks, and hands them to shop-watch');

 const read=async name=>{const {items}=await ok('monitors.list',{});const found=items.find(m=>m.name===name);assert.ok(found,name);return found};
 const change=async(name,definition)=>{const m=await read(name);return ok('monitors.update',{id:m.id,version:m.revision,definition})};
 const incidents=async(name,from,to)=>{const m=await read(name);return (await ok('incidents.list',{monitorId:m.id,from:at(from),to:to?at(to):shop.now()})).items};

 await wait('2026-11-02 08:00');
 const certificate=(await read('Shop certificate')).current;
 assert.equal(certificate.state,'Healthy');assert.equal(certificate.expiry.expiresOn,'2026-11-18');
 assert.deepEqual((await ok('incidents.list',{})).expiring.map(({name,expiresOn,delivery})=>[name,expiresOn,delivery]),[['Shop certificate','2026-11-18',{contacts:2,accepted:2,waiting:0}]],'it is listed beside the incidents, with who took the warning');
 note('agent','The certificate is valid but: '+certificate.expiry.explanation);
 const routed=await ok('routes.read',{id:(await read('Checkout')).id}),receiver=name=>routed.recipients.find(r=>r.name===name).id;
 const team=receiver('Shop team channel');
 // One failed answer must not wake anyone; a slow checkout is for the team in the morning, not for the phone.
 for(const name of ['Storefront','Orders API'])await change(name,{confirmSlots:2});
 await change('Checkout',{confirmSlots:2,slow:{thresholdMs:2000,mode:'consecutive',slots:3,destinationIds:[team]}});
 for(const name of ['Product search','Shop certificate']){
  const {id}=await read(name),policy=(await ok('routes.read',{id})).policies.find(p=>p.scope==='monitor');
  const route={scope:'monitor',mode:'selected',destinationIds:[team],expectedRevision:policy.revision},review=await ok('routes.preview',{id,route});
  await ok('routes.update',{id,route,digest:review.digest});
 }
 note('agent','Two failures in a row before an alert; slow checkout, search and the certificate go to the team channel only');

 await wait('2026-11-02 14:00');
 const slow=(await read('Checkout')).current;assert.equal(slow.state,'Healthy');assert.ok(slow.slow.since);
 note('agent','Checkout is up but slow since '+stamp(slow.slow.since)+': '+slow.slow.explanation);
 await wait('2026-11-02 16:00');assert.equal((await read('Checkout')).current.slow,null);
 assert.deepEqual(heardBy('on-call-phone','2026-11-02 13:00','2026-11-02 16:00'),[],'a slow checkout does not ring the phone');

 // Tuesday 02:10. The phone rings once for each service that is down.
 await wait('2026-11-03 02:30');
 for(const name of ['Storefront','Checkout','Orders API']){
  const [open]=await incidents(name,'2026-11-03 02:00'),work=await ok('incidents.read',{id:open.triggerId});
  await ok('incidents.acknowledge',{id:open.triggerId,version:work.version});
 }
 const [front]=await incidents('Storefront','2026-11-03 02:00');
 await ok('incidents.note',{id:front.triggerId,text:`Storefront, Checkout and Orders API answer 503 since 02:10; Product search is fine. That points at what the three share. ${people.oncall} is on it.`});
 note('agent',`Three services down together, acknowledged; ${people.oncall} is on call`);
 await wait('2026-11-03 08:00');
 for(const name of ['Storefront','Checkout','Orders API'])assert.equal((await incidents(name,'2026-11-03 02:00'))[0].endedAt>=at('2026-11-03 03:25'),true);
 assert.equal(heardBy('on-call-phone','2026-11-03 02:00','2026-11-03 03:00','Down').length,3);

 // Wednesday 11:00. Petra's deploy changes the sentence that the Storefront check looks for.
 await wait('2026-11-04 11:20');
 const broken=await read('Storefront'),[changed]=await incidents('Storefront','2026-11-04 10:00');
 const why=(await ok('reports.read',{id:broken.id,period:'24h'})).incidents.find(i=>i.trigger.id===changed.triggerId).trigger.explanation;
 const page=JSON.stringify(await ok('evidence.read',{id:broken.id}));
 assert.match(why,/Body is missing required text/);assert.ok(page.includes(current));
 await change('Storefront',{assertions:{status:200,bodyIncludes:current}});
 note('agent',`The shop is up. Its text changed to “${current}”, so the check now looks for that`);

 // Wednesday 12:30. The owner forwards the plan for the night; the agent books it.
 await wait('2026-11-04 12:30');
 note('owner','Maren: the orders database is upgraded tonight, 22:00 to 23:00');
 const orders=await read('Orders API'),window={id:'orders-db-upgrade',name:'Orders database upgrade',timeZone:'Europe/London',mode:'suppress',startsAt:'2026-11-04T22:00:00Z',endsAt:'2026-11-04T23:00:00Z'};
 const planned=await ok('maintenance.preview',{monitorIds:[orders.id],window});assert.equal(planned.occurrences.length,1);
 await ok('maintenance.update',{monitorIds:[orders.id],window,digest:planned.digest});
 note('agent','Maintenance booked for Orders API; checks go on, alerts are held');
 await wait('2026-11-05 08:00');
 assert.deepEqual(heardBy('on-call-phone','2026-11-04 21:00','2026-11-05 08:00'),[],'planned work wakes nobody');

 // Thursday morning. Search fails for one answer at a time.
 await wait('2026-11-05 10:30');
 const flaps=await incidents('Product search','2026-11-05 09:00');assert.equal(flaps.length,3);assert.equal(heardBy('shop-team','2026-11-05 09:00','2026-11-05 10:30','Down').length,3);
 await change('Product search',{confirmSlots:3});
 note('agent',`Search failed and recovered ${flaps.length} times in 90 minutes; it now takes three failures in a row`);
 await wait('2026-11-05 14:05');
 assert.deepEqual(await incidents('Product search','2026-11-05 10:30'),[],'three more single failures stay quiet');

 // Thursday 14:00. The winter sale page opens. Start paused, check the saved definition, then resume.
 note('owner','Maren: /winter-sale is live, please watch it');
 const sale=await ok('monitors.create',{definition:{...every,name:'Winter sale',url:'https://shop.larkspur.example/winter-sale',service:'storefront',confirmSlots:2,enabled:false,assertions:{status:200,bodyIncludes:'Winter sale'}}});
 await ok('monitors.resume',{id:sale.id,version:sale.revision});
 await wait('2026-11-05 14:20');assert.equal((await read('Winter sale')).current.state,'Healthy');note('agent','Winter sale page is watched and healthy');
 // 15:20. Petra installs the renewed certificate, which only the web team can do.
 await wait('2026-11-05 15:45');
 assert.equal((await read('Shop certificate')).current.expiry,null);note('agent','Petra installed the renewed certificate; its warning is closed');
 // The 14-day warning and the renewal follow the check's route: they reach the team and leave the phone alone.
 const told=who=>heardBy(who,'2026-11-02 14:00','2026-11-05 15:45','Certificate').map(title=>title.replace(/\d+/,'N'));
 assert.deepEqual(told('shop-team'),['Certificate expires in N days: Shop certificate','Certificate renewed: Shop certificate']);
 assert.deepEqual(told('on-call-phone'),[]);

 // Friday 16:00. The report, from what the door answers and nothing else.
 await wait('2026-11-06 16:00');
 const {items:checks}=await ok('monitors.list',{}),clock=ms=>`${Math.round(ms/minute)} min`,report=[];
 for(const m of checks){
  const r=await ok('reports.read',{id:m.id,from:at('2026-11-02 08:00'),to:shop.now()}),a=r.availability;
  assert.ok(JSON.stringify(r).length<20_000,'an agent can read a week of '+m.name);
  report.push({service:m.name,available:a.uptimePercent,down:clock(a.notPassingMs),maintenance:clock(a.maintenanceMs),slow:clock(r.slow?.slowMs??0),
   incidents:r.incidents.map(i=>({from:stamp(i.startedAt),to:stamp(i.endedAt),why:i.trigger.explanation.split('.')[0]}))});
 }
 const of=name=>report.find(r=>r.service===name);
 console.log('\nFriday report\n'+JSON.stringify(report,null,1));
 console.log(`\nAlerts: phone ${shop.alerts.filter(a=>a.to==='on-call-phone').length}, channel ${shop.alerts.filter(a=>a.to==='shop-team').length}. ${shop.trace.filter(t=>t.who==='agent').length} agent calls, ${Math.round((Date.now()-began)/1000)} s.`);
 const figures=name=>{const {down,maintenance,slow,incidents}=of(name);return [down,maintenance,slow,incidents.length].join(', ')};
 assert.equal(figures('Storefront'),'95 min, 0 min, 0 min, 2');assert.equal(figures('Checkout'),'75 min, 0 min, 90 min, 1');
 assert.equal(figures('Orders API'),'75 min, 60 min, 0 min, 1');assert.equal(figures('Product search'),'35 min, 0 min, 0 min, 3');
 for(const name of ['Winter sale','Shop certificate'])assert.equal(of(name).available,100);
}finally{
 if(process.argv[2])await writeFile(process.argv[2],JSON.stringify({diary,alerts:shop.alerts.map(a=>({at:stamp(a.at),to:a.to,title:a.event.title})),trace:shop.trace},null,1));
 await shop.close();
}
