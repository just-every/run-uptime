// Run after a build. The scheduled Worker creates all checks, incidents and deliveries.
import assert from 'node:assert/strict';
import {at,minute,openShop} from './shop-week-support.mjs';

const time=(minutes,ms=0)=>at('2026-11-05 10:00')+minutes*minute+ms;
const iso=ms=>new Date(ms).toISOString();
let visits=0;
const shop=await openShop({
 start:time(14,-250),certificates:[],people:{owner:{name:'Alex Example',email:'alex@larkspur.example'}},
 world(_url,now){
  visits++;
  const down=now<time(19)||now>=time(24)&&now<time(28);
  return {status:down?503:200,took:down?4750:0};
 },
 receiverDelay:(_event,now)=>now===time(28)?8000:0,
});
try{
 const {owner,call,tick,page}=shop;
 await shop.secondFactor();
 await owner('/api/notifications/destinations',{name:'Desk',kind:'webhook',url:'https://hooks.larkspur.example/desk'});
 const {id}=await owner('/api/monitors',{name:'Shop',url:'https://shop.larkspur.example/',intervalMs:minute,timeoutMs:10000,retries:0,confirmSlots:1,recoverSlots:1});
 // The first alert waits for the next run at 10:17. The second recovery takes eight seconds to acknowledge.
 for(const m of [14,17,19,20,21,22,23,24,25,26,27,28,29,30])await tick(time(m,m===25?15000:0));
 const history=await owner(`/api/monitors/${id}/history`);
 assert.equal(history.at(-1).due_at,time(14,-250));
 const incidents=await owner(`/api/monitors/${id}/incidents`);
 assert.deepEqual(incidents.map(i=>[i.startedAt,i.endedAt]),[[time(24,4750),time(28)],[time(14,4750),time(19)]]);
 const deliveries=(await owner('/api/notifications')).deliveries;
 assert.deepEqual(deliveries.map(d=>[d.event.state,d.state,d.attemptHistory[0].finished_at]),[
  ['recovered','accepted',time(28,8000)],['firing','accepted',time(25,15000)],
  ['recovered','accepted',time(19)],['firing','accepted',time(17)],
 ]);
 const jobs=async()=>(await shop.db.prepare('SELECT id,state,attempts FROM notification_jobs ORDER BY id').all()).results;
 const before={jobs:await jobs(),visits,sends:shop.alerts.length};
 assert.deepEqual([before.jobs.length,visits,before.sends],[4,14,4]);

 const event=(from,to,alertedAt)=>({monitorId:id,from,to,alertedAt});
 const partial=event(time(12),time(19),time(15,30000)),a=event(time(24),time(28),time(25,15000)),b=event(time(28),time(29),time(28,30000));
 const checkVerdict=(row,better)=>{
  const [old,current]=[...row.matchAll(/<td data-label="([^"]+)"/g)].map(m=>m[1]);
  const winner=row.match(/class="better">([^<]+)/)?.[1];
  assert.ok(winner&&old&&current);
  assert.equal(winner===old,better==='old');
  assert.equal(winner===current,better==='new');
 };
 const run=async(events,from=time(10),to=time(30))=>{
  const report=await call('dry_runs.run',{from,to,service:'Old pager',events});
  assert.equal(report.refused,undefined);
  const html=await page(report.url),text=html.replaceAll('&#39;',"'");
  assert.ok(text.includes(report.headline));
  for(const line of report.not_compared)assert.ok(text.includes(line));
  for(const example of report.examples){
   const row=text.split(`id="${new URL(example.url).hash.slice(1)}"`)[1]?.split('</tr>')[0];
   for(const value of [example.at,example.old,example.new,example.note].filter(Boolean))assert.ok(row?.includes(value),value);
   checkVerdict(row,example.better);
  }
  for(const measure of report.measures){
   const row=text.split(measure.label)[1]?.split('</tr>')[0];
   for(const value of [measure.old,measure.new].filter(Boolean))assert.ok(row?.includes(`>${value}</td>`),measure.label);
   checkVerdict(row,measure.better);
  }
  assert.deepEqual(await jobs(),before.jobs);
  return {report,html,entry:start=>report.examples.find(e=>e.at===iso(start)),count:pattern=>report.measures.find(m=>pattern.test(m.label))};
 };
 const original=await run([a,b,partial]);
 assert.deepEqual([original.report.cases,original.report.basis],[3,'side_by_side']);
 const p=original.entry(partial.from);
 assert.equal(p.better,'old');
 assert.match(p.note,/10:13:59\.750/);
 assert.match(p.old,/10:15:30/);
 assert.match(p.new,/10:14:04\.750.*10:17:00.*10:19:00/);
 assert.equal(original.entry(a.from).better,'same');
 assert.match(original.entry(a.from).new,/10:25:15/);
 assert.equal(original.entry(b.from).better,'old');
 assert.match(original.entry(b.from).old,/10:28:30/);
 assert.doesNotMatch(original.entry(b.from).new,/10:25:15|10:28:08/);
 assert.equal(original.count(/accepted/i).new,'2');
 assert.deepEqual([original.count(/first/i).old,original.count(/first/i).new],['1','0']);
 assert.deepEqual([original.count(/alone/i).old,original.count(/alone/i).new],['1','0']);

 // Correct the old receipt, not the saved answer. Only this case's comparison changes.
 const corrected=await run([{...partial,alertedAt:time(18,30000)},a,b]);
 assert.notEqual(corrected.report.url,original.report.url);
 assert.match(corrected.entry(partial.from).old,/10:18:30/);
 assert.equal(corrected.entry(partial.from).new,p.new);
 assert.equal(corrected.entry(partial.from).better,'new');
 assert.deepEqual([corrected.count(/first/i).old,corrected.count(/first/i).new],['0','1']);
 assert.equal(corrected.entry(b.from).better,'old');

 // Even without A in the input, its closed incident cannot be borrowed. A real overlap still shares it.
 const alone=await run([b],time(20));
 assert.equal(alone.report.cases,2);
 assert.equal(alone.entry(b.from).better,'old');
 const clipped=await run([a,b],b.from);
 assert.equal(clipped.report.cases,1,'A ended at the start of the period');
 assert.equal(clipped.entry(b.from).better,'old');
 const beforeTrigger=await run([event(time(23),time(24,4750),time(23,30000))],time(20));
 assert.equal(beforeTrigger.report.cases,2,'a trigger at the exclusive end belongs to a separate case');
 assert.equal(beforeTrigger.entry(time(23)).better,'old');
 const overlap=await run([a,{...b,from:b.from-1}],time(20));
 assert.equal(overlap.report.cases,2);
 assert.match(overlap.entry(b.from-1).new,/10:25:15/);
 assert.equal(overlap.entry(b.from-1).better,null);
 assert.equal(overlap.count(/accepted/i).new,'1');
 assert.equal(overlap.count(/covered/i).new,'1');
 assert.equal(overlap.count(/first/i).new,'0');
 // No check covers 10:16–10:17, but the first incident is still open. Time its accepted opening,
 // even in that gap. A difference of exactly one minute counts in either direction.
 const gap=await call('monitors.history',{id,from:time(16),to:time(17)});
 assert.deepEqual([gap.totalChecks,gap.availability.unknownMs,gap.incidents.items.length],[0,minute,1]);
 const stillOpen=await run([event(time(16),time(17),time(16,20_000))],time(16),time(17));
 assert.equal(stillOpen.count(/accepted/i).new,'1');
 assert.equal(stillOpen.entry(time(16)).better,'same');
 assert.match(stillOpen.entry(time(16)).new,/10:17:00/);
 for(const [delta,better] of [[-60000,'old'],[-59000,'same'],[59000,'same'],[60000,'new']]){
  const timed=await run([event(time(16),time(19),time(17,delta))],time(16),time(19));
  assert.equal(timed.entry(time(16)).better,better);
  assert.match(timed.entry(time(16)).new,/10:17:00.*10:19:00/);
  assert.deepEqual([timed.count(/first/i).old,timed.count(/first/i).new],[better==='old'?'1':'0',better==='new'?'1':'0']);
 }
 // The first due time itself belongs to the next interval. A check without a matching trigger cannot supply an alert.
 const due=history.at(-1).due_at;
 const until=async end=>run([{...partial,to:end,alertedAt:time(13)}],time(10),end);
 assert.equal((await until(due)).report.basis,'replay');
 const started=await until(due+1);
 assert.equal(started.report.basis,'side_by_side');
 assert.match(started.entry(partial.from).note,/10:13:59\.750/);
 assert.equal(started.entry(partial.from).better,null);
 assert.match(started.entry(partial.from).new,/no retained check result/i);
 assert.equal(started.count(/accepted/i).new,'0');
 const unknown=await run([partial,a,{...b,alertedAt:undefined}]);
 assert.equal(unknown.entry(b.from).better,null);
 assert.equal(unknown.count(/alone/i).old,'0');

 const early=event(time(1),time(8),time(5)),replay=await run([early],time(0),time(10));
 assert.equal(replay.report.basis,'replay');
 assert.equal(replay.count(/accepted/i).new,'0');
 assert.equal(replay.count(/projected/i).new,'1');
 const mixed=await run([early,partial,a,b],time(0));
 assert.equal(mixed.entry(early.from).better,'new');
 assert.equal(mixed.count(/outages.*project/i).better,null);
 for(const pattern of [/accepted/i,/wait/i,/first/i]){
  assert.deepEqual(mixed.count(pattern),original.count(pattern),'a projection cannot improve the recorded figures');
 }
 assert.equal(mixed.count(/projected.*first/i).new,'1');
 // The first result completes at the exclusive end of this gap. Its old receipt is a fact,
 // but contributes neither a timing pair nor an exclusive alert beside the other cases.
 const gapEvent=event(time(14),time(14,4750),time(14,1000));
 const together=await run([early,partial,gapEvent,a,b],time(0));
 assert.equal(together.entry(gapEvent.from).better,null);
 assert.match(together.entry(gapEvent.from).old,/10:14:01/);
 assert.match(together.entry(gapEvent.from).new,/no retained check result/i);
 assert.deepEqual(together.report.measures.filter(m=>/accepted|wait|first|alone|projected/i.test(m.label)),
  mixed.report.measures.filter(m=>/accepted|wait|first|alone|projected/i.test(m.label)));

 await shop.restart();
 for(const {report,html} of [original,corrected])assert.equal(await page(report.url),html);
 assert.deepEqual({jobs:await jobs(),visits,sends:shop.alerts.length},before);
 assert.deepEqual(await owner(`/api/monitors/${id}/history`),history);
 assert.deepEqual(await owner(`/api/monitors/${id}/incidents`),incidents);
 console.log('PASS dry run across first check and recovery, corrected receipt, overlap, replay, restart and unchanged monitoring and deliveries');
}finally{await shop.close()}
