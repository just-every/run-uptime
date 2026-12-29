// Run with node tests/recent-checks-browser.mjs. Set UPTIME_SCREENSHOTS to a directory to keep the cards.
// As in alert-presentation-support.mjs, serve the console's shell, modules and styles from the working directory
// to Chromium with read-only snapshots. No runner, sign-in or live target.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {evaluate} from '../src/domain/policy-evaluation.mjs';
import {refreshVisibleOverview} from './plain-monitor-text-support.mjs';

const require=createRequire(import.meta.url);
const origin='http://127.0.0.1',path='/app/monitors/practice',api='/api/monitors/practice';
const shell=await readFile('src/ui/console.html','utf8');
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Uptime</title>
 ${['app-theme','style','notifications','sections','monitor-page'].map(name=>`<link rel="stylesheet" href="/${name}.css">`).join('')}</head>
 <body>${shell}<script type="module">import '/app.js';dispatchEvent(new Event('uptime:console-mount'))</script></body></html>`;
const start=Date.UTC(2026,10,16,11,58,44),minute=60000,canaryUrl='https://comparison.example.test/';
const definition={name:'Local practice',url:'https://practice.example.test/health',type:'http',enabled:true,intervalMs:minute,
 timeoutMs:5000,freshnessMs:2*minute,retries:0,assertions:{status:200},failureQuorum:1,confirmSlots:1,recoverSlots:1,probes:['east'],
 assignments:{east:{networkLabel:'Portland',canaryUrl}}};
const pass=at=>({probe:'east',attempt:0,outcome:'pass',status:200,startedAt:at,completedAt:at+100,durationMs:100,
 checks:[{assertion:'status',pass:true,reason:'Expected 200'}]});
const unavailable=at=>({...pass(at),outcome:'runner_error',status:null,checks:[{assertion:'network',pass:false,reason:'Name lookup unavailable'}]});
const fail=at=>({...pass(at),outcome:'target_failure',status:503,checks:[{assertion:'status',pass:false,reason:'Expected 200, received 503'}]});
function slot(id,due_at,target,external,missed_count=0){
 const at=due_at+missed_count*minute;
 return {id,revision:1,definition,due_at,manual:0,status:'complete',missed_count,observations:[{...target(at+200),canary:external(at)}]};
}
const first=slot('first',start,pass,unavailable),resumed=slot('resumed',start+minute+200,pass,pass,3);
function snapshots(now,history){
 const [latest]=history,[attempt]=latest.observations;
 const monitor={id:'practice',definition,revision:1,nextDue:attempt.startedAt+minute,externalCheck:{url:canaryUrl},
  state:evaluate(definition,latest.observations,{},now),availability:{lastCheckAt:attempt.completedAt}};
 return {'/api/overview':{now,runner:{hosted:false,runners:[]},monitors:[monitor]},[api+'/history']:history,
  [api+'/revisions']:[{revision:1,definition,start}],[api+'/incidents']:[],[api+'/alert-route']:{readyCount:0,recipients:[]}};
}
const browser=await chromium.launch({headless:true,executablePath:process.env.UPTIME_BROWSER_EXECUTABLE,args:['--no-sandbox']});
try{
 for(const width of [1440,390,320]){
  const page=await browser.newPage({viewport:{width,height:844},locale:'en-US',timezoneId:'UTC'}),errors=[];
  let answers=snapshots(start+10000,[first]);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url());
   if(request.method()==='GET'&&url.origin===origin){
    if(url.pathname===path)return route.fulfill({contentType:'text/html',body:html});
    if(Object.hasOwn(answers,url.pathname))return route.fulfill({json:answers[url.pathname]});
    if(/\.(?:m?js|css|svg|woff2)$/.test(url.pathname))return route.fulfill({path:'public'+url.pathname});
   }
   errors.push(request.method()+' '+url.pathname);return route.abort();
  });
  const card=page.getByRole('region',{name:'Recent checks'}),all=card.locator('#all-checks > summary');
  const short=card.locator('[data-key="recent-first"]'),summary=card.locator('#history-first'),attempt=card.locator('[data-slot="first"] .attempt-group');
  const capture=async view=>{
   assert.ok(await card.evaluate(el=>document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth&&
    [...el.querySelectorAll('.check-result,.result-label,.check-detail')].every(n=>n.scrollWidth<=n.clientWidth+1)),
    `${view} fits at ${width}px, including the result beside the disclosure arrow`);
   if(process.env.UPTIME_SCREENSHOTS)await card.screenshot({animations:'disabled',path:join(process.env.UPTIME_SCREENSHOTS,`checks-${width}-${view}.png`)});
  };
  await page.goto(origin+path);
  await short.waitFor();await page.evaluate(()=>document.fonts.ready);
  const compact=await short.innerText(),compactTree=await short.ariaSnapshot();await capture('compact');
  await all.press('Enter');
  const closed=await summary.innerText(),closedTree=await summary.ariaSnapshot();await capture('closed');
  assert.ok(await attempt.isHidden());
  await summary.press('Space');await attempt.waitFor();await capture('open');
  assert.equal(await page.locator('#monitor-state').innerText(),'Unknown');
  assert.equal(await card.locator('.ui-strip .ui-dot.unknown').count(),1);
  for(const text of [compact,closed,compactTree,closedTree]){
   assert.match(text,/Unknown.*Target passed.*External check could not run/s);
   assert.doesNotMatch(text,/No passing result/);
  }
  assert.equal(await summary.locator('.check-result.unknown').innerText(),'Unknown');
  assert.match(closed,/Scheduled check.*Portland/);
  assert.match(await attempt.innerText(),/Passed.*HTTP 200.*Got 200; expected 200.*External check: Could not run.*Name lookup unavailable/s);
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
  assert.deepEqual(await card.evaluate(async el=>(await axe.run(el)).violations.map(v=>v.id)),[]);

  // Reopen after three missed intervals. The next successful check must leave the old evidence and disclosure intact.
  answers=snapshots(start+4*minute,[first]);await page.reload();
  await short.waitFor();
  assert.equal(await short.innerText(),compact);
  assert.match(await card.locator('#recent-rows').innerText(),/Overdue.*3 checks/s);
  await all.press('Enter');await summary.press('Space');
  answers=snapshots(start+4*minute+10000,[resumed,first]);await refreshVisibleOverview(page);
  await card.locator('#history-resumed').waitFor();
  assert.equal(await page.locator('#monitor-state').innerText(),'Healthy');
  assert.match(await card.locator('#history-resumed').innerText(),/Passed.*Scheduled check/s);
  assert.equal(await card.locator('.slot-missed[data-count="3"]').count(),1);
  assert.ok(await summary.evaluate(el=>el===document.activeElement&&el.parentNode.open));
  assert.match(await summary.innerText(),/Unknown.*Target passed.*External check could not run/s);
  await capture('return');
  await page.keyboard.press('Enter');assert.ok(await attempt.isHidden());
  // The resumed check shares a minute with the end of the missed run, so all three clocks now show seconds.
  await all.press('Space');
  assert.equal(await short.locator('time').getAttribute('datetime'),new Date(start+300).toISOString());
  assert.equal(await short.innerText(),compact.replace('11:58 AM','11:58:44 AM'));
  assert.equal(await short.locator('.check-result.unknown').innerText(),'Unknown');

  // The same HTTP 503 belongs to different requests. Only a target failure gets a red result.
  const external=slot('external',start+5*minute+400,pass,fail),target=slot('target',start+6*minute+600,fail,pass);
  answers=snapshots(start+6*minute+10000,[target,external,resumed,first]);await page.reload();
  assert.match(await card.locator('[data-key="recent-external"]').innerText(),/Unknown.*Target passed.*External check failed/s);
  assert.match(await card.locator('[data-key="recent-target"] .check-result.failed').innerText(),/Failed · 503/);
  await all.press('Enter');
  assert.match(await card.locator('#history-external').innerText(),/Unknown.*Target passed.*External check failed/s);
  assert.match(await card.locator('#history-target .check-result.failed').innerText(),/Failed.*HTTP 503.*\(expected 200\)/s);
  await capture('failures');
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('Recent checks passed at 1440, 390 and 320 px through reload, a gap and a new passing check.');
}finally{await browser.close()}
