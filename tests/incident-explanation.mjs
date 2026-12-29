// An empty incident list, then an unavailable one. The real runner checks only the
// resilience fixture's target and external check. Let the Worker schedule every run.
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {chromium} from 'playwright';
import {fixture} from './resilience/support.mjs';
import {finishSetup} from './auth-test-support.mjs';
import {refreshVisibleOverview} from './plain-monitor-text-support.mjs';

const f=await fixture();
let browser;
try{
 await finishSetup(f.origin,f.cookie);
 const monitor=await f.monitor({name:'Community theatre bookings',runners:[f.first],canary:true,confirmSlots:2,recoverSlots:2,retries:1,freshnessMs:10000});
 const path='/api/monitors/'+monitor.id,url=f.origin+'/app/monitors/'+monitor.id+'#incidents';
 const read=async path=>{const result=await f.request(path);assert.equal(result.status,200);return result.data};
 async function scheduled(status,state,external=200){
  const [current]=(await read('/api/overview')).monitors;
  await wait(Math.max(0,current.nextDue-Date.now()+20));
  f.modes.target=status;f.modes.canary=external;await f.run(f.first);
  const [slot]=await read(path+'/history');
  assert.ok(!slot.manual&&slot.status==='complete'&&slot.due_at===current.nextDue);
  assert.ok(slot.observations.length&&slot.observations.every(o=>o.status===status&&o.canary.status===external));
  assert.equal((await f.state(monitor.id)).state,state);
  return slot;
 }
 const first=await scheduled(503,'Degraded');
 assert.equal(first.observations.length,2,'a retry in one check');
 await scheduled(200,'Healthy');
 const last=await scheduled(503,'Degraded');
 assert.deepEqual(await read(path+'/incidents'),[],'a pass separated the failures');
 await wait(monitor.definition.freshnessMs+50);
 assert.equal((await f.state(monitor.id)).state,'Unknown');
 assert.deepEqual(await read(path+'/incidents'),[]);
 const edited=await f.request(path,{method:'PATCH',body:{...monitor.definition,confirmSlots:1}});
 assert.equal(edited.status,200);
 browser=await chromium.launch({headless:true,executablePath:process.env.UPTIME_BROWSER_EXECUTABLE,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 const i=f.cookie.indexOf('=');
 await context.addCookies([{name:f.cookie.slice(0,i),value:f.cookie.slice(i+1),url:f.origin}]);
 const page=await context.newPage();
 await page.goto(url);
 const panel=page.locator('#monitor-incidents'),summary=page.locator('#incidents > summary');
 await page.locator(`#raw-history [data-slot="${last.id}"]`).waitFor({state:'attached'});
 await panel.getByText(/No confirmed incidents/).waitFor();
 assert.match(await summary.innerText(),/see failed check/);
 assert.match(await page.locator('#edit-confirmSlots summary').innerText(),/1\s+failed check/);
 assert.match(await panel.innerText(),/revision 1 required 2 failed scheduled checks in a row/i);
 assert.match(await panel.innerText(),/external check also passes/);
 assert.match(await panel.innerText(),/Unknown/);
 const link=panel.getByRole('link',{name:'A scheduled check failed'});
 assert.equal(decodeURIComponent(await link.getAttribute('href')),'#history-'+last.id);
 await link.click();
 const check=page.locator(`#raw-history [data-slot="${last.id}"][open]`);
 await check.waitFor();
 assert.match(await check.innerText(),/Got 503; expected 200/);
 assert.match(await check.innerText(),/revision 1 required 2 failed scheduled checks in a row/i);
 assert.match(await check.innerText(),/Retries are part of the same check/);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));

 // Hold the history response until the incident request has failed. A later
 // successful read of checks must never repaint the previous empty answer.
 const failed=page.waitForEvent('requestfailed',r=>r.url()===f.origin+path+'/incidents');
 const interrupt=route=>route.abort();
 const afterFailure=async route=>{await failed;await route.continue()};
 await page.route('**'+path+'/incidents',interrupt);
 await page.route('**'+path+'/history',afterFailure);
 const trigger=await scheduled(503,'Failing');
 const [incident]=await read(path+'/incidents');
 assert.equal(incident.trigger.slotId,trigger.id);
 await refreshVisibleOverview(page);
 await page.locator(`#raw-history [data-slot="${trigger.id}"]`).waitFor({state:'attached'});
 assert.match(await summary.innerText(),/Unavailable/);
 assert.match(await panel.innerText(),/Couldn’t load incident history/);
 assert.doesNotMatch(await panel.innerText(),/No confirmed incidents/);
 // Loss of independent agreement does not establish recovery, or who was told.
 const disagreed=await scheduled(503,'Degraded',503);
 await refreshVisibleOverview(page);
 await page.locator(`#raw-history [data-slot="${disagreed.id}"]`).waitFor({state:'attached'});
 assert.match(await page.locator('#monitor-status').innerText(),/Incident history is unavailable/);
 assert.equal((await read(path+'/incidents'))[0].endedAt,null);
 await page.unroute('**'+path+'/incidents',interrupt);
 await page.unroute('**'+path+'/history',afterFailure);
 await panel.getByRole('button',{name:'Retry'}).click();
 await panel.getByText('Open incident',{exact:true}).waitFor();
 assert.match(await page.locator('#monitor-status').innerText(),/incident is still open/);
 assert.match(await panel.innerText(),/Alert delivery is recorded separately/);
 await panel.getByText('Incident evidence',{exact:true}).click();
 const handoff=await panel.getByRole('link',{name:'Link to this incident'}).getAttribute('href');
 assert.equal(new URL(handoff).origin,f.origin);
 await scheduled(200,'Recovering');
 assert.equal((await read(path+'/incidents'))[0].endedAt,null);
 const recovery=await scheduled(200,'Healthy');
 assert.equal((await read(path+'/incidents'))[0].recovery.slotId,recovery.id);
 const next=await context.newPage();
 await next.setViewportSize({width:1440,height:1000});
 // A direct link for the next shift should survive a failed first read, too.
 await next.route('**'+path+'/incidents',interrupt);
 await next.goto(handoff);
 const record=next.locator('#monitor-incidents');
 const retry=record.getByRole('button',{name:'Retry'});
 await retry.waitFor();
 await next.unroute('**'+path+'/incidents',interrupt);
 await retry.click();
 await record.getByText('Recovered incident',{exact:true}).waitFor();
 await record.locator('details[data-incident][open]').waitFor();
 assert.match(await record.innerText(),/Failure confirmed · revision 2/);
 assert.match(await record.innerText(),/Recovery confirmed · revision 2/);
 await next.reload();
 await record.locator('details[data-incident][open]').waitFor();
 assert.deepEqual((await read('/api/notifications')).deliveries,[]);
 console.log('Incident explanation passed: separated failures, saved rule, interrupted read, retry and confirmed recovery.');
}finally{try{await browser?.close()}finally{await f.close()}}
