import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from 'playwright';
const require=createRequire(import.meta.url);
// Check the visible references against the saved delivery, including when a destination has since changed.
async function checkRecord(row,d){
 assert.ok(await row.locator('.sent-record').isVisible());
 const fields=await row.locator('.sent-record > div').evaluateAll(lines=>Object.fromEntries(lines.map(line=>
  [line.querySelector('dt').innerText,line.querySelector('dd').textContent])));
 assert.equal(fields['Event ID'],d.eventId);
 assert.equal(fields['Delivery ID'],d.id);
 assert.equal(fields['Destination ID'],d.destinationId);
 assert.equal(fields.Attempts,String(d.attempts));
 const summary=await row.locator('summary').innerText();
 assert.ok(summary.includes(d.destinationName));
 assert.equal(await row.locator('summary time').getAttribute('datetime'),new Date(d.createdAt).toISOString());
 assert.equal(await row.locator('.sent-record time').getAttribute('datetime'),new Date(d.event.observedAt).toISOString());
 if(d.event.kind==='test'){
  assert.match(summary,/^Test message/);
  assert.match(fields.Purpose,/did not change a monitor or incident/);
  assert.equal(fields['Incident ID'],undefined);
  assert.equal(fields['Monitor ID'],undefined);
 }else if(['trigger','reminder','recovery'].includes(d.event.kind)){
  assert.match(summary,/^Incident/);
  assert.equal(fields['Monitor ID'],d.event.monitorId);
  assert.equal(fields['Incident ID'],d.event.incidentKey);
  assert.equal(fields['Event reason'],d.event.explanation);
 }
}
// Extends the drill's real send/restore journey; all states come from public owner reads.
export async function proveAlertPresentation({origin,cookie,notes,mode,destinationId}){
 const browser=await chromium.launch({headless:true,...(process.env.UPTIME_BROWSER_EXECUTABLE?{executablePath:process.env.UPTIME_BROWSER_EXECUTABLE}:{}),args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
 const output=process.env.UPTIME_PLAIN_STATES_PROOF_DIR;
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const separator=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,separator),value:cookie.slice(separator+1),url:origin}]);
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.name));
 try{
  await page.goto(origin+'/app');
  if(new URL(page.url()).pathname==='/setup'){await page.getByRole('button',{name:'Continue',exact:true}).click();await page.waitForURL(url=>url.pathname.startsWith('/app'))}
  await page.goto(origin+'/app/settings/alerts');await page.locator('.sent-row').first().waitFor();
  const all=page.locator('#all-sent-alerts');if(await all.count()&&!await all.evaluate(e=>e.open))await all.locator(':scope > summary').click();
  const own=mode==='disabled'||mode==='refused'?notes.deliveries.filter(d=>d.destinationId===destinationId&&d.event.kind==='test')
   :notes.deliveries.filter(d=>mode==='imported'||d.destinationId===destinationId&&d.code===(mode==='development'?'mail_development':d.code)&&d.state==='accepted');
  assert.ok(own.length,'the presentation proof has actual deliveries');
  if(mode==='development'){
   assert.equal(notes.mailSuppressed,true,'uses the real development mail adapter');
   const notice=await page.locator('.alert-clauses').innerText();assert.match(notice,/simulat/i);assert.match(notice,/no email.*(?:leaves|sent)/i);
   assert.ok(own.some(d=>d.event.kind==='test'));assert.ok(own.some(d=>d.event.kind==='trigger'));assert.ok(own.some(d=>d.event.kind==='recovery'));
  }
  for(const delivery of own){
   const row=page.locator(`[data-key="delivery-${delivery.id}"]`);await row.waitFor();
   const pill=await row.locator('.ui-pill').innerText();assert.ok(pill.trim());assert.notEqual(pill,delivery.state,'stored state codes are translated');assert.doesNotMatch(pill,/[_-]/);
   await row.locator('summary').click();const reason=await row.locator('.sent-body').innerText();
   await checkRecord(row,delivery);
   if(mode==='development'){assert.match(pill,/simulat/i);assert.match(reason,/no email.*(?:left|sent)/i)}
   if(mode==='imported'){assert.equal(delivery.state,'imported-inactive');assert.match(reason,/import|restor/i);assert.match(reason,/held|will not.*sent|replay/i);assert.ok(!reason.includes(delivery.state))}
   if(mode==='hosted'){assert.doesNotMatch(pill,/simulat/i);assert.doesNotMatch(reason,/no email.*(?:left|sent)/i)}
   if(mode==='disabled'){
    assert.equal(pill,'Not sent');assert.match(reason,/destination was disabled/i);
    assert.match(reason,/enabling it again won’t send this test/i);assert.match(reason,/Send test/);
   }
   if(mode==='refused'){
    assert.match(pill,/^Failed/);assert.match(reason,/relay refused/i);assert.match(reason,/no retry/i);
    assert.doesNotMatch(reason,/next try/i);
   }
  }
  if(mode==='imported'){
   const incident=own.find(d=>d.event.kind==='trigger'&&d.state==='imported-inactive');assert.ok(incident);
   const heldLabel=await page.locator(`[data-key="delivery-${incident.id}"] .ui-pill`).innerText();
   await page.goto(origin+'/app/monitors/'+encodeURIComponent(incident.event.monitorId));
   const fold=page.locator('#incidents');if(!await fold.evaluate(e=>e.open))await fold.locator(':scope > summary').click();
   const notes=page.locator('[data-incident-work]').first();await notes.click();
   await page.locator('.incident-timeline').waitFor();
   const timeline=page.locator('.incident-timeline'),text=await timeline.innerText();
   assert.ok(!text.includes('imported-inactive'),'restored incident history never shows the stored inactive code');
   const outcomeRows=timeline.locator('li').filter({has:page.locator('strong',{hasText:/notification outcome|escalation outcome|delivery resolution/})});
   assert.ok(await outcomeRows.count());
   for(const outcome of await outcomeRows.locator('.incident-prose').allTextContents())assert.doesNotMatch(outcome,/[_-]/,'notification outcomes are readable states');
   const imported=own.find(d=>d.state==='imported-inactive'&&d.event.monitorId===incident.event.monitorId);
   assert.ok(imported);assert.ok(text.includes(heldLabel),'timeline uses the same held state as Settings Alerts');
   if(output)for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await outcomeRows.filter({hasText:heldLabel}).first().scrollIntoViewIfNeeded();await page.screenshot({path:join(output,`imported-incident-${width}.png`),fullPage:true})}
   await page.setViewportSize({width:1440,height:1000});
   await page.getByRole('button',{name:'Close incident notes',exact:true}).click();
   await page.goto(origin+'/app/settings/alerts');await page.locator('.sent-row').first().waitFor();
  }
  if(mode==='development'){
   const destination=page.locator(`[data-key="destination-${destinationId}"]`);assert.match(await destination.innerText(),/simulat/i);assert.match(await destination.innerText(),/no email.*sent/i);
  }
  await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});assert.deepEqual((await page.evaluate(()=>axe.run(document))).violations.map(v=>v.id),[]);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'alerts fit at the assertion width');
  if(output){await mkdir(output,{recursive:true});for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.screenshot({path:join(output,`${mode}-alerts-${width}.png`),fullPage:true})}await page.setViewportSize({width:1440,height:1000})}
  if(mode==='development'){
   await page.locator(`[data-edit-destination="${destinationId}"]`).click();const dialog=page.getByRole('dialog');await dialog.locator('.latest-test > summary').first().click();
   const facts=await dialog.locator('.drill-lines > div').evaluateAll(rows=>rows.map(row=>row.innerText));assert.equal(facts.length,3);assert.match(facts[1],/simulat/i);assert.match(facts[1],/no email.*(?:left|sent)/i);assert.match(facts[2],/not confirmed/i);
   if(output)for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.screenshot({path:join(output,`development-drill-${width}.png`),fullPage:true})}
  }
  if(mode==='disabled'){
   await page.locator(`[data-edit-destination="${destinationId}"]`).click();
   const dialog=page.getByRole('dialog');
   assert.equal(await dialog.getByRole('checkbox',{name:'Enabled',exact:true}).isChecked(),false);
   await dialog.getByText('Latest test',{exact:true}).click();
   const facts=await dialog.locator('.drill-lines dd').allInnerTexts();
   assert.match(facts[0],/Not sent.*disabled/);
   assert.deepEqual(facts.slice(1),['Nothing was sent.','No confirmation link was sent.']);
   for(const width of [1440,390]){
    await page.setViewportSize({width,height:844});
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth));
   }
  }
  assert.deepEqual(errors,[]);
  if(output)await writeFile(join(output,`${mode}-alerts.json`),JSON.stringify({journey:'proveAlertPresentation',mode,result:'passed',assertionWidth:1440,proofWidths:[1440,390],deliveries:own.length,overflow:false,axeViolations:0,recipientReceiptSeparate:true,...(mode==='imported'?{readableIncidentTimeline:true}: {})},null,2)+'\n');
 }finally{await context.close();await browser.close()}
}

