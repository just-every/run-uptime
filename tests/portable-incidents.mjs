import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {PDFDocument} from 'pdf-lib';
import {assertReportSheets} from './report-pdf-support.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';
import {drillTarget} from './disposable-check-target.mjs';

// Use independent installations and signed scheduled results. Only the target's network edge is synthetic.
const installation=prove=>withDrillInstallation(async f=>{
 const client={origin:f.origin,cookie:f.cookie,request:fetch};
 await freshFactor(client);
 const http=nativeHttp(client);
 const tool=async(name,args)=>{
  const result=(await f.c.tool('uptime.'+name,args)).result;
  assert.equal(result.isError,false,name);
  return result.structuredContent;
 };
 await prove({...f,http,tool});
});
const run=async({http,directory},prove)=>{
 const target=await drillTarget(http,directory);
 try{await prove(target)}finally{await target.close()}
};
let id,trigger,through,open,recovered,sparse,moved;
const incidents=()=>'/api/monitors/'+id+'/incidents';
const period=(from,to)=>new URLSearchParams({from,to,timeZone:'UTC'});
const report=(from,to)=>'/api/v1/monitors/'+id+'/report?'+period(from,to);
const list=(from,to)=>'/api/v1/incidents?monitor='+id+'&'+new URLSearchParams({from,to});
await installation(f=>run(f,async target=>{
 const {json}=f.http;
 await json('/api/notifications/destinations',{name:'Local desk',enabled:true,kind:'email',address:'desk@example.test'});
 const definition={...target.definition,enabled:true};
 ({id}=await json('/api/monitors',definition));
 await target.check(id,503);
 [trigger]=await json(incidents());
 await target.check(id,503);
 open=await json('/api/archive');
 through=JSON.parse(open.payload.tables.monitors[0].state).evaluatedAt;
 assert.ok(through>trigger.startedAt);
 assert.ok(open.payload.productTables.notification_jobs.length);
 // An edit can leave an open key without a saved evaluation, as can older history.
 await json('/api/monitors/'+id,{...definition,service:'Checkout'},{method:'PATCH'});
 sparse=await json('/api/archive');
 await target.check(id,200);
 recovered=await json('/api/archive');
}));

