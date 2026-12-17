// The console for PROBE-001 regions, MONITOR-ALARM and FLOW-001 journeys, in a real browser against the emitted Worker. Locations shows
// what an operator bound each runner to and whether its signed contact verifies it now (the edge's contact origin is shown beside it
// and decides nothing). A location is bound from a dialog; the monitor form names regions instead of machines and counts only verified
// locations; editing keeps the regions; a location that is relocated or silent is named by region with its reason. The monitor page
// edits the combined alarm. A browser journey shows the status each page must answer, and its time budgets save as a new revision.
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {testAuthBindings,browserSignIn} from './auth-test-support.mjs';
import {availablePorts,cleanupDirectory,migratedWorker,ownerAPI,runtimeDirectory} from './notify-acceptance-runtime.mjs';

const directory=await runtimeDirectory(),[port]=await availablePorts(1),origin=`http://127.0.0.1:${port}`;
const bindings={...testAuthBindings,MAIL_PROVIDER:'development'};
let worker,DB,browser;
try{
 ({worker,DB}=await migratedWorker({port,persist:join(directory,'worker'),bindings}));
 const owner=ownerAPI(origin);await owner.signIn(bindings);
 const ok=async(path,method='GET',body)=>{const r=await owner.api(path,method,body);assert.ok(r.status>=200&&r.status<300,`${path}: ${r.status} ${JSON.stringify(r.data)}`);return r.data};
 // A runner's signed contact as the edge delivers it: the runner's key over the time and body, from an address.
 const contact=async(runner,address)=>{const at=String(Date.now()),body='{}',signature=createHmac('sha256',runner.key).update(`${at}.${body}`).digest('hex');
  const response=await fetch(origin+'/api/runner/claim',{method:'POST',headers:{'content-type':'application/json','x-runner-key':runner.key,'x-runner-id':runner.runnerId,'x-sent-at':at,'x-runner-signature':signature,'cf-connecting-ip':address},body});assert.equal(response.status,200)};
 // Four locations, each named after somewhere it is not. The last stays unbound.
 const made={};
 for(const name of ['Frankfurt','Sydney','Ohio','Lagos'])made[name]=await ok('/api/runners','POST',{networkLabel:name});
 const EGRESS={Frankfurt:['198.51.100.0/24','na','Acme Ashburn'],Sydney:['203.0.113.0/24','eu','Acme Frankfurt'],Ohio:['192.0.2.0/24','apac','Acme Singapore']};
 for(const [name,[egress,region,network]] of Object.entries(EGRESS))await ok(`/api/runners/${made[name].runnerId}/binding`,'POST',{region,network,egress:[egress],days:30});
 await contact(made.Frankfurt,'198.51.100.10');await contact(made.Sydney,'203.0.113.20');await contact(made.Ohio,'192.0.2.30');await contact(made.Lagos,'192.0.2.99');

 browser=await chromium.launch({headless:true,args:['--use-mock-keychain','--password-store=basic']});
 const page=await (await browser.newContext({viewport:{width:1440,height:1000}})).newPage();await browserSignIn(page,origin);

 // Locations: the binding and its verdict, by what verified it; the name is only a name.
 await page.goto(origin+'/app/locations');await page.locator('#locations-table').waitFor();
 const row=name=>page.locator('#locations-table tbody tr',{has:page.locator('.location-name',{hasText:new RegExp(`^${name}$`)})});
 assert.match(await row('Frankfurt').locator('.location-region').textContent(),/Verified for North America · network Acme Ashburn · egress 198\.51\.100\.0\/24 · bound until \d{4}-\d\d-\d\d\. Verified: fresh signed contact/);
 assert.match(await row('Sydney').locator('.location-region').textContent(),/Verified for Europe/);
 assert.match(await row('Lagos').locator('.location-region').textContent(),/No region binding: its region is not verified\./);
 // Bind Lagos from its dialog: a refusal is shown and keeps the dialog, then a good binding verifies on its next signed contact.
 await row('Lagos').getByRole('button',{name:/Bind region/}).click();
 const dialog=page.locator('#bind-region-dialog');await dialog.waitFor();
 await dialog.locator('[name=network]').fill('Acme Lagos');await dialog.locator('[name=egress]').fill('10.0.0.5');
 await dialog.getByRole('button',{name:'Save binding'}).click();await dialog.locator('#bind-region-error').getByText(/not a public address/).waitFor();
 await dialog.locator('[name=region]').selectOption('eu');await dialog.locator('[name=egress]').fill('192.0.2.64/26');
 await dialog.getByRole('button',{name:'Save binding'}).click();await dialog.waitFor({state:'detached'});
 await contact(made.Lagos,'192.0.2.99');
 await page.reload();await page.locator('#locations-table').waitFor();
 assert.match(await row('Lagos').locator('.location-region').textContent(),/Verified for Europe · network Acme Lagos · egress 192\.0\.2\.64\/26/);
 // On a phone the list and its long binding lines stay inside the screen.
 await page.setViewportSize({width:390,height:900});await page.reload();await page.locator('#locations-table').waitFor();
 assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>document.documentElement.clientWidth+1&&e.offsetParent!==null).slice(0,3).map(e=>`${e.tagName}.${e.className}`)),[],'nothing runs past the screen at 390 px');
 await page.setViewportSize({width:1440,height:1000});
 // The edge's contact-origin reading is shown as what it is. Sydney (bound to Europe) contacts last, so it is the one a save takes.
 await contact(made.Sydney,'203.0.113.20');

 // The form: regions replace machines, and only verified locations count.
 await page.goto(origin+'/app/monitors/new/manual');
 const picks=page.locator('#check-from');await picks.getByRole('checkbox',{name:/Europe/}).waitFor();
 assert.match(await picks.locator('.region-pick').filter({hasText:'Europe'}).textContent(),/2 verified/);
 assert.match(await picks.locator('.region-pick').filter({hasText:'North America'}).textContent(),/1 verified/);
 await page.locator('[name=name]').fill('Regional site');await page.locator('[name=url]').fill('https://regional-console.example.com/');
 for(const name of [/North America/,/Europe/,/Asia-Pacific/])await picks.getByRole('checkbox',{name}).check();
 assert.equal(await picks.locator('input[name=locations]').first().isDisabled(),true,'regions replace picking machines');
 assert.match(await page.locator('#agreement-rule').textContent(),/2 of the selected regions/);
 await page.locator('#editor-advanced > summary').click();
 for(const [field,value] of Object.entries({retries:'0',confirmSlots:'1',recoverSlots:'1'}))await page.locator(`[name=${field}]`).fill(value);
 const creating=page.waitForResponse(r=>r.url()===origin+'/api/monitors'&&r.request().method()==='POST');
 await page.getByRole('button',{name:'Save monitor'}).click();assert.equal((await creating).status(),201);
 await page.waitForURL(url=>/^\/app\/monitors\/[^/]+$/.test(url.pathname));
 const id=new URL(page.url()).pathname.split('/').at(-1),read=async()=>(await ok('/api/overview')).monitors.find(m=>m.id===id);
 {
  const d=(await read()).definition;assert.deepEqual(d.regions,['na','eu','apac']);
  assert.deepEqual(['local-a','local-b','local-c'].map(p=>d.assignments[p].runnerId),[made.Frankfurt.runnerId,made.Sydney.runnerId,made.Ohio.runnerId],'each region took the location verified for it, whatever its name');
 }
 // Editing keeps the regions: the form comes back with them ticked and saves them again.
 await page.goto(origin+`/app/monitors/${id}/edit`);const again=page.locator('#check-from');await again.getByRole('checkbox',{name:/Europe/}).waitFor();
 assert.equal(await again.getByRole('checkbox',{name:/Europe/}).isChecked(),true);assert.equal(await again.getByRole('checkbox',{name:/North America/}).isChecked(),true);
 await page.locator('[name=name]').fill('Regional site, renamed');
 const saving=page.waitForResponse(r=>r.url()===origin+`/api/monitors/${id}`&&r.request().method()==='PATCH');
 await page.getByRole('button',{name:'Save monitor'}).click();assert.equal((await saving).status(),200);
 await page.waitForURL(url=>/^\/app\/monitors\/[^/]+$/.test(url.pathname));
 assert.equal((await read()).definition.assignments['local-b'].runnerId,made.Sydney.runnerId,'the location already used stays');

 // The combined alarm, from the monitor page: set it, read it back, then remove it.
 await page.goto(origin+`/app/monitors/${id}`);await page.locator('#alarm-setting').waitFor();
 assert.match(await page.locator('#alarm-setting').textContent(),/No alarm\s*none: down after consecutive failed checks/);
 await page.locator('#edit-alarm > summary').click();
 await page.locator('#edit-alarm [name=failures]').fill('2');await page.locator('#edit-alarm [name=periods]').fill('3');await page.locator('#edit-alarm [name=periodSeconds]').fill('300');
 const alarming=page.waitForResponse(r=>r.url()===origin+`/api/monitors/${id}`&&r.request().method()==='PATCH');
 await page.locator('#edit-alarm').getByRole('button',{name:'Save'}).click();assert.equal((await alarming).status(),200);
 await page.getByText(/at least 2 failed scheduled runs in each of 3 consecutive 300 s periods/).first().waitFor();
 {const d=(await read()).definition;assert.deepEqual(d.alarm,{failures:2,periods:3,periodMs:300000});assert.equal(d.confirmSlots,1)}
 await page.locator('#edit-alarm > summary').click();
 await page.locator('#edit-alarm [name=failures]').fill('10');await page.locator('#edit-alarm').getByRole('button',{name:'Save'}).click();
 await page.locator('#edit-error-alarm').getByText(/holds at most 5 runs of this monitor.*10 failures in it can never happen/).waitFor();
 await page.locator('#edit-alarm [data-action=cancel-edit]').click();
 await page.locator('#edit-alarm > summary').click();
 const removing=page.waitForResponse(r=>r.url()===origin+`/api/monitors/${id}`&&r.request().method()==='PATCH');
 await page.locator('#edit-alarm [data-action=remove-rule]').click();assert.equal((await removing).status(),200);
 await page.getByText(/none: down after consecutive failed checks/).first().waitFor();
 {const d=(await read()).definition;assert.equal(d.alarm,undefined);assert.equal(d.confirmSlots,2)}

 // Europe's location now contacts from outside its bound egress, Asia-Pacific's has gone quiet: the monitor says which regions are
 // not checking and why, and a save names the region with no verified location instead of moving the check elsewhere.
 // (Lagos, also bound to Europe, is cleared first: with a second verified location a save would rightly move Europe to it.)
 await ok(`/api/runners/${made.Lagos.runnerId}/binding`,'DELETE');
 await contact(made.Sydney,'198.51.100.77');
 await DB.prepare('UPDATE runners SET signed_contact_at=?,last_contact_at=? WHERE runner_id=?').bind(Date.now()-600000,Date.now()-600000,made.Ohio.runnerId).run();
 await page.goto(origin+`/app/monitors/${id}`);
 await page.getByText(/Europe: Sydney is not verified \(Its latest signed contact came from an address outside the egress bound for Europe\)/).first().waitFor();
 const body=await page.locator('body').textContent();
 assert.match(body,/Asia-Pacific: Ohio is not verified \(No signed contact in the last 120 seconds\)/);assert.match(body,/never counted Healthy/);
 const refused=await owner.api(`/api/monitors/${id}`,'PATCH',{...(await read()).definition,assignments:undefined,probes:['local-a','local-b'],regions:['na','eu']});
 assert.equal(refused.status,400);assert.match(refused.data.error,/No location is verified for Europe now/);

 // A journey: the page shows the status each page must answer and that no content outcome is required; its time budgets save as a new revision.
 const journey=await ok('/api/monitors','POST',{name:'Account journey',type:'flow',url:'https://journey-console.example.com/',network:'public',probes:['local-a'],intervalMs:120000,enabled:false,
  flow:{intent:'Open the shop, then the account page',steps:[{kind:'goto',url:'https://journey-console.example.com/',status:{min:200,max:299}},{kind:'goto',url:'https://journey-console.example.com/account',status:{min:200,max:499}}],outcomes:[]}});
 assert.equal(journey.definition.timeoutMs,45000);
 await page.goto(origin+`/app/monitors/${journey.id}#flow`);await page.locator('#flow-timing-settings').waitFor();
 {
  const summary=await page.locator('.flow-expectations').first().textContent();
  assert.match(summary,/None: each page must answer the status listed in its step/);assert.match(summary,/answers 200–299/);assert.match(summary,/answers 200–499/);assert.match(summary,/Time budgets\s*None/);
 }
 await page.locator('#flow-budget-total').fill('8');await page.locator('#flow-budget-step-1').fill('2.5');
 const saved=page.waitForResponse(r=>r.url()===origin+`/api/monitors/${journey.id}`&&r.request().method()==='PATCH');
 await page.locator('#save-flow-timing').click();assert.equal((await saved).status(),200);
 await page.getByText('Time budgets saved in a new revision.').waitFor();
 {
  const flow=(await ok('/api/overview')).monitors.find(m=>m.id===journey.id).definition.flow;
  assert.equal(flow.maxMs,8000);assert.equal(flow.steps[1].maxMs,2500);assert.deepEqual(flow.steps[1].status,{min:200,max:499});
  assert.equal((await ok(`/api/monitors/${journey.id}/revisions`)).length,2,'saving budgets is a new immutable revision');
 }
 // A page outside its status range, rendered as the panel renders a stored check.
 const markup=await page.evaluate(async()=>{const m=await import('/flow-panel.js');return m.traceMarkup({durationMs:6500,flow:{profile:{browser:'chromium',device:'desktop'},finalUrl:'https://journey-console.example.com/account',pages:2,
  trace:[{i:0,kind:'goto',outcome:'pass',ms:420,url:'https://journey-console.example.com/'},{i:1,kind:'goto',outcome:'fail',ms:3100,reason:'http_status'}],outcomes:[],failure:{step:1,reason:'http_status',status:500}}})});
 assert.match(markup,/failed at step 2: the page answered with an error status \(HTTP 500\)/);assert.match(markup,/flow-step-time">3\.1 s</);
 console.log('PROBE-001, MONITOR-ALARM and FLOW-001 console passed: Locations showed each runner\'s binding and verdict, a location was bound from its dialog, the form counted verified locations and kept regions on edit, the alarm was set, read back and removed, a relocated or silent location was named by region with its reason, and a journey showed the status each page must answer');
}finally{
 await browser?.close();await worker?.dispose();await cleanupDirectory(directory);
}