// Run this file directly to review saved rows offline. Use the console's real document markup, app, Settings route
// and refresh. Only GETs for local assets and fictional snapshots are allowed. There is no sender or session.
if(import.meta.main){
 const now=Date.parse('2026-03-09T13:00Z'),yesterday=Date.parse('2026-03-08T20:00Z'); // 23-hour day in New York
 const test={id:'test:1',kind:'test',eventType:'uptime.notification.test',observedAt:now-1000};
 const drill={...test,id:'drill:1',eventType:'uptime.notification.drill',observedAt:now-2000};
 const alarm={id:'shop-a:trigger',kind:'trigger',monitorId:'shop-a',incidentKey:'incident:shop-a',title:'Down: Test message <West>',observedAt:yesterday,explanation:'HTTP 503 at <checkout> & payment'};
 const other={...alarm,id:'shop-b:trigger',monitorId:'shop-b',incidentKey:'incident:shop-b',explanation:'Connection timed out'};
 const recovery={...other,id:'shop-b:recovery',kind:'recovery',title:'Recovered: Test message <West>',observedAt:yesterday+60000,explanation:'Checks passed'};
 const old={...alarm,id:'shop-a:earlier',incidentKey:'incident:earlier',observedAt:yesterday-4*86400000};
 const delivery=(event,destinationId,kind,state,attempts,status)=>({event,eventId:event.id,id:event.id+':'+destinationId,
  destinationName:'Night desk',destinationId,kind,createdAt:event.observedAt,state,attempts,status,attemptHistory:[]});
 const deliveries=[delivery(test,'desk-a','webhook','queued',0),delivery(drill,'desk-b','slack','rejected',1,400),
  delivery(recovery,'desk-a','webhook','accepted',1,202),delivery(other,'desk-a','webhook','accepted',1,202),
  delivery(alarm,'desk-c','webhook','accepted',1,202),delivery(alarm,'desk-b','slack','uncertain',1,500),
  delivery(alarm,'desk-d','email','accepted',1),{...delivery(old,'desk-d','email','rejected',0),code:'destination_disabled'}];
 const snapshots={
  '/api/overview':{now,runner:{hosted:false},access:{role:'admin'},notifications:{deliveries,destinations:[]}},
  '/api/alert-route':{mode:'all',destinations:[],destinationIds:[],overrides:[]},
  '/api/routing/teams':{teams:[]},'/api/access/members':[],'/api/routing/recipient':{destinations:[],teams:[]},
 };
 const shell=await readFile('src/ui/console.html','utf8'),origin='http://127.0.0.1',path='/app/settings/alerts';
 const browser=await chromium.launch({executablePath:process.env.UPTIME_BROWSER_EXECUTABLE,headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({locale:'en-US',timezoneId:'America/New_York'}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
   const req=route.request(),url=new URL(req.url());
   if(req.method()==='GET'&&url.origin===origin){
    if(url.pathname===path)return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Alerts</title>
     ${['app-theme','style','notifications','sections'].map(name=>`<link rel="stylesheet" href="/${name}.css">`).join('')}</head>
     <body>${shell}<script type="module">import '/app.js';dispatchEvent(new Event('uptime:console-mount'))</script></body></html>`});
    if(Object.hasOwn(snapshots,url.pathname))return route.fulfill({json:snapshots[url.pathname]});
    if(/\.(?:m?js|css|svg|woff2)$/.test(url.pathname))return route.fulfill({path:'public'+url.pathname});
   }
   errors.push(req.method()+' '+url.pathname);return route.abort();
  });
  const card=page.getByRole('region',{name:'Sent alerts'}),rows=card.locator('.sent-row'),all=card.locator('#all-sent-alerts > summary');
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:width===390?844:1000});
   await page.clock.setFixedTime(new Date(now));
   if(width===1440)await page.goto(origin+path);else await page.reload();
   await all.waitFor();
   assert.equal(await rows.filter({visible:true}).count(),5);
   await all.focus();await page.keyboard.press('Enter');
   for(const [i,d] of deliveries.entries()){
    const row=rows.nth(i);
    await row.locator('summary').click();await checkRecord(row,d);
    const time=await row.locator('summary time').innerText();
    if(d.event===old)assert.match(time,/^Mar 4,/);
    else if(i>=2)assert.match(time,/^Yesterday /);
   }
   assert.deepEqual(await rows.locator('.ui-pill').allInnerTexts(),['Queued','Failed · 400','Accepted','Accepted','Accepted','Uncertain','Accepted','Not sent']);
   assert.match(await rows.nth(1).innerText(),/drill[\s\S]*Slack[\s\S]*HTTP 400/);
   assert.match(await rows.nth(4).innerText(),/Webhook[\s\S]*does not prove that a person received/);
   const uncertain=rows.nth(5);
   assert.match(await uncertain.innerText(),/may have arrived.*not be automatically resent.*Check the receiver.*duplicate/);
   assert.match(await uncertain.innerText(),/Receiver response · HTTP 500[\s\S]*Event reason[\s\S]*HTTP 503/);
   assert.equal(await rows.locator('checkout,west,button,form').count(),0);
   const tree=await uncertain.ariaSnapshot();
   for(const label of ['Slack','Uncertain','Incident ID','Event ID','Delivery ID',deliveries[5].id])assert.ok(tree.includes(label),label);
   await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')});
   assert.deepEqual(await card.evaluate(async el=>(await axe.run(el)).violations.map(v=>v.id)),[]);
   assert.ok(await card.evaluate(el=>document.documentElement.scrollWidth<=innerWidth&&el.scrollWidth<=el.clientWidth));
   await uncertain.locator('summary').focus();
   // A visible date change proves the poll redrew the row, even though its saved record stayed identical.
   await page.clock.setFixedTime(new Date(now+86400000));
   await uncertain.locator('summary time').filter({hasText:/^Mar 8,/}).waitFor();
   await checkRecord(uncertain,deliveries[5]);
   assert.ok(await uncertain.locator('summary').evaluate(el=>el===document.activeElement&&el.parentNode.open));
   await page.keyboard.press('Enter');assert.ok(await uncertain.locator('.sent-body').isHidden());
   await page.keyboard.press('Space');await checkRecord(uncertain,deliveries[5]);
  }
  assert.deepEqual(errors,[]);
  console.log('Settings Alerts history passed at 1440 and 390 with read-only snapshots, refresh, reload and keyboard reversal.');
 }finally{await browser.close()}
}
