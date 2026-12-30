import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

// Person-facing text stays readable; raw definitions remain in the API and exports.
export async function assertPlainMonitorText(region,named=''){
 // `named` is the one ID a period report shows on purpose, once: it tells two reports with the same title apart.
 const visible=(await region.innerText()).replace(named,'');
 assert.doesNotMatch(visible,/\blocal-[a-z]\b|\bself-[0-9a-f-]{36}\b|\b[A-Z][A-Z0-9]*(?:-[A-Z]+)*-\d{3}\b|\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|[{}]/,'visible monitor text has no internal location/clause IDs or JSON payload');
}

const overviewRequest=request=>new URL(request.url()).pathname==='/api/overview'&&request.method()==='GET';
const overviewFinished=(page,predicate)=>page.waitForEvent('requestfinished',{predicate,timeout:15000});
export async function nextOverviewPoll(page){
 const finished=overviewFinished(page,overviewRequest);
 const advance=async()=>{
  // A refresh can be rescheduled after the first timer fires while an
  // action's reconciliation is finishing. Let the real request settle
  // between clock advances, under the same wall-clock timeout.
  for(;;){
   await page.clock.fastForward('01:05');
   await page.clock.setSystemTime(Date.now());
   if(await Promise.race([finished,new Promise(resolve=>setTimeout(resolve,100))]))return;
  }
 };
 const [request]=await Promise.all([finished,advance()]);
 return request.response();
}
// The console folds a visible-tab refresh into a read already in flight (public/action-feedback.mjs), so a dispatch only
// starts a fresh unconditional read when none is pending. The dispatch reports whether it started one; when it did not,
// wait for the pending read to end and dispatch again, so the returned read always began after this call.
export async function refreshVisibleOverview(page){
 await page.bringToFront();
 let ended=()=>{},fresh=()=>{};
 const onFinished=request=>{
  if(!overviewRequest(request))return;
  ended();
  if(!request.headers()['if-none-match'])fresh(request);
 };
 page.on('requestfinished',onFinished);
 try{
  for(const end=Date.now()+15000;Date.now()<end;){
   const freshRead=new Promise(resolve=>{fresh=resolve}),pendingEnded=new Promise(resolve=>{ended=resolve});
   const {hidden,started}=await page.evaluate(()=>{
    if(document.hidden)return {hidden:true,started:false};
    const fetchRead=window.fetch;let started=false;
    window.fetch=(input,init)=>{if(String(input).startsWith('/api/overview')&&!init?.headers?.['if-none-match'])started=true;return fetchRead.call(window,input,init)};
    try{document.dispatchEvent(new Event('visibilitychange'))}finally{window.fetch=fetchRead}
    return {hidden:false,started};
   });
   assert.ok(!hidden,'the console is visible before requesting a refresh');
   if(started){
    const response=await (await Promise.race([freshRead,new Promise((_,reject)=>setTimeout(()=>reject(new Error('the fresh overview read did not finish')),Math.max(1,end-Date.now())))])).response();
    assert.ok(response.ok(),'returning to the visible console reads fresh data');
    return;
   }
   await Promise.race([pendingEnded,new Promise(resolve=>setTimeout(resolve,250))]);
  }
  assert.fail('the console never started a fresh overview read');
 }finally{page.off('requestfinished',onFinished)}
}
export async function waitForMonitorState(page,state,{timeout=30000}={}){
 const status=page.locator('#monitor-state').filter({hasText:state}),end=Date.now()+timeout;
 while(Date.now()<end&&!await status.isVisible()){
  await refreshVisibleOverview(page);
  if(!await status.isVisible())await page.waitForTimeout(1000);
 }
 await status.waitFor({timeout:1000});
}

