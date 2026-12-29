import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {PDFDocument} from 'pdf-lib';
import {browserSignIn} from './auth-test-support.mjs';
import {assertPlainMonitorText} from './plain-monitor-text-support.mjs';
import {assertReportSheets} from './report-pdf-support.mjs';

// A second session investigates two busy hours after the first spike has
// fallen outside Recent checks. A timeout takes exactly as long as a pass.
export async function proveLatencyChecks({origin,db,definition}){
 const minute=60000,day=1440*minute,id='shop-cart';
 const start=Math.floor(Date.now()/day)*day-day+17*60*minute,earlier=start-18*day;
 const current={...definition,name:'Willow Cart',service:'Shop',timeoutMs:5000,retries:0};
 const old={...current,probes:['local-a','local-c'],assignments:{
  'local-a':{runnerId:'central',networkLabel:'Denver'},'local-c':current.assignments['local-b'],
 }};
 const statements=[],add=(sql,...args)=>statements.push(db.prepare(sql).bind(...args));
 add('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)',id,2,JSON.stringify(current),Date.now()+day,'{"state":"Unknown"}');
 add('INSERT INTO evidence_generation(monitor_id) VALUES(?)',id);
 for(const [from,revision,d] of [[earlier,1,old],[start,2,current]]){
  add('INSERT INTO revisions VALUES(?,?,?,?)',id,revision,JSON.stringify(d),from-day);
  for(let i=0;i<120;i++){
   if(i===33||i===34)continue;
   const due=from+i*minute,slot='cart-'+revision+'-'+i;
   add("INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,'complete',?,'fixture',0,0,0)",slot,id,revision,due,JSON.stringify(d));
   for(const [n,probe] of d.probes.entries()){
    if(i===35&&n===1)continue;
    const timeout=i===41&&n===0;
    const durationMs=n===0?({9:5000,10:3456,35:4600,41:5000}[i]??100):i===85?2800:140;
    const result={id:slot+'-'+probe,probe,attempt:0,startedAt:due,completedAt:due+durationMs,durationMs,runnerVersion:'uptime-node/0.1.0',
     ...timeout?{outcome:'target_failure',checks:[{assertion:'timeout',pass:false,reason:'Probe timeout check failed'}]}:
      {outcome:'pass',status:200,bytes:2,checks:[{assertion:'status',pass:true,reason:'HTTP 200'}]}};
    add('INSERT INTO observations VALUES(?,?,?,?,?)',result.id,slot,probe,0,JSON.stringify(result));
   }
  }
 }
 for(let i=0;i<statements.length;i+=80)await db.batch(statements.slice(i,i+80));
 const browser=await chromium.launch({executablePath:process.env.UPTIME_BROWSER_EXECUTABLE});
 try{
  const page=await browser.newPage({timezoneId:'UTC',viewport:{width:1440,height:960}});
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await browserSignIn(page,origin,{bootstrap:false});
  const field=name=>page.locator('#report-'+name),series=field('series');
  const download=async format=>{
   const pending=page.waitForEvent('download');
   await field(format).click();
   return readFile(await (await pending).path());
  };
  const generated=()=>field('status').getByText('Report generated.',{exact:true}).waitFor();
  const generate=async(from,to,bucket,location,zone='UTC')=>{
   if(!await field('from').isVisible())await field('heading').click();
   await field('from').fill(new Date(from).toISOString());await field('to').fill(new Date(to).toISOString());
   await field('zone').fill(zone);await field('bucket').selectOption(bucket);await field('location').selectOption(location);
   const pending=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/report'));
   await field('generate').click();await generated();return (await pending).json();
  };
  await page.goto(origin+'/app/monitors/'+id+'#reports');
  await field('period').selectOption('custom');await field('generate').click();await field('from').waitFor();
  const report=await generate(start,start+120*minute,'1h','all');
  // 120 slots less two absent and one incomplete, two locations each.
  const {latency}=report;
  assert.equal(latency.statistics.count,234);
  assert.deepEqual([latency.statistics.p50Ms,latency.statistics.p95Ms,latency.statistics.p99Ms,latency.statistics.maxMs],[140,140,3456,5000]);
  assert.deepEqual(latency.series.map(p=>[p.count,p.p95Ms,p.maxMs]),[[114,140,5000],[120,140,2800]]);
  assert.deepEqual(latency.results?.slowestPass,{slotId:'cart-2-9',revision:2,location:'local-a',locationLabel:'Boston',at:start+9*minute+5000,durationMs:5000});
  assert.deepEqual(latency.series.map(p=>[p.results.passed,p.results.failed,p.results.timeouts,p.results.slowestPass.location]),[[113,1,1,'local-a'],[120,0,0,'local-b']]);
  assert.equal(report.slow.slowMs,0);
  assert.match(await field('results').innerText(),/visitors/i);
  assert.match(await series.locator('tbody tr').last().innerText(),/Seattle/);
  assert.match(await field('chart-description').textContent(),/5,000 ms/);
  await assertPlainMonitorText(field('results'));
  assert.equal(await series.locator('.report-peak').count(),2);
  const csv=String(await download('csv'));
  assert.match(csv,/^latency_slowest_pass,.*slotId,cart-2-9,,local-a,/m);
  assert.match(csv,/^latency_results,.*timeouts,1,samples,all,/m);
  assert.doesNotMatch(csv,/\[object Object\]/);
  const sheets=assertReportSheets(await PDFDocument.load(await download('pdf')),report).join(' ');
  assert.match(sheets,/Slowest pass: 5000 ms at .*Boston.*check cart-2-9/);
  await series.getByRole('link',{name:/raw samples/i}).first().click();await generated();
  assert.equal(await field('bucket').inputValue(),'raw');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'report-response-times');
  await assertPlainMonitorText(field('results'));
  const row=slot=>series.locator('tbody tr').filter({hasText:slot});
  assert.match(await row('cart-2-9').filter({hasText:'Boston'}).innerText(),/Passed.*200/);
  await field('peak-row').locator('summary').click();
  assert.match(await field('peak-row').innerText(),/cart-2-9/);
  await field('series-next').click();
  assert.match(await row('cart-2-41').filter({hasText:'Boston'}).innerText(),/Timed out/);
  assert.match(await row('cart-2-41').filter({hasText:'Seattle'}).innerText(),/Passed/);
  const raw=JSON.parse(await download('json')).latency;
  assert.deepEqual(raw.results,latency.series[0].results);
  assert.deepEqual(raw.series.find(p=>p.check.timeoutRecorded).check,
   {slotId:'cart-2-41',revision:2,attempt:0,outcome:'target_failure',status:null,timeoutRecorded:true});
  assert.match(String(await download('csv')),/^latency_check,.*timeoutRecorded,true,,local-a,/m);
  const clipped=await generate(start+10*minute,start+42*minute,'1h','local-a');
  assert.deepEqual([clipped.latency.statistics.maxMs,clipped.latency.results.slowestPass.durationMs],[5000,3456]);
  const gap=await generate(start+33*minute,start+36*minute,'raw','local-a');
  assert.equal(gap.latency.results.slowestPass,null);
  assert.equal(gap.latency.statistics.count,0);assert.match(await series.innerText(),/Response time is Unknown/);
  await generate(earlier,earlier+120*minute,'1d','all');
  const historic=await generate(earlier,earlier+120*minute,'1h','local-c');
  assert.equal(historic.latency.results.slowestPass.at,earlier+85*minute+2800);
  await page.reload();await generated();
  assert.equal(await field('location').inputValue(),'local-c');
  assert.match(await series.innerText(),/Seattle/);
  // Clip the last minute to just the peak, then follow the link across
  // pages in a different zone. Preserve the historical location and bounds.
  const limit=earlier+85*minute+2801;
  await generate(earlier,limit,'1m','local-c','America/Chicago');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Show in table'}).click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'report-peak-row');
  assert.match(await field('peak-row').innerText(),/2,800 ms/);
  await field('peak-row').getByRole('link',{name:/raw samples/i}).click();await generated();
  const drilled=JSON.parse(await download('json'));
  assert.deepEqual([drilled.period.from,drilled.period.to,drilled.period.timeZone],[earlier+85*minute,limit,'America/Chicago']);
  assert.deepEqual([drilled.latency.location,drilled.latency.statistics.count,drilled.latency.results.slowestPass.slotId],['local-c',1,'cart-1-85']);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  assert.deepEqual(await page.evaluate(async()=>(await axe.run('#monitor-report')).violations.map(v=>v.id)),[]);
  const at=earlier+9*minute+5000;
  const narrow=await generate(at,at+1,'raw','local-a');
  assert.equal(narrow.latency.statistics.count,1);
  assert.equal(narrow.latency.series[0].locationLabel,'Denver');
  assert.deepEqual(narrow.latency.series[0].check,{slotId:'cart-1-9',revision:1,attempt:0,outcome:'pass',status:200,timeoutRecorded:false});
  assert.match(await series.innerText(),/Denver/);assert.doesNotMatch(await series.innerText(),/Boston/);
  // The same probe moved. The wider range must not apply today's label to both days.
  for(const [period,labels] of [['7d',['Boston']],['30d',['Denver','Boston']]]){
   await field('heading').click();await field('period').selectOption(period);await field('bucket').selectOption('1d');
   await field('generate').click();await generated();
   const {latency}=JSON.parse(await download('json'));
   assert.deepEqual(latency.series.map(p=>p.results.slowestPass.locationLabel),labels);
   assert.equal(latency.locationLabel,labels.length===1?'Boston':undefined);
   assert.deepEqual(latency.series.map(p=>[p.count,p.results.passed,p.results.timeouts]),labels.map(()=>[117,116,1]));
  }
  console.log('Latency replay passed: 234 samples, p95 140 ms, 233 passes, 1 timeout, empty gap, retired location and historical revision.');
 }finally{await browser.close()}
}