async function consoleHistory({origin,cookie}){
 const browser=await chromium.launch({executablePath:process.env.UPTIME_BROWSER_EXECUTABLE});
 try{
  const page=await browser.newPage(),eq=cookie.indexOf('=');
  await page.context().addCookies([{name:cookie.slice(0,eq),value:cookie.slice(eq+1),url:origin}]);
  const url=origin+'/app/monitors/'+id;
  await page.goto(url);
  const fold=page.locator('#incidents');
  await fold.locator('.incident-record').waitFor({state:'attached'});
  assert.equal(await fold.evaluate(e=>e.open),false);
  assert.match(await fold.locator('summary').first().innerText(),/Restored history/);
  await fold.locator('summary').first().click();
  const record=fold.locator('.incident-record');
  assert.match(await record.innerText(),/Recovery unknown.*imported history/);
  assert.doesNotMatch(await record.textContent(),/Open incident|Still open|Ongoing/);
  await record.locator('[data-incident-work]').click();
  const dialog=page.locator('#incident-work-dialog');
  await dialog.locator('.incident-timeline').waitFor();
  assert.match(await dialog.innerText(),/Restored history through/);
  assert.equal(await dialog.locator('[data-incident-action]:visible').count(),0);
  await page.getByRole('button',{name:'Close incident notes',exact:true}).click();
  await page.goto(url+'#reports');
  await page.locator('#report-generate').click();
  const row=page.locator('.report-incident');
  assert.match(await row.innerText(),/Recovery unknown.*imported history/);
  assert.doesNotMatch(await row.innerText(),/Ongoing|Still open|Recovered in period/);
 }finally{await browser.close()}
}
const none={count:0,durationInPeriodMs:0};
await installation(async f=>{
 const {http:{json,send},tool}=f;
 await json('/api/restore',{archive:open});
 const [saved]=await json(incidents());
 const [paused]=(await json('/api/overview')).monitors;
 assert.equal(paused.definition.enabled,false);
 assert.equal(paused.state.notificationOpen,false);
 assert.equal(saved.imported,true);
 assert.deepEqual(saved.trigger,trigger.trigger);
 assert.deepEqual([saved.historyThrough,saved.durationMs,saved.endedAt,saved.recovery],[through,through-trigger.startedAt,null,null]);
 const detail=await json('/api/v1/incidents/'+encodeURIComponent(trigger.id));
 assert.deepEqual([detail.machineState,detail.status,detail.sourceState,detail.nextDue,detail.resolvedAt],['historical','historical','open',null,null]);
 assert.equal(detail.durationSeconds,saved.durationMs/1000);
 assert.deepEqual(detail.timeline.filter(e=>['recovery','closed'].includes(e.kind)),[]);
 assert.equal((await send('/api/incidents/'+encodeURIComponent(trigger.id)+'/actions',{kind:'resolve',version:detail.version})).status,409);
 assert.equal((await tool('incidents.list',{monitorId:id})).items.length,0);
 assert.equal((await tool('incidents.read',{id:trigger.id})).historyThrough,through);

 const from=through-1000,to=through+1000,window={id,from,to};
 const boundary=await json(report(from,to));
 assert.deepEqual(boundary.incidentSummary,{count:1,durationInPeriodMs:1000});
 assert.equal(boundary.rootCauseGroups[0].durationInPeriodMs,1000);
 assert.equal(boundary.incidents[0].ongoingAtEnd,false);
 assert.deepEqual((await json(report(through,to))).incidentSummary,none);
 assert.deepEqual((await json(list(through,to))).items,[]);
 const query=list(from,to);
 assert.deepEqual((await json(query+'&state=open')).items,[]);
 const [row]=(await json(query+'&state=historical')).items;
 assert.deepEqual([row.id,row.source,row.historyThrough,row.durationSeconds],[trigger.id,'restored Uptime history',through,detail.durationSeconds]);
 assert.ok((await (await send(query+'&format=csv')).text()).includes('restored Uptime history,'+through));
 const csv=await (await send(report(from,to)+'&format=csv')).text();
 assert.ok(csv.includes(',durationInPeriodMs,1000,ms,')&&csv.includes(',historyThrough,'+through+',ms,'));
 const pdf=await PDFDocument.load(await (await send(report(from,to)+'&format=pdf')).arrayBuffer());
 assert.match(assertReportSheets(pdf,boundary).join(' '),/last source evidence, recovery unknown/);
 const [item]=(await tool('monitors.history',window)).incidents.items;
 assert.deepEqual([item.restored,item.endedAt,item.recoveryId,item.overlapFrom,item.overlapTo],[true,null,null,from,through]);
 assert.equal((await tool('incidents.list',{monitorId:id,from,to})).items[0].status,'historical');
 assert.deepEqual((await tool('reports.read',window)).incidentSummary,boundary.incidentSummary);
 const metrics=await json('/api/v1/metrics?format=json&monitor='+id+'&'+period(from,to));
 assert.deepEqual(metrics.monitors[0].incidents,boundary.incidentSummary);
 await consoleHistory(f);

 await run(f,async target=>{
  const resume=definition=>json('/api/monitors/'+id,{...target.definition,enabled:true,...definition},{method:'PATCH'});
  await resume({freshnessMs:60000});
  await target.check(id,503);
  const [local]=await json(incidents());
  assert.equal(local.imported,false);
  assert.equal(local.endedAt,null);
  assert.deepEqual((await tool('incidents.list',{monitorId:id})).items.map(i=>i.id),[local.id]);
  assert.deepEqual((await json('/api/v1/incidents?state=open')).items.map(i=>i.id),[local.id]);
  await resume({intervalMs:60000,freshnessMs:90000});
  await target.check(id,200);
  const [closed,original]=await json(incidents());
  assert.ok(closed.recovery);
  assert.deepEqual(original,saved);
  const from=closed.endedAt+10,to=from+30000;
  await delay(to-Date.now()+50);
  const later=await json(report(from,to));
  assert.equal(later.availability.upMs,30000);
  assert.deepEqual(later.incidentSummary,none);
  assert.deepEqual(later.rootCauseGroups,[]);
  assert.deepEqual((await json(list(from,to))).items,[]);
  assert.deepEqual((await tool('incidents.list',{monitorId:id})).items,[]);
  assert.deepEqual((await tool('monitors.history',{id,from,to})).incidents.items,[]);
  const both=await json(report(trigger.startedAt,to));
  assert.deepEqual(both.incidentSummary,{count:2,durationInPeriodMs:saved.durationMs+closed.durationMs});
  await resume({enabled:false});
  const account=await json('/api/v1/incidents/'+encodeURIComponent(trigger.id));
  assert.deepEqual(account.timeline,detail.timeline,'a receiver pause cannot attach to the source incident');
  const after=moved=await json('/api/archive');
  assert.ok(after.payload.productTables.notification_destinations.every(d=>!d.enabled));
  assert.equal(after.payload.productTables.notification_jobs.length,open.payload.productTables.notification_jobs.length);
  assert.ok(after.payload.productTables.notification_jobs.every(j=>j.state==='imported-inactive'));
  assert.deepEqual(after.payload.tables.outbox.map(o=>o.kind),['trigger','trigger','recovery']);
 });
});
for(const archive of [recovered,sparse,moved])await installation(async({http:{json}})=>{
 await json('/api/restore',{archive});
 const [incident]=await json(incidents());
 const start=trigger.startedAt,now=Date.now();
 assert.deepEqual((await json(report(archive.payload.createdAt,now))).incidentSummary,none);
 if(archive===moved){
  const [,original]=await json(incidents());
  assert.equal(original.historyThrough,through,'a second restore cannot extend the first source interval');
  assert.equal(incident.endedAt,incident.recovery.observedAt);
  assert.deepEqual((await json(report(through,incident.startedAt))).incidentSummary,none);
 }else if(archive===recovered){
  assert.ok(incident.recovery);
  assert.equal(incident.endedAt,incident.recovery.observedAt);
  assert.deepEqual((await json(report(start,now))).incidentSummary,{count:1,durationInPeriodMs:incident.endedAt-start});
 }else{
  assert.deepEqual([incident.historyThrough,incident.durationMs,incident.recovery],[start,0,null]);
  assert.deepEqual((await json(report(start,start+1))).incidentSummary,{count:1,durationInPeriodMs:0});
  assert.deepEqual((await json(list(start+1,now))).items,[]);
 }
});
console.log('PASS portable incidents, exact evidence boundary, native recovery, 30s passing, sparse and recovered controls');