// Extends the existing owner monitor journey: the incident is produced by a real scheduled runner and target control.
// Changing today's status rule while the incident remains open must not change the expectation shown for its saved slot.
export async function provePlainMonitorEvidence(page,origin,monitor){
 const current=async()=>(await (await page.request.get(origin+'/api/overview')).json()).monitors.find(m=>m.id===monitor.id);
 const save=async definition=>assert.equal((await page.request.patch(origin+`/api/monitors/${monitor.id}`,{headers:{origin},data:definition})).status(),200);
 const control=async mode=>assert.equal((await page.request.post('http://127.0.0.1:15481/control',{data:{mode}})).status(),200);
 const saved={...monitor.definition,assertions:{...monitor.definition.assertions,status:['200-299']}};
 await save(saved);const reviewed=await current();
 // Wait for the changed definition's real passing slot before causing its failure.
 let slots=[];
 for(const end=Date.now()+30000;Date.now()<end;await page.waitForTimeout(500)){
  slots=await (await page.request.get(origin+`/api/monitors/${monitor.id}/history`)).json();
  if(slots.some(s=>s.revision===reviewed.revision&&s.status==='complete'&&s.observations.every(o=>o.outcome==='pass')))break;
 }
 assert.ok(slots.some(s=>s.revision===reviewed.revision&&s.status==='complete'&&s.observations.every(o=>o.outcome==='pass')),'reviewed status range has a real passing check');
 try{
  await control('failing');await waitForMonitorState(page,'Failing');
  await page.evaluate(()=>{location.hash='incidents'});
  const incident=page.locator('#monitor-incidents');
  await incident.getByText('Incident evidence',{exact:true}).first().click();
  const events=await (await page.request.get(origin+`/api/monitors/${monitor.id}/incidents`)).json();
  const trigger=events[0].trigger;assert.equal(trigger.monitorRevision,reviewed.revision);
  slots=await (await page.request.get(origin+`/api/monitors/${monitor.id}/history`)).json();
  const slot=slots.find(s=>s.id===trigger.slotId),failed=slot.observations.find(o=>o.checks.some(c=>c.assertion==='status'&&!c.pass));
  assert.ok(failed,'incident has a retained failed HTTP status');
  const check=page.locator(`#raw-history details[data-slot="${slot.id}"]`);
  await check.locator('summary').click();await assertPlainMonitorText(check);
  assert.doesNotMatch(await check.innerText(),/target_failure|runner_error|body-absent/,'attempt results use readable rule names');
  await save(monitor.definition);
  await refreshVisibleOverview(page);
  const evidence=incident.locator('details[open]').first();
  await assertPlainMonitorText(evidence);
  const words=await evidence.innerText(),expected=slot.definition.assertions.status.map(String).join(', ').replaceAll('-','–');
  assert.ok(words.includes(String(failed.status))&&words.includes(expected),'incident names the measured status and its original expected range after an edit');
  for(const assignment of Object.values(slot.definition.assignments))assert.ok(words.includes(assignment.networkLabel),'incident names the assigned place');
  await page.evaluate(()=>{location.hash='details'});const details=page.locator('#details');await details.locator('dt').first().waitFor();
  assert.ok(await details.locator('dt').count()>0,'saved details have labelled values');
  await assertPlainMonitorText(details);
  assert.equal(await details.locator('pre').count(),0,'saved details never render a raw payload');
  assert.deepEqual((await current()).definition,monitor.definition,'the full saved criteria remain available through the API');
 }finally{await control('healthy')}
 await waitForMonitorState(page,'Healthy');
 await provePeriodReport(page,origin,monitor);
 return current();
}

