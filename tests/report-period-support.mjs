import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {PDFDocument} from 'pdf-lib';
import {assertReportSheets} from './report-pdf-support.mjs';

// Follow the monitor's Reports control. Only the delayed read and the 503
// interrupt the real Worker. Every file comes from a browser download.
export async function provePeriodDownloads({origin,cookie,id,end,recovered,reassign,rename}){
 const browser=await chromium.launch({executablePath:process.env.UPTIME_BROWSER_EXECUTABLE});
 try{
  const page=await browser.newPage({timezoneId:'UTC',viewport:{width:1440,height:960}});
  const eq=cookie.indexOf('=');
  await page.context().addCookies([{name:cookie.slice(0,eq),value:cookie.slice(eq+1),url:origin}]);
  const field=name=>page.locator('#report-'+name),week=7*86400000;
  const uptime=field('results').locator('dt:text-is("Uptime") + dd');
  const requests=[];
  const generation=url=>url.pathname===`/api/v1/monitors/${id}/report`&&!url.searchParams.has('format');
  page.on('request',request=>{const url=new URL(request.url());if(generation(url))requests.push(url.search)});
  const generated=()=>field('status').getByText('Report generated.',{exact:true}).waitFor();
  const download=async format=>{
   const pending=page.waitForEvent('download');
   await field(format).click();
   return readFile(await (await pending).path());
  };
  const dates=async to=>{
   await field('from').fill(new Date(to-week).toISOString());
   await field('to').fill(new Date(to).toISOString());
  };
  const selectedProbe=async()=>{
   assert.match(await field('filters').innerText(),/local-b.*Seattle/);
   assert.doesNotMatch(await field('results').innerText(),/Asia-Pacific/);
   assert.match(await field('results').innerText(),/Location: .*Seattle/);
   assert.match(await field('series').locator('figcaption').innerText(),/Seattle/);
   assert.match(await field('chart-title').textContent(),/Seattle/);
   assert.match(await field('series').locator('circle title').first().textContent(),/Seattle/);
   assert.match(await field('series').locator('td[data-label=Location]').first().innerText(),/Seattle/);
  };
  const previous=async()=>{
   assert.match(await field('status').innerText(),/downloads.*previous snapshot/i);
   for(const format of ['json','csv','pdf'])assert.match(await field(format).innerText(),/previous/i);
   await selectedProbe();
   assert.match(await field('filters').innerText(),/Seattle.*1 hour.*Hosting provider.*99.5%/);
  };
  await page.goto(origin+'/app/monitors/'+id+'#reports');
  await field('period').selectOption('7d');await field('generate').click();await generated();
  assert.equal(requests.length,1);
  await field('heading').click();await field('period').selectOption('custom');
  await dates(end-week);
  await field('zone').fill('America/Chicago');await field('location').selectOption('local-b');
  await field('bucket').selectOption('1h');await field('root-cause').selectOption('hosting-provider');
  await field('use-sla').check();await field('sla').fill('99.5');
  await field('generate').click();await generated();
  const first=JSON.parse(await download('json'));
  assert.equal(first.monitor.id,id);
  assert.deepEqual(first.period,{period:'custom',from:end-2*week,to:end-week,timeZone:'America/Chicago',slaTargetPercent:99.5});
  assert.deepEqual([first.availability.uptimePercent,first.latency.statistics.p95Ms],[100,320]);
  const longest=field('results').locator('dt:text-is("Longest Unknown interval") + dd');
  assert.match(await longest.innerText(),/^4\s+d 0\.32\s+s/);
  assert.match(await longest.innerText(),/C[DS]T to .*C[DS]T/);
  assert.deepEqual(await longest.locator('time').evaluateAll(times=>times.map(t=>Date.parse(t.dateTime))),[first.longestUnknown.from,first.longestUnknown.to]);
  await selectedProbe();
  assert.equal(first.latency.location,'local-b');
  assert.equal(first.latency.locationLabel,'Seattle');
  const saved=page.url();
  await field('back').click();await field('generate').waitFor();await reassign();await page.goBack();await generated();
  assert.equal(requests.length,3,'one generation each for the preset, custom range and return');
  assert.equal(requests[2],requests[1],'Back regenerates the selected week and filters');
  assert.match(await field('title').innerText(),/Checkout API/);
  assert.deepEqual(await field('dates').locator('time').evaluateAll(times=>times.map(t=>Date.parse(t.dateTime))),[end-2*week,end-week]);
  assert.equal(await uptime.innerText(),'100%');
  await selectedProbe();
  const restored=JSON.parse(await download('json'));
  assert.equal(restored.monitor.revision,first.monitor.revision+1);
  assert.deepEqual(restored.latency,first.latency);
  await field('heading').click();
  assert.match(await field('location').locator('option:checked').innerText(),/local-b.*now.*Asia-Pacific/i);
  await field('root-cause').selectOption('');
  await previous();
  await field('root-cause').selectOption('hosting-provider');await generated();
  await dates(end);await previous();
  await field('bucket').selectOption('1d');await field('location').selectOption('all');
  await field('root-cause').selectOption('');await field('use-sla').uncheck();await field('zone').fill('UTC');
  const delay=async (action,match,inspect,respond=route=>route.continue())=>{
   const gate=Promise.withResolvers();
   await page.route(match,async route=>{await gate.promise;await respond(route)},{times:1});
   try{
    await Promise.all([page.waitForRequest(request=>match(new URL(request.url()))),field(action).click()]);
    assert.ok(await field(action).isDisabled());
    await inspect();
   }finally{gate.resolve()}
  };
  await delay('generate',generation,async()=>{
   await field('bucket').selectOption('1m');
  });
  await field('status').getByText(/Dates or filters changed/).waitFor();
  assert.equal(await field('bucket').inputValue(),'1m','late success preserves a newer draft');
  assert.equal(page.url(),saved);await previous();
  await field('bucket').selectOption('1d');
  await delay('generate',generation,async()=>{
   await previous();
   const pending=JSON.parse(await download('json'));
   assert.deepEqual(pending.period,first.period);
   assert.deepEqual(pending,restored);
   assert.equal(pending.rootCauseFilter,'hosting-provider');
  },route=>route.fulfill({status:503,json:{error:'Report temporarily unavailable'}}));
  await field('error').getByText('Report temporarily unavailable').waitFor();await previous();
  assert.equal(page.url(),saved);
  const csv=(await download('csv')).toString();
  assert.ok(csv.includes(`policy,${id},Checkout API,${end-2*week},${end-week},America/Chicago,rootCauseFilter,hosting-provider,`));
  assert.doesNotMatch(csv,/Asia-Pacific|,locationLabel,/);
  assert.match(csv,/,bucket,1h,/);assert.match(csv,/,p95Ms,320,ms,local-b,/);assert.match(csv,/,targetPercent,99.5,/);
  const sheets=assertReportSheets(await PDFDocument.load(await download('pdf')),restored).join(' ');
  assert.match(sheets,/Uptime: 100%/);assert.match(sheets,/Location: local-b . resolution: 1h/);assert.match(sheets,/Root-cause filter: hosting-provider/);
  assert.match(sheets,/Seattle/);assert.doesNotMatch(sheets,/Asia-Pacific/);
  assert.ok(await field('error').isVisible(),'downloading does not clear a generation failure');
  await page.addScriptTag({path:'node_modules/axe-core/axe.min.js'});
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:844});await previous();
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   assert.match(await field('results').ariaSnapshot(),/button "Download previous JSON snapshot"/);
   assert.deepEqual(await page.evaluate(async()=>(await axe.run('#monitor-report')).violations.map(v=>v.id)),[]);
  }
  const lateFiles=[];
  const record=file=>lateFiles.push(file.suggestedFilename());
  page.on('download',record);
  await delay('csv',url=>url.searchParams.get('format')==='csv',async()=>{
   await field('generate').click();await generated();
  });
  await field('download-error').getByText(/previous download was canceled/).waitFor();
  page.off('download',record);
  assert.deepEqual(lateFiles,[],'the earlier CSV cannot arrive under the second week');
  assert.equal(requests.length,6);assert.equal(requests[5],requests[4]);
  assert.equal(await uptime.innerText(),'97.12%');
  assert.match(await field('filters').innerText(),/All locations.*1 day.*All categories.*None/);
  assert.equal(await field('error').isVisible(),false);
  const second=JSON.parse(await download('json'));
  assert.deepEqual(second.period,{period:'custom',from:end-week,to:end,timeZone:'UTC',slaTargetPercent:null});
  assert.deepEqual([second.availability.uptimePercent,second.latency.statistics.p95Ms],[97.12,200]);
  assert.match((await download('csv')).toString(),/,uptimePercent,97.12,/);
  assert.equal(second.latency.location,'all');
  assert.equal(await field('series').locator('td[data-label=Location]').first().innerText(),'All locations');
  await field('heading').click();await field('bucket').selectOption('raw');
  await field('generate').click();await generated();
  const raw=JSON.parse(await download('json'));
  assert.equal(raw.latency.statistics.count,278);
  for(const pageNumber of [1,2,3]){
   if(pageNumber>1)await field('series-next').click();
   const places=await field('series').locator('td[data-label=Location]').allInnerTexts();
   assert.deepEqual(places,raw.latency.series.slice((pageNumber-1)*50,pageNumber*50).map(row=>row.locationLabel));
   assert.doesNotMatch(await field('series').innerText(),/Asia-Pacific|North America/);
  }
  await field('back').click();await field('period').selectOption('custom');await field('generate').click();
  await field('from').waitFor();
  assert.equal(await field('from').inputValue(),'');
  assert.equal(requests.length,7,'Choose dates opens the form without generating a report');

  // Slide two minutes around the lone passing minute. The total and uptime
  // stay fixed. Two equal gaps must pick the earlier one.
  const completed=end-10*86400000+320;
  for(const before of [60000,30000]){
   if(before===30000)await field('heading').click();
   const from=completed-before;
   await field('from').fill(new Date(from).toISOString());
   await field('to').fill(new Date(from+120000).toISOString());
   await field('generate').click();await generated();
   assert.equal(await uptime.innerText(),'100%');
   assert.match(await field('results').locator('dt:text-is("Unknown time") + dd').innerText(),/^1\s+min$/);
   assert.match(await longest.innerText(),before===60000?/^1\s+min ·/:/^30\s+s ·/);
   const snapshot=JSON.parse(await download('json'));
   assert.equal(snapshot.availability.unknownMs,60000);
   assert.deepEqual(snapshot.longestUnknown,{from,to:completed,durationMs:before});
   assert.deepEqual(await longest.locator('time').evaluateAll(times=>times.map(t=>Date.parse(t.dateTime))),[from,completed]);
  }

  // The outage recovers at one instant. A period that ends there excludes the check that passed.
  for(const [to,words] of [[recovered+1,/Recovered in period/],[recovered,/Recovered at period end/]]){
   await field('heading').click();
   await field('from').fill(new Date(recovered-120000).toISOString());
   await field('to').fill(new Date(to).toISOString());
   await field('generate').click();await generated();
   assert.match(await field('period-incidents').locator('article h4').first().innerText(),words);
  }
  // Someone renames the monitor while the report is open, and another monitor may take the old title.
  await rename();
  const files={};
  page.on('download',file=>{files[file.suggestedFilename().split('.').at(-1)]=file.suggestedFilename()});
  const open=JSON.parse(await download('json')),renamed=(await download('csv')).toString().split('\r\n').map(line=>line.split(','));
  assert.match(await field('title').innerText(),/Checkout API/);
  assert.ok((await field('monitor').innerText()).includes(id));
  assert.deepEqual([...new Set(renamed.slice(1,-1).map(row=>row.slice(1,3).join()))],[id+',Basket API']);
  const edited=open.monitor.revision+1;
  assert.match(await field('download-note').innerText(),new RegExp('revision '+edited));
  for(const [type,revision] of [['json',edited-1],['csv',edited]])assert.ok(files[type].includes(id)&&files[type].includes('-r'+revision+'-'),files[type]);
 }finally{await browser.close()}
}
