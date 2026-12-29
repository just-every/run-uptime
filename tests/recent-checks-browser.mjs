// Run with node tests/recent-checks-browser.mjs. Set UPTIME_SCREENSHOTS to a directory to keep the cards.
// As in alert-presentation-support.mjs, serve the console's shell, modules and styles from the working directory
// to Chromium with fictional API responses. No runner, sign-in or live target.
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
  const card=page.locator('#recent-checks'),all=card.locator('#all-checks > summary');
  const short=card.locator('[data-key="recent-first"]'),summary=card.locator('#history-first'),attempt=card.locator('[data-slot="first"] .attempt-group');
  const capture=async view=>{
   assert.ok(await card.evaluate(el=>document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth&&
    [...el.querySelectorAll('.check-result,.result-label,.check-detail')].every(n=>n.scrollWidth<=n.clientWidth+1)),
    `${view} fits at ${width}px, including the result beside the disclosure arrow`);
   if(process.env.UPTIME_SCREENSHOTS)await card.screenshot({animations:'disabled',path:join(process.env.UPTIME_SCREENSHOTS,`checks-${width}-${view}.png`)});
  };
  // Both facts must be visible and accessible even before opening the disclosure.
  const explanation=async row=>{
   const detail=row.locator('.check-detail'),result=row.locator('.check-result.unknown');
   await detail.waitFor();
   const external=await detail.locator('span').innerText();
   const target=(await detail.innerText()).replace(external,'').trim();
   const tree=await row.ariaSnapshot();
   assert.equal(await result.innerText(),'Unknown');
   for(const fact of [await result.innerText(),target,external]){
    assert.ok(/\p{L}/u.test(fact)&&tree.includes(fact),tree);
   }
   return {target,external};
  };
  await page.goto(origin+path);
  await short.waitFor();await page.evaluate(()=>document.fonts.ready);
  const name=await card.getByRole('heading').innerText();
  assert.ok(name.trim()&&await card.and(page.getByRole('region',{name,exact:true})).isVisible());
  const compact=await short.innerText(),blocked=await explanation(short);await capture('compact');
  await all.press('Enter');
  assert.deepEqual(await explanation(summary),blocked);
  assert.ok((await summary.innerText()).includes(definition.assignments.east.networkLabel));
  await capture('closed');
  assert.ok(await attempt.isHidden());
  await summary.press('Space');await attempt.waitFor();await capture('open');
  assert.equal(await page.locator('#monitor-state').innerText(),'Unknown');
  assert.equal(await card.locator('.ui-strip .ui-dot.unknown').count(),1);
  const [observed]=first.observations;
  const passed=attempt.locator('.attempt-line .ui-result.passed');
  assert.ok(await passed.isVisible());
  assert.ok(blocked.target.toLowerCase().includes((await passed.innerText()).toLowerCase()));
  assert.ok((await attempt.locator('.attempt-line').innerText()).includes(String(observed.status)));
  assert.deepEqual((await attempt.locator('.attempt-checks').innerText()).match(/\d+/g)?.map(Number),[observed.status,definition.assertions.status]);
  assert.ok((await attempt.locator('.canary-result').innerText()).includes(observed.canary.checks[0].reason));
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
  assert.deepEqual(await card.evaluate(async el=>(await axe.run(el)).violations.map(v=>v.id)),[]);

  // Reopen after three missed intervals. The next successful check must leave the old evidence and disclosure intact.
  answers=snapshots(start+4*minute,[first]);await page.reload();
  await short.waitFor();
  assert.equal(await short.innerText(),compact);
  const overdue=card.locator('#recent-rows li').filter({has:page.locator('.check-result.overdue')});
  assert.equal(parseInt(await overdue.locator('.recent-detail').innerText()),resumed.missed_count);
  await all.press('Enter');await summary.press('Space');
  answers=snapshots(start+4*minute+10000,[resumed,first]);await refreshVisibleOverview(page);
  await card.locator('#history-resumed').waitFor();
  assert.equal(await page.locator('#monitor-state').innerText(),'Healthy');
  assert.ok(await card.locator('[data-kind="passed"] #history-resumed .check-result.passed').isVisible());
  assert.equal(await card.locator('.slot-missed[data-count="3"]').count(),1);
  assert.ok(await summary.evaluate(el=>el===document.activeElement&&el.parentNode.open));
  assert.deepEqual(await explanation(summary),blocked);
  await capture('return');
  await page.keyboard.press('Enter');assert.ok(await attempt.isHidden());
  // The resumed check shares a minute with the end of the missed run, so all three clocks now show seconds.
  await all.press('Space');
  const clock=short.locator('time');
  assert.equal(await clock.getAttribute('datetime'),new Date(observed.completedAt).toISOString());
  assert.equal(await clock.innerText(),await clock.evaluate(el=>new Date(el.dateTime).toLocaleTimeString()));
  assert.deepEqual(await explanation(short),blocked);

  // The same HTTP 503 belongs to different requests. Only a target failure gets a red result.
  const external=slot('external',start+5*minute+400,pass,fail),target=slot('target',start+6*minute+600,fail,pass);
  answers=snapshots(start+6*minute+10000,[target,external,resumed,first]);await page.reload();
  const rejected=await explanation(card.locator('[data-key="recent-external"]'));
  assert.equal(rejected.target,blocked.target);
  assert.notEqual(rejected.external,blocked.external);
  assert.ok((await card.locator('[data-key="recent-target"] .check-result.failed').innerText()).includes(String(target.observations[0].status)));
  await all.press('Enter');
  assert.deepEqual(await explanation(card.locator('#history-external')),rejected);
  assert.deepEqual((await card.locator('#history-target .check-result.failed .ui-mono').allInnerTexts()).map(Number),[target.observations[0].status,definition.assertions.status]);
  await card.locator('#history-external').press('Enter');
  const comparison=card.locator('[data-slot="external"] .canary-result');
  assert.ok((await comparison.innerText()).includes(String(external.observations[0].canary.status)));
  await card.locator('#history-external').press('Enter');
  await capture('failures');

  // Run now queues a manual check. Follow its id through the history poll and the refreshed list.
  const manual={...slot('manual',start+6*minute+9000,pass,unavailable),manual:1};
  const state=await page.locator('#monitor-state').innerText();
  let queued=0;
  await page.route(origin+api+'/run',route=>{
   assert.equal(route.request().method(),'POST');
   queued++;
   answers[api+'/history']=[manual,...answers[api+'/history']];
   return route.fulfill({json:{slotId:manual.id}});
  });
  await page.locator('#run-monitor').click();
  const notice=page.locator('#action-notice[data-state="success"]');
  await notice.waitFor({timeout:10000});
  assert.equal(queued,1);
  assert.equal(await notice.innerText(),'Unknown · Target passed from '+definition.assignments.east.networkLabel+' · '+blocked.external);
  assert.ok(await notice.evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.deepEqual(await explanation(card.locator('#history-manual')),blocked);
  await all.press('Enter');
  assert.equal(await card.locator('[data-key="recent-manual"] .check-result.unknown').innerText(),'Unknown · manual');
  assert.equal(await page.locator('#monitor-state').innerText(),state);
  await capture('manual');
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('Recent checks passed at 1440, 390 and 320 px through reload, a gap, a new passing check and Run now.');
}finally{await browser.close()}