// Part of the same owner journey: the existing signed scheduled incident and
// measured samples must remain readable after opening a report and returning.
export async function provePeriodReport(page,origin,monitor){
 await page.evaluate(()=>{location.hash='reports'});
 await page.locator('#report-generate').waitFor();
 const sideWidth=await page.locator('.monitor-column-side').evaluate(node=>node.getBoundingClientRect().width);
 assert.equal(await page.locator('.monitor-column-side #report-results').count(),0,'the monitor keeps only the report control');
 await page.locator('#report-period').selectOption('7d');await page.locator('#report-generate').click();
 await page.locator('#report-results .report-snapshot').waitFor();
 assert.equal(await page.locator('#report-period').inputValue(),'7d','the selected period opens in the report view');
 const report=page.locator('#report-results');
 assert.equal(await page.locator('#monitor-page').count(),0,'generating a report opens a dedicated view');
 const reportWidth=await report.evaluate(node=>node.getBoundingClientRect().width);
 assert.ok(reportWidth>sideWidth*2,'the report uses the wide content area outside the side column');
 assert.equal(await page.locator('.monitor-column-side #report-results').count(),0);
 await page.locator('.report-options > summary').click();
 await page.locator('#report-period').selectOption('24h');await page.locator('#report-bucket').selectOption('raw');
 await page.locator('#report-use-sla').check();
 const response=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/report')&&r.ok());
 await page.locator('#report-generate').click();const snapshot=await (await response).json();
 await page.locator('#report-status').getByText('Report generated.',{exact:true}).waitFor();
 await report.getByText('Incident evidence',{exact:true}).first().click();await assertPlainMonitorText(report,monitor.id);
 assert.ok(await report.locator('td[data-label=Location]').count()>0,'report contains measured location samples');
 assert.ok((await report.locator('td[data-label=Location]').allInnerTexts()).every(value=>Object.values(monitor.definition.assignments).some(a=>a.networkLabel===value)),'report samples name their assigned places');
 assert.ok(snapshot.incidents.length>0&&snapshot.sla&&snapshot.availability.observedMs>0,'the report retains incident, SLA and coverage figures');
 assert.doesNotMatch(await report.innerText(),/\([−\-]?[\d,.]+\s*(?:seconds?|s|ms|milliseconds?)\)/i,'durations have no second parenthesised numerical form');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'report and its table fit the page');
 await page.addScriptTag({path:join(process.cwd(),'node_modules/axe-core/axe.min.js')});
 assert.deepEqual((await page.evaluate(()=>axe.run(document))).violations.map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})),[],'report remains accessible');
 const generated=await report.locator('time').first().getAttribute('datetime');
 const poll=await nextOverviewPoll(page);
 assert.ok(poll.ok()||poll.status()===304,'the report revalidates through the overview');
 assert.equal(await report.locator('time').first().getAttribute('datetime'),generated,'polling preserves the generated snapshot');
 for(const format of ['json','csv','pdf']){
  const downloaded=page.waitForEvent('download');await page.locator(`#report-${format}`).click();
  const data=await readFile(await (await downloaded).path());
  if(format==='json')assert.deepEqual(JSON.parse(data),snapshot,'JSON downloads the exact displayed snapshot');
  if(format==='csv')assert.ok(data.toString().includes(String(snapshot.availability.observedMs)),'CSV retains exact duration figures');
  if(format==='pdf')assert.ok(data.subarray(0,5).equals(Buffer.from('%PDF-')),'PDF remains downloadable');
 }
 // Proof at both widths; assertions above run once at the journey's 1440 width.
 if(process.env.UPTIME_SCREENSHOTS){
  const out=process.env.UPTIME_SCREENSHOTS;await mkdir(out,{recursive:true});
  const proof=[];
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:width===390?844:1000});await page.evaluate(()=>scrollTo(0,0));
   await page.screenshot({path:join(out,`report-${width}.png`),fullPage:true});
   proof.push(await report.evaluate(node=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,reportWidth:node.getBoundingClientRect().width,insideSideColumn:Boolean(node.closest('.monitor-column-side')),doubledDurations:node.innerText.match(/\([\d,.]+ seconds\)/g)??[]})));
  }
  await writeFile(join(out,'report-layout.json'),JSON.stringify(proof,null,2)+'\n');
  await page.setViewportSize({width:1440,height:900});
 }
 await page.locator('#report-back').click();await page.locator('#report-generate').waitFor();
 assert.equal(await page.locator('#monitor-page #report-results').count(),0,'the monitor never grows by the generated report');
 assert.equal(await page.locator('#monitor-page .report-snapshot').count(),0);
 await checkCustomReport(page,snapshot);
 await page.locator('#report-back').click();await page.locator('#report-generate').waitFor();
}

// Reuse a measured completion, so the first UTC day contains a sample right at the requested start.
export async function checkCustomReport(page,raw){
 const from=raw.latency.series[0].at,to=raw.period.to;
 await page.locator('#report-period').selectOption('custom');await page.locator('#report-generate').click();
 await page.locator('#report-from').fill(new Date(from).toISOString());
 await page.locator('#report-to').fill(new Date(to).toISOString());
 await page.locator('#report-bucket').selectOption('1d');await page.locator('#report-generate').click();
 const download=async format=>{
  const pending=page.waitForEvent('download');await page.locator('#report-'+format).click();
  return readFile(await (await pending).path(),'utf8');
 };
 const report=JSON.parse(await download('json'));
 assert.deepEqual([report.period.from,report.period.to],[from,to]);
 const days=report.latency.series;
 assert.equal(days[0]?.at,new Date(from).setUTCHours(0,0,0,0),'the UTC grouping key survives a partial day');
 assert.equal(days.reduce((sum,day)=>sum+day.count,0),report.latency.statistics.count);
 const rows=await page.locator('#report-series tbody tr').evaluateAll(rows=>rows.map(row=>[
  ...Array.from(row.querySelectorAll('time'),time=>Date.parse(time.dateTime)),Number(row.cells[2].textContent),
 ]));
 assert.equal(rows[0]?.[0],from,'the first sample at the inclusive start is in the displayed interval');
 assert.deepEqual(rows,days.map(day=>[Math.max(from,day.at),Math.min(to,day.to),day.count]));
 const windows=(await download('csv')).split('\r\n').filter(line=>line.startsWith('latency_window,')).map(line=>{
  const [bucket,,,start,end]=line.split(',').slice(-6);
  return [Number(bucket),Number(start),Number(end)];
 });
 assert.deepEqual(windows,days.map(day=>[day.at,Math.max(from,day.at),Math.min(to,day.to)]));
}
