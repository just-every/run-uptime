import {historyFixture,applyHistoryFixture,assertHistoryReport} from './source-history-support.mjs';
import {proveLatencyChecks} from './report-latency-support.mjs';
import {proveReportPartitions} from './report-partition-support.mjs';
import {proveRecurringReports} from './report-recurrences-support.mjs';
import assert from 'node:assert/strict';
import {proveScheduledReports} from './report-schedules-support.mjs';
import {PDFDocument} from 'pdf-lib';
import {provePeriodDownloads} from './report-period-support.mjs';
import {assertReportSheets} from './report-pdf-support.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {startLocalWorker} from './mail-provider-fixture.mjs';
import {signInOwner,testAuthBindings} from './auth-test-support.mjs';
import {migrate} from './probe-native-support.mjs';

// One owner reporting journey through the emitted Worker and its real D1.
// Historical fixtures exercise windows that a live six-second check cannot age into.
const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const persist=await mkdtemp(join(tmpdir(),'uptime-reporting-'));
const minute=60000,day=86400000,end=Date.now()-3600000,from=end-180*minute;
let worker;
try{
 await migrate(persist);
 worker=await startLocalWorker({root,persist,bindings:testAuthBindings});
 const db=await worker.getD1Database('DB'),origin=(await worker.ready).origin;
 const cookie=await signInOwner(origin,{bindings:testAuthBindings,finishFirstRun:true});
 const id=`report-checkout-${end}`,capId=`report-volume-${end}`;
 const definition={name:'Checkout API',service:'Checkout',type:'http',network:'synthetic',url:'http://127.0.0.1:15516/health',
  intervalMs:minute,freshnessMs:2*minute,timeoutMs:2000,retries:1,failureQuorum:2,confirmSlots:2,recoverSlots:2,
  assignments:{'local-a':{runnerId:'east',networkLabel:'Boston'},'local-b':{runnerId:'west',networkLabel:'Seattle'}},
  probes:['local-a','local-b'],assertions:{status:200},enabled:true,maintenanceUntil:0};
 const maintenance={...definition,maintenanceUntil:from+75*minute,
  assignments:{...definition.assignments,'local-a':{runnerId:'central',networkLabel:'Denver'}}};
 const paused={...definition,enabled:false};
 const run=async statements=>{for(let index=0;index<statements.length;index+=80)await db.batch(statements.slice(index,index+80))};
 await run([
  db.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)').bind(id,3,JSON.stringify(paused),end+minute,JSON.stringify({state:'Unknown'})),
  db.prepare('INSERT INTO evidence_generation(monitor_id) VALUES(?)').bind(id),
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(id,1,JSON.stringify(definition),end-14*day),
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(id,2,JSON.stringify(maintenance),from+65*minute),
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(id,3,JSON.stringify(paused),from+165*minute),
 ]);
 const statements=[];
 const addSlot=(slotId,dueAt,revision,frozen,manual=0)=>statements.push(db.prepare(
  'INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,?,?,?,0,0,?)')
  .bind(slotId,id,revision,dueAt,'complete',JSON.stringify(frozen),'fixture',manual));
 const addObservation=(slotId,probe,attempt,dueAt,durationMs,outcome='pass',delay=0)=>{
  const observation={id:`${slotId}:${probe}:${attempt}`,probe,attempt,startedAt:dueAt+delay,completedAt:dueAt+delay+durationMs,durationMs,
   outcome,runnerVersion:'uptime-node/0.1.0',status:outcome==='pass'?200:503,bytes:2,checks:[{assertion:'status',pass:outcome==='pass',reason:'Controlled historical result'}]};
  statements.push(db.prepare('INSERT INTO observations VALUES(?,?,?,?,?)').bind(observation.id,slotId,probe,attempt,JSON.stringify(observation)));
 };
 // The preceding week has a single complete passing slot with distinct latency.
 const earlier=end-10*day;
 addSlot(id+':earlier',earlier,1,definition);
 for(const probe of definition.probes)addObservation(id+':earlier',probe,0,earlier,320);
 for(let index=0;index<150;index++){
  const dueAt=from+(10+index)*minute,slotId=`${id}:${index}`,revision=index<55?1:2;
  addSlot(slotId,dueAt,revision,revision===1?definition:maintenance);
  addObservation(slotId,'local-a',0,dueAt,100,[10,11,12,20].includes(index)?'target_failure':'pass');
  if(index===20)addObservation(slotId,'local-a',1,dueAt,50,'pass',110);
  if(index!==30)addObservation(slotId,'local-b',0,dueAt,200);
 }
 const manual=`${id}:manual`,manualAt=from+150*minute;
 addSlot(manual,manualAt,2,maintenance,1);
 for(const probe of definition.probes)addObservation(manual,probe,0,manualAt,2000);
 // This slot's second probe finishes after the monitor is paused.
 const late=`${id}:late`,pauseAt=from+165*minute;
 addSlot(late,pauseAt-1000,2,maintenance);
 addObservation(late,'local-a',0,pauseAt-1000,400);
 addObservation(late,'local-b',0,pauseAt-1000,1700);
 const event=(key,kind,at)=>({schemaVersion:2,id:`${key}:${kind}`,kind,eventType:kind==='trigger'?'uptime.incident.firing':'uptime.incident.recovered',
  incidentKey:key,state:kind==='trigger'?'firing':'recovered',title:'Checkout API incident',monitorId:id,monitorRevision:1,monitorName:definition.name,
  url:definition.url,slotId:`${id}:10`,observedAt:at,visibility:'private',evidenceRef:`/api/monitors/${id}/history`,explanation:'Controlled scheduled transition',probes:[],consoleUrl:origin});
 const addIncident=(key,started,ended)=>{
  for(const [kind,at] of [['trigger',started],['recovery',ended]]){
   const record=event(key,kind,at);
   statements.push(db.prepare('INSERT INTO outbox(id,monitor_id,slot_id,kind,event) VALUES(?,?,?,?,?)')
    .bind(record.id,id,record.slotId,kind,JSON.stringify(record)));
  }
 };
 addIncident('overlap',from-minute,from+30000);
 addIncident('outage',from+20*minute,from+23*minute);
 addIncident('outside',from-3*minute,from-2*minute);
 // Newer events must not hide the matching incidents behind a latest-100 list.
 for(let index=0;index<101;index++)addIncident(`later-${index}`,end+minute+index*1000,end+minute+index*1000+100);
 await run(statements);

 const params=new URLSearchParams({period:'custom',from:String(from),to:String(end),timeZone:'America/Chicago',sla:'99.9',bucket:'1m'});
 const path=(resource,query=params,monitor=id)=>`/api/v1/monitors/${encodeURIComponent(monitor)}/${resource}?${query}`;
 const get=async(resource,query=params,monitor=id,extra={})=>fetch(origin+path(resource,query,monitor),{headers:{cookie,...extra}});
 assert.equal((await fetch(origin+path('report'))).status,401,'reports require the native owner session');
 const response=await get('report');
 assert.equal(response.status,200,await response.clone().text());
 const report=await response.json();
 assert.deepEqual(report.availability,{
  uptimePercent:97.12,unknownPercent:8.89,notPassingPercent:2.22,observedMs:8339900,upMs:8099900,notPassingMs:240000,
  unknownMs:960100,windowMs:180*minute,pausedMs:15*minute,maintenanceMs:10*minute,
 },'full immutable coverage retains retry failures, the incomplete slot, maintenance, revision and pause boundaries');
 assert.deepEqual(report.longestUnknown,{from,to:from+10*minute+200,durationMs:10*minute+200});
 // The incomplete slot cuts off the preceding check at the one probe's completion.
 // Neither its sample nor the maintenance interval can fill or extend this gap.
 const partial=await (await get('report',new URLSearchParams({from:String(from+12*minute),to:String(from+90*minute)}))).json();
 assert.deepEqual(partial.longestUnknown,{from:from+40*minute+100,to:from+41*minute+200,durationMs:minute+100});
 const tail=await (await get('report',new URLSearchParams({from:String(from+90*minute),to:String(end)}))).json();
 assert.deepEqual(tail.longestUnknown,{from:from+160*minute+200,to:from+165*minute,durationMs:5*minute-200});
 assert.equal(report.period.timeZone,'America/Chicago');
 assert.equal(report.sla.denominatorMs,report.availability.observedMs);
 assert.equal(report.sla.met,false);
 assert.equal(report.sla.allowedNotPassingMs,8339.9);
 assert.equal(report.sla.remainingBudgetMs,-231660.1);
 // The first failure starts when the second probe finishes. Slide a fully
 // observed 330 s window across it. At 99.9% exactly 330 ms may fail.
 const firstFailure=from+20*minute+200;
 for(const [loss,sla,allowed,remaining] of [
  [331,'99.9',330,-1],[330,'99.9',330,0],[329,'99.9',330,1],
  // Both targets exceed the displayed 99.90%, on opposite sides of 329 ms lost.
  [329,'99.9003030303',329.00000001,1e-8],[329,'99.9003030304',328.99999968,-3.2e-7],
 ]){
  const to=firstFailure+loss,query=new URLSearchParams({from:String(to-330000),to:String(to),timeZone:'UTC',sla});
  const snapshot=await (await get('report',query)).json();
  assert.equal(snapshot.availability.notPassingMs,loss);
  assert.equal(snapshot.longestUnknown,null,'both passing and failing checks cover time');
  assert.deepEqual(snapshot.sla,{targetPercent:Number(sla),actualPercent:loss>330?99.89:99.9,
   met:remaining>=0,denominatorMs:330000,allowedNotPassingMs:allowed,remainingBudgetMs:remaining});
  query.set('service',definition.service);
  const service=await (await fetch(origin+'/api/v1/services/report?'+query,{headers:{cookie}})).json();
  assert.deepEqual(service.sla,snapshot.sla);
 }
 assert.deepEqual(report.latency.statistics,{count:278,minMs:50,meanMs:41650/278,p50Ms:100,p95Ms:200,p99Ms:200,maxMs:200});
 assert.deepEqual(report.incidents.map(incident=>[incident.key,incident.durationMs,incident.durationInPeriodMs]),[
  ['overlap',90000,30000],['outage',3*minute,3*minute],
 ],'incident overlap and total duration use durable transitions beyond the recent list');
 assert.equal((await (await get('uptime')).json()).availability.upMs,report.availability.upMs);
 const latency=await (await get('response-times')).json();
 assert.deepEqual(latency.statistics,report.latency.statistics);
 const metricsParams=new URLSearchParams(params);
 metricsParams.delete('bucket');
 metricsParams.set('monitor',id);
 metricsParams.set('format','json');
 const metricsResponse=await fetch(origin+'/api/v1/metrics?'+metricsParams,{headers:{cookie}});
 assert.equal(metricsResponse.status,200,await metricsResponse.clone().text());
 const [rolledUp]=(await metricsResponse.json()).monitors;
 assert.deepEqual(rolledUp.availability,report.availability,'the scrape rollup matches the slot scan through outage, maintenance and pause');
 assert.deepEqual(rolledUp.latency.statistics,report.latency.statistics,'the scrape rollup preserves the exact latency distribution');

 // Split the first failing slot between its two completions. Only latency
 // sees the first result early. Coverage changes when the second finishes.
 const range=(from,to,options={})=>new URLSearchParams({from,to,timeZone:'UTC',bucket:'raw',...options});
 const start=firstFailure-100,cut=firstFailure-50,stop=firstFailure+100;
 const [left,right,whole]=await Promise.all([range(start,cut),range(cut,stop),range(start,stop)]
  .map(async query=>(await get('report',query)).json()));
 assert.deepEqual([...left.latency.series,...right.latency.series],whole.latency.series);
 assert.deepEqual(whole.latency.series.map(p=>[p.at,p.location,p.meanMs]),[[start,'local-a',100],[firstFailure,'local-b',200]]);
 // A 503 is a failure without a timeout. Its passing peer and a later
 // successful retry stay passes, even though their slots were not passing.
 const detailed=async(a,b,options={})=>(await get('response-times',range(a,b,{checks:'1',...options}))).json();
 const pair=await detailed(start,stop);
 assert.deepEqual(pair.statistics,whole.latency.statistics);
 assert.deepEqual(pair.series.map(p=>[p.check.outcome,p.check.status,p.check.timeoutRecorded]),[['target_failure',503,false],['pass',200,false]]);
 assert.deepEqual([...(await detailed(start,cut)).series,...(await detailed(cut,stop)).series],pair.series);
 assert.equal((await detailed(start,cut,{bucket:'1d'})).results.slowestPass,null);
 const retry=await detailed(from+30*minute,from+31*minute,{location:'local-a'});
 assert.deepEqual(retry.series.map(p=>[p.meanMs,p.check.attempt,p.check.outcome]),[[50,1,'pass']]);
 assert.equal(retry.results.slowestPass.slotId,id+':20');
 const tie=await detailed(earlier,earlier+minute,{bucket:'1h'});
 assert.deepEqual([tie.results.passed,tie.results.slowestPass.location],[2,'local-a']);
 assert.equal((await get('response-times',range(start,stop,{checks:'yes'}))).status,400);
 const imported=await get('response-times',range(start,stop,{checks:'1',source:'UptimeRobot'}));
 assert.equal(imported.status,400);assert.match((await imported.json()).error,/UptimeRobot/);
 assert.deepEqual([left,right,whole].map(r=>[r.latency.statistics.count,r.latency.statistics.p50Ms,r.latency.statistics.p95Ms]),
  [[1,100,100],[1,200,200],[2,100,200]]);
 assert.deepEqual([left,right,whole].map(r=>[r.availability.upMs,r.availability.notPassingMs,r.incidentSummary.durationInPeriodMs]),
  [[50,0,50],[50,100,150],[100,100,200]]);
 const selected=range(start,cut,{location:'local-a',bucket:'1m'});
 const point=await (await get('response-times',selected)).json();
 assert.deepEqual(point.statistics,left.latency.statistics);
 assert.deepEqual(point.availableLocations,['local-a']);
 assert.deepEqual(point.series.map(p=>[p.location,p.count,p.p95Ms]),[['local-a',1,100]]);
 const serviceParams=new URLSearchParams(selected);serviceParams.set('service',definition.service);
 const service=await (await fetch(origin+'/api/v1/services/report?'+serviceParams,{headers:{cookie}})).json();
 assert.deepEqual(service.members[0].latency,point);
 assert.deepEqual(service.availability,left.availability);
 const scrape=new URLSearchParams({from:start,to:cut,timeZone:'UTC',monitor:id,format:'json'});
 const [metric]=(await (await fetch(origin+'/api/v1/metrics?'+scrape,{headers:{cookie}})).json()).monitors;
 assert.deepEqual(metric.latency.statistics,point.statistics);
 assert.deepEqual(metric.latency.locations.map(p=>[p.id,p.statistics.count]),[['local-a',1],['local-b',0]]);
 const splitCsv=await (await get('report',selected,id,{accept:'text/csv'})).text();
 assert.match(splitCsv,/^latency,.*,count,1,samples,local-a,/m);
 assert.match(splitCsv,/^latency,.*,p95Ms,100,ms,local-a,/m);
 assert.match(splitCsv,/^latency_series,.*,p95Ms,100,ms,local-a,/m);
 for(const [due,to] of [[from+40*minute,from+41*minute],[pauseAt-1000,pauseAt-100]]){
  const excluded=await (await get('response-times',range(due,to,{location:'local-a'}))).json();
  assert.equal(excluded.statistics.count,0,'a location filter cannot admit a missing or out-of-revision sibling');
 }
 const oneLocation=new URLSearchParams(params);oneLocation.set('location','local-b');oneLocation.set('bucket','5m');
 const location=await (await get('response-times',oneLocation)).json();
 assert.deepEqual(location.statistics,{count:139,minMs:200,meanMs:200,p50Ms:200,p95Ms:200,p99Ms:200,maxMs:200});
 assert.ok(location.series.length<latency.series.length,'larger buckets aggregate samples');
 const mixed=new URLSearchParams(params);mixed.set('location','local-a');mixed.set('bucket','raw');
 const across=(await (await get('report',mixed)).json()).latency;
 assert.equal(across.locationLabel,undefined,'neither location names the entire period');
 assert.deepEqual(new Set(across.series.map(row=>row.locationLabel)),new Set(['Boston','Denver']));
 for(const bucket of ['raw','1h','1d']){
  const query=new URLSearchParams(params);query.set('bucket',bucket);
  const result=await (await get('response-times',query)).json();
  assert.deepEqual(result.statistics,report.latency.statistics,`${bucket} retains the exact sample statistics`);
  assert.equal(result.series.reduce((total,point)=>total+point.count,0),278);
 }
 const csvParams=new URLSearchParams(params);csvParams.set('format','csv');
 const exported=await get('report',csvParams,id,{accept:'text/csv'});
 assert.equal(exported.status,200);assert.match(exported.headers.get('content-type'),/text\/csv/);
 const csv=await exported.text();
 for(const section of ['availability','sla'])for(const [metric,value] of Object.entries(report[section])){
  const row=csv.split('\r\n').find(line=>line.startsWith(section+',')&&line.split(',')[6]===metric);
  assert.ok(row,`CSV includes ${section} ${metric}`);assert.equal(row.split(',')[7],String(value));
 }
 const pdfParams=new URLSearchParams(params);pdfParams.set('format','pdf');
 assert.equal((await fetch(origin+path('report',pdfParams))).status,401,'PDF exports require the native owner session');
 const pdfResponse=await get('report',pdfParams);
 assert.equal(pdfResponse.status,200,await pdfResponse.clone().text());assert.match(pdfResponse.headers.get('content-type'),/application\/pdf/);
 const pdf=await PDFDocument.load(await pdfResponse.arrayBuffer());assert.ok(pdf.getPageCount()>1,'response-time history continues onto subsequent pages');assert.ok(pdf.getTitle().includes(report.monitor.name),'PDF metadata identifies the monitored service');
 assertReportSheets(pdf,report);
 const negotiated=await get('report',params,id,{accept:'application/pdf'});assert.equal(negotiated.status,200);assert.match(negotiated.headers.get('content-disposition'),/attachment/);
 const overviewResponse=await fetch(origin+'/api/overview',{headers:{cookie}});assert.equal(overviewResponse.status,200,await overviewResponse.clone().text());const overview=await overviewResponse.json();
 const sameWindow=new URLSearchParams({from:String(overview.now-day),to:String(overview.now)});
 const sameReport=await (await get('uptime',sameWindow)).json();
 assert.deepEqual(sameReport.availability,overview.monitors.find(monitor=>monitor.id===id).availability.last24h,'console and custom report use the same denominator and SQL');
 for(const period of ['24h','7d','30d','90d'])assert.equal((await get('uptime',new URLSearchParams({period}))).status,200);
 const local=new URLSearchParams({from:'2026-07-01T01:02:03.123',to:'2026-07-01T02:02:03.123'});
 assert.equal((await (await get('uptime',local)).json()).period.from,Date.parse('2026-07-01T06:02:03.123Z'));
 for(const invalid of [{from:String(end),to:String(from)},{period:'constructor'},{timeZone:'America/Unknown'},
  {from:'2026-03-08T02:30',to:'2026-03-08T04:00'},{from:'2025-11-02T01:30',to:'2025-11-02T03:00'}]){
  const query=new URLSearchParams(params);for(const [key,value] of Object.entries(invalid))query.set(key,value);
  assert.equal((await get('uptime',query)).status,400,'invalid periods, zones and DST ambiguity are refused');
 }
 assert.equal((await get('uptime',params,'missing-monitor')).status,404);

 // Opening the console seeds the installation zone. Check the unset default above first.
 const edit=(revision,saved)=>run([
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(id,revision,JSON.stringify(saved),end+minute),
  db.prepare('UPDATE monitors SET revision=?,definition=? WHERE id=?').bind(revision,JSON.stringify(saved),id),
 ]);
 await provePeriodDownloads({origin,cookie,id,end,recovered:from+23*minute,rename:()=>edit(5,{...paused,name:'Basket API'}),reassign:async()=>{
  // A later save reuses the same check IDs, without changing any earlier evidence.
  const moved={...paused,regions:['na','apac'],assignments:{
   'local-a':{runnerId:'east',region:'na',networkLabel:'North America'},
   'local-b':{runnerId:'south',region:'apac',networkLabel:'Asia-Pacific'},
  }};
  await edit(4,moved);
 }});

 // A period with 10,002 samples is allowed at a coarse resolution; raw data is
 // refused in full rather than returning an apparently complete first page.
 // The 100 ms and 200 ms probes straddle each UTC midnight. Their
 // external checks finish after both, across the day boundary.
 const midnight=Math.floor(end/day)*day-7*day,capFrom=midnight-150;
 const assignments=Object.fromEntries(definition.probes.map(probe=>[probe,{...definition.assignments[probe],canaryUrl:'https://external.example.test/'}]));
 const capDefinition=JSON.stringify({...definition,retries:0,assignments});
 await run([
  db.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)').bind(capId,2,JSON.stringify(paused),end+minute,'{"state":"Unknown"}'),
  db.prepare('INSERT INTO evidence_generation(monitor_id) VALUES(?)').bind(capId),
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(capId,1,capDefinition,capFrom-minute),
  db.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(capId,2,JSON.stringify(paused),end),
  db.prepare(`WITH RECURSIVE n(value) AS (SELECT 0 UNION ALL SELECT value+1 FROM n WHERE value<5000)
   INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual)
   SELECT ?||':'||value,?,1,?+value*60000,'complete',?,'fixture',0,0,0 FROM n`).bind(capId,capId,capFrom,capDefinition),
  ...definition.probes.map((probe,index)=>db.prepare(`INSERT INTO observations(id,slot_id,probe,attempt,evidence)
   SELECT id||':'||?,id,?,0,json_object('id',id||':'||?,'probe',?,'attempt',0,'outcome','pass',
    'startedAt',due_at,'completedAt',due_at+CAST(? AS INTEGER),'durationMs',CAST(? AS INTEGER),'runnerVersion','uptime-node/0.1.0',
    'canary',json_object('outcome','pass','completedAt',due_at+300))
   FROM slots WHERE monitor_id=?`).bind(probe,probe,probe,probe,(index+1)*100,(index+1)*100,capId)),
 ]);
 const capParams=new URLSearchParams({from:String(capFrom),to:String(end),bucket:'raw'});
 const refused=await get('response-times',capParams,capId);
 assert.equal(refused.status,400);assert.ok(!('series' in await refused.json()),'oversized data is refused without a partial series');
 capParams.set('bucket','1d');
 const coarse=await get('response-times',capParams,capId);
 assert.equal(coarse.status,200,await coarse.clone().text());
 const full=await coarse.json();assert.equal(full.statistics.count,10002);
 const date=at=>new Date(at).toISOString().slice(0,10);
 const calendar=range(date(midnight),date(midnight+day),{bucket:'1d'});
 const daily=await (await get('report',calendar,capId)).json();
 assert.deepEqual([daily.latency.statistics.count,daily.latency.statistics.p50Ms],[2880,100]);
 assert.deepEqual(daily.latency.series,[full.series.find(p=>p.at===midnight)]);
 // Root-cause filtering changes the incident account, never coverage or SLA.
 const categorize=await fetch(origin+'/api/incidents/'+encodeURIComponent('outage:trigger')+'/root-cause',{method:'PATCH',headers:{cookie,origin,'content-type':'application/json'},body:JSON.stringify({version:0,categoryId:'hosting-provider',text:'Provider disk full'})});
 assert.equal(categorize.status,200,await categorize.clone().text());
 const categoryParams=new URLSearchParams(params);categoryParams.set('rootCause','hosting-provider');
 const filtered=await (await get('report',categoryParams)).json();
 assert.deepEqual(filtered.incidents.map(incident=>incident.key),['outage']);
 assert.deepEqual(filtered.availability,report.availability);assert.deepEqual(filtered.sla,report.sla);
 assert.equal(filtered.rootCauseGroups[0].durationInPeriodMs,3*minute);
 const filteredCsv=await (await get('report',categoryParams,id,{Accept:'text/csv'})).text();assert.ok(filteredCsv.includes('Provider disk full'));
 const incidentPage=async(query)=>{const response=await fetch(origin+'/api/v1/incidents?'+new URLSearchParams({monitor:id,limit:'1',...query}),{headers:{cookie}});assert.equal(response.status,200);return response.json()};
 const firstPage=await incidentPage({}),nextPage=await incidentPage({cursor:firstPage.nextCursor});assert.equal(firstPage.items.length,1);assert.equal(nextPage.items.length,1);assert.notEqual(firstPage.items[0].id,nextPage.items[0].id);
 const causePage=await incidentPage({rootCause:'hosting-provider'});assert.equal(causePage.items[0].id,'outage:trigger');assert.equal(causePage.nextCursor,null);
 assert.equal((await fetch(origin+'/api/v1/incidents?limit=101',{headers:{cookie}})).status,400);
 await proveLatencyChecks({origin,db,definition});
 worker=await proveScheduledReports({worker,persist,origin,cookie,id,params,report});
 await proveReportPartitions();
 await proveRecurringReports();
 console.log('REPORT-001 / READAPI-002 passed: owner period reports, full immutable coverage and incident overlap, SLA denominator, exact CSV/API/console figures, location latency percentiles at every resolution, Chicago DST validation, and oversized raw-series refusal.');
 const sourceFixture=await historyFixture({origin,cookie,db:await worker.getD1Database('DB')});await applyHistoryFixture(sourceFixture);
 const sourceResponse=await fetch(origin+`/api/v1/monitors/${encodeURIComponent(sourceFixture.id)}/report?${sourceFixture.query}`,{headers:{cookie}});assert.equal(sourceResponse.status,200);await assertHistoryReport(sourceFixture,await sourceResponse.json());
}finally{
 await worker?.dispose();
 await rm(persist,{recursive:true,force:true});
}
