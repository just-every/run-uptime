// Run after build:app. Only the clock and network edges are fictional.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {at,minute,openShop} from './shop-week-support.mjs';

const time=(m,s=0)=>at('2026-11-05 09:00')+m*minute+s*1000;
const iso=ms=>new Date(ms).toISOString();
let visits=0;
const shop=await openShop({
 start:time(0)-250,certificates:[],people:{owner:{name:'Jo Example',email:'jo@larkspur.example'}},
 world(_url,now){visits++;return {status:now===time(8)?503:200,took:0}},
});
try{
 const {call,tick,page}=shop;
 const definition={name:'Paper lanterns',url:'https://paper.larkspur.example/',intervalMs:minute,timeoutMs:10000,retries:0,confirmSlots:2,recoverSlots:1};
 const {id}=await call('monitors.create',{definition});
 assert.ok(id);
 for(const m of [0,7,8,9,10])await tick(time(m));
 const history=m=>call('monitors.history',{id,from:time(m),to:time(m+1)});
 for(const [m,up,failed,unknown] of [[3,0,0,minute],[5,0,0,minute],[7,minute,0,0],[8,0,minute,0]]){
  const {totalChecks,availability:a,incidents}=await history(m);
  assert.deepEqual([totalChecks,a.upMs,a.notPassingMs,a.unknownMs,incidents.items.length],[unknown?0:1,up,failed,unknown,0]);
 }
 const event=(m,alertedAt)=>({monitorId:id,from:time(m),to:time(m+1),alertedAt});
 const run=async(...events)=>{
  const report=await call('dry_runs.run',{from:time(0),to:time(10),service:'Old pager',events});
  assert.equal(report.refused,undefined);
  assert.deepEqual([report.basis,report.cases],['side_by_side',events.length]);
  const html=await page(report.url);
  assert.ok(html.includes(report.headline.replaceAll("'","&#39;")));
  assert.doesNotMatch(html,/Both services were running|Earlier comparison|Original score/);
  for(const example of report.examples){
   const row=html.split('id="'+new URL(example.url).hash.slice(1)+'"')[1]?.split('</tr>')[0];
   for(const value of [example.at,example.old,example.new])assert.ok(row?.includes(value),value);
   const verdict=example.better==='old'?'Old pager':example.better==='same'?'Neither':'Not judged';
   assert.ok(row.includes('class="better">'+verdict+'</span>'));
  }
  const example=m=>report.examples.find(e=>e.at===iso(time(m)));
  const measure=pattern=>report.measures.find(m=>pattern.test(m.label));
  return {report,html,example,measure};
 };
 const missing=event(3),nobody=event(3,null),known=event(3,time(3,20));
 const original=await run(missing),silent=await run(nobody),receipt=await run(known);
 for(const [answer,old,count] of [[original,/Receipt time unknown/,'not given'],[silent,/Nobody received an alert/,'0'],[receipt,/09:03:20 UTC/,'1']]){
  const {report,example,measure}=answer;
  assert.match(example(3).old,old);
  assert.equal(example(3).better,null);
  assert.match(example(3).new,/no retained check result/i);
  assert.doesNotMatch(example(3).new,/no alert|passed|would have/i);
  assert.match(report.headline,/Whether Uptime alerted is unknown/);
  assert.doesNotMatch(report.headline,/shows no Uptime alert/);
  assert.match(report.not_compared.join(' '),/no retained check result/i);
  for(const pattern of [/at least one check/,/Outages alerted/]){
   assert.equal(measure(pattern).better,null);
   assert.equal(measure(pattern).new,'0, and 1 unknown');
  }
  assert.equal(measure(/Outages alerted/).old,count);
  assert.equal(measure(/alone/).old,'0');
  assert.equal(measure(/accepted/).new,'0');
  assert.equal(measure(/wait|first|projected/i),undefined);
  assert.doesNotMatch(answer.html,/class="better">Old pager|class="better">Neither/);
 }
 const corrected=await run(event(3,time(3,45)));
 assert.notEqual(corrected.report.url,receipt.report.url);
 assert.match(corrected.example(3).old,/09:03:45 UTC/);
 assert.deepEqual(corrected.report.measures,receipt.report.measures);
 assert.equal(corrected.example(3).better,null);
 for(const [second,old] of [[event(5),/Receipt time unknown/],[event(5,null),/Nobody received/],[event(5,time(5,40)),/09:05:40/]]){
  const {report,example,measure}=await run(known,second);
  assert.equal(report.examples.length,2);
  assert.match(example(3).old,/09:03:20/);
  assert.match(example(5).old,old);
  assert.deepEqual(report.examples.map(e=>e.better),[null,null]);
  assert.equal(measure(/Outages alerted/).new,'0, and 2 unknown');
  assert.equal(measure(/alone/).old,'0');
 }
 const untold=await run(nobody,event(5));
 assert.equal(untold.report.examples.length,2);
 assert.match(untold.example(3).old,/Nobody received/);
 assert.match(untold.example(5).old,/Receipt time unknown/);
 assert.equal(untold.measure(/Outages alerted/).old,'not given');
 // A passing result and an observed failure below threshold both justify a definite comparison.
 const events=[known,event(5),event(7,time(7,20)),event(8,time(8,20))];
 const mixed=await run(...events);
 assert.deepEqual([3,5,7,8].map(m=>mixed.example(m).better),[null,null,'old','old']);
 assert.match(mixed.example(7).new,/every check .* passed/);
 assert.match(mixed.example(8).new,/Seen, but no alert/);
 assert.equal(mixed.measure(/alone/).old,'2');
 assert.equal(mixed.measure(/Outages alerted/).old,'3 known');
 assert.equal(mixed.measure(/Outages alerted/).new,'0, and 2 unknown');
 assert.equal(mixed.measure(/Outages alerted/).better,null);
 assert.equal(mixed.measure(/at least one check/).new,'1, and 2 unknown');
 assert.equal(mixed.measure(/at least one check/).better,null);
 assert.match(mixed.report.headline,/shows no Uptime alert for 2 outages/);
 const observed=await run(events[2],events[3]);
 assert.equal(observed.measure(/Outages alerted/).better,'old');
 assert.equal(observed.measure(/at least one check/).new,'1');
 assert.equal(observed.measure(/alone/).old,'2');
 const untimed=await run(event(7),event(8,null));
 assert.deepEqual([untimed.example(7).better,untimed.example(8).better],[null,'same']);
 assert.equal(untimed.measure(/alone/).old,'0');
 assert.equal(visits,5);

 // The previous release stored formatted answers only. A historical score must stay identifiable and immutable.
 const previous=randomUUID(),link=new URL('/app/dry-runs/'+previous,receipt.report.url).href;
 const saved=async url=>shop.db.prepare('SELECT result FROM dry_runs WHERE id=?').bind(new URL(url).pathname.split('/').pop()).first('result');
 const snapshot=JSON.parse(await saved(receipt.report.url));
 const legacy=JSON.stringify({url:link,service:snapshot.service,period:snapshot.period,ran_at:snapshot.ran_at,basis:'side_by_side',
  cases:1,headline:'The comparison shows no Uptime alert for 1 outage.',not_compared:[],
  measures:[{label:'Reported by this service alone',old:'1',new:'0',better:null}],
  all:[{n:1,at:iso(time(3)),title:definition.name,address:definition.url,watched:true,basis:'side_by_side',
   old:receipt.example(3).old,new:'No alert: it holds no check result for that time',better:'old',note:''}]});
 await shop.db.prepare('INSERT INTO dry_runs(id,ran_at,monitor_ids,result) VALUES(?,?,?,?)').bind(previous,time(10)-1,JSON.stringify([id]),legacy).run();
 const older=await page(link);
 assert.match(older,/Earlier comparison.*unknown.*[Rr]un .*again/s);
 assert.match(older,/id="earlier".*id="case-1".*09:03:20 UTC.*data-label="Original score".*class="better">Old pager.*href="#earlier"/s);
 assert.doesNotMatch(older,/Did better/);

 // Scheduled maintenance packs the first pass. Its due time must still keep the gaps out of replay.
 const first=await history(0);
 await tick(time(4*1440+3));
 await tick(time(4*1440+4));
 assert.equal(await shop.db.prepare('SELECT COUNT(*) n FROM slots WHERE monitor_id=? AND due_at<?').bind(id,time(8)).first('n'),0);
 await shop.restart();
 assert.deepEqual(await history(0),first);
 assert.equal((await history(3)).availability.unknownMs,minute);
 const rerun=await run(...events);
 assert.deepEqual(rerun.report.measures,mixed.report.measures);
 assert.deepEqual(rerun.report.examples.map(({url,...e})=>e),mixed.report.examples.map(({url,...e})=>e));
 for(const {report,html} of [original,silent,receipt,corrected,mixed])assert.equal(await page(report.url),html);
 assert.equal(await page(link),older);
 assert.equal(await saved(link),legacy);
 assert.deepEqual([visits,shop.alerts.length],[7,0]);

 // Fully suppressed time explains silence. The same window cannot explain the next missing minute.
 const later=4*1440+4;
 const window={id:'planned',name:'Upgrade',timeZone:'UTC',mode:'suppress',startsAt:iso(time(later+2)),endsAt:iso(time(later+4))};
 const request={monitorIds:[id],window},preview=await call('maintenance.preview',request);
 assert.equal(preview.occurrences.length,1);
 const applied=await call('maintenance.update',{...request,digest:preview.digest});
 assert.equal(applied.refused,undefined);
 await tick(time(later+8));
 const spanning=await call('monitors.history',{id,from:time(later+3),to:time(later+5)});
 assert.deepEqual([spanning.availability.maintenanceMs,spanning.availability.unknownMs],[minute,minute]);
 const during=m=>({...event(later+m,time(later+m,20)),to:time(later+m+2)});
 const held=await call('dry_runs.run',{from:time(later),to:time(later+8),events:[during(2),during(3)]});
 assert.match(held.examples.find(e=>e.at===iso(time(later+2))).new,/planned maintenance/);
 assert.match(held.examples.find(e=>e.at===iso(time(later+3))).new,/no retained check result/);
 assert.equal(held.measures.find(m=>m.label.includes('alone')).old,'1');
 assert.deepEqual([visits,shop.alerts.length],[8,0]);
 for(const table of ['outbox','notification_jobs'])assert.equal(await shop.db.prepare('SELECT COUNT(*) n FROM '+table).first('n'),0);
 console.log('PASS dry-run gaps, three receipt states, observed controls, historical links, corrected rerun, compaction and restart');
}finally{await shop.close()}
