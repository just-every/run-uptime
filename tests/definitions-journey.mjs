// The buyer's move-in path inside the command journey: from the console navigation, upload the synthetic UptimeRobot
// file, read the preview counts and rows, apply exactly that preview, see the new monitors paused, and undo the batch;
// at 1440, with axe and horizontal-overflow checks. Screenshots go to UPTIME_DEFINITIONS_EVIDENCE when set.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const fixture = fileURLToPath(new URL('./fixtures/uptimerobot-v3-monitors.synthetic.json', import.meta.url));
const axeSource = require('node:fs').readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

async function audit(page, label, evidence, width) {
 assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${label} fits ${width}px without horizontal scroll`);
 await page.evaluate(axeSource);
 const result = await page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
 const severe = result.violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id);
 if (evidence) {
  await page.screenshot({ path: join(evidence, `${label}-${width}.png`), fullPage: !label.startsWith('guide-') });
  await writeFile(join(evidence, `${label}-${width}-axe.json`), JSON.stringify({ severe, violations: result.violations.map(v => ({ id: v.id, impact: v.impact })) }, null, 2));
  // Assertions run once at desktop width; retain the changed screens at both proof widths.
  if(width===1440&&(label.startsWith('incumbent-')||label.startsWith('guide-'))){
   const viewport=page.viewportSize();await page.setViewportSize({...viewport,width:390});
   await page.screenshot({path:join(evidence,`${label}-390.png`),fullPage:!label.startsWith('guide-')});
   await page.setViewportSize(viewport);
  }
 }
 assert.deepEqual(severe, [], `${label} at ${width}px has no serious or critical axe violations`);
}

export async function definitionsJourney(page, origin) {
 const evidence = process.env.UPTIME_DEFINITIONS_EVIDENCE;
 if (evidence) await mkdir(evidence, { recursive: true });
 const cases = [
  { width: 1440, file: fixture, counts: { Create: '8', Unchanged: '0', Change: '0', Refused: '2', Unsupported: '2' }, apply: 'Apply: create 8, change 0', created: ['Shop home', 'Docs', 'Checkout keyword', 'Error banner absent', 'Nightly backup', 'Mail server ping', 'Database port', 'Partner API'] },
  { width: 1440, file: { name: 'uptime.monitors.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'uptime.monitors', version: 1, monitors: [{ name: 'Phone import', url: 'https://phone.example.test/' }, { name: 'Shop home', url: 'https://shop.example.com/', method: 'GET', timeoutMs: 30000, freshnessMs: 900000, intervalMs: 300000 }] })) }, counts: { Create: '1', Unchanged: '1', Change: '0', Refused: '0', Unsupported: '0' }, apply: 'Apply: create 1, change 0', created: ['Phone import'] },
 ];
 for (const step of cases) {
  await page.setViewportSize({ width: step.width, height: 900 });
  await page.goto(origin + '/app/settings/backup');
  await page.getByRole('heading', { name: 'Monitor files' }).waitFor();
  await page.getByLabel(/^A file from\b/).setInputFiles(step.file);
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const apply = page.getByRole('button', { name: step.apply, exact: true });
  await apply.waitFor();
  await page.waitForFunction(()=>{const control=document.getElementById('definition-apply');return control&&!control.disabled});
  const counts = await page.locator('.definition-counts > div').evaluateAll(rows => Object.fromEntries(rows.map(row => [row.querySelector('dt').textContent, row.querySelector('dd').textContent])));
  assert.deepEqual(counts, step.counts, 'the preview shows its counts before its rows');
  const reviewCode=page.locator('#definition-result .definition-digest code');
  if(step.file.name==='uptime.monitors.json'){
   assert.equal(await reviewCode.count(),1,'the native file has a fingerprint to carry into the next shift');
   assert.match(await page.locator('#definition-result tbody').innerText(),/Paused after apply/);
   await page.getByRole('button',{name:'Paste it instead',exact:true}).click();
   assert.equal(await apply.count(),0,'switching inputs removes the previous apply action');
   await page.getByRole('button',{name:'Choose a file instead',exact:true}).click();
   await page.getByRole('button',{name:'Preview',exact:true}).click();
   await apply.waitFor();
  }
  const fingerprint=await reviewCode.allTextContents();
  await audit(page, 'definitions-preview', evidence, step.width);
  await apply.click();
  await page.locator('#action-notice').filter({ hasText: /^Applied:/ }).waitFor();
  const batch = page.locator('.definition-batches > li').first();
  for (const name of step.created) await batch.getByText(`${name} — created`, { exact: true }).waitFor();
  if(fingerprint.length){
   assert.ok((await batch.locator('.definition-digest code').allTextContents()).includes(fingerprint[0]),'the same review is identifiable after apply');
   assert.match(await batch.innerText(),/Wrote revision 1/);
   const savedLink=await page.getByRole('link',{name:'See saved rows in Past imports'}).getAttribute('href');
   assert.equal(decodeURIComponent(new URL(savedLink,origin).hash),'#'+await batch.getAttribute('id'),'the handoff link points to this batch');
  }
  await audit(page, 'definitions-applied', evidence, step.width);
  // The monitor list shows every imported monitor paused.
  await page.getByRole('link', { name: 'Monitors', exact: true }).click();
  for (const name of step.created) {
   const row = page.locator('.monitor-row').filter({ has: page.locator('.monitor-name', { hasText: name }) });
   await row.locator('.ui-pill.state').filter({ hasText: 'Paused' }).waitFor();
  }
  if (evidence) await page.screenshot({ path: join(evidence, `definitions-monitors-paused-${step.width}.png`), fullPage: true });
  await page.getByRole('link', { name: /^Settings(, \d+ to fix)?$/ }).click();
  await page.getByRole('link', { name: 'Backup and files', exact: true }).click();
  await page.locator('.definition-batches > li').first().getByRole('button', { name: /^Undo/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Undo import', exact: true }).click();
  await page.locator('#action-notice').filter({ hasText: /^Batch undone/ }).waitFor();
  for (const name of step.created) await page.locator('.definition-batches > li').first().getByText(`${name} — created; Paused, history kept`, { exact: true }).waitFor();
  await audit(page, 'definitions-undone', evidence, step.width);
 }
 await isolatedIncumbentReportJourney(page.context().browser());
}

export async function incumbentReportJourney(page,origin){
 const evidence=process.env.UPTIME_DEFINITIONS_EVIDENCE;
 if(evidence)await mkdir(evidence,{recursive:true});
 await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/app/settings/backup');
 const input=fileURLToPath(new URL('./fixtures/incumbent-import/edge/unknown-fields.json',import.meta.url));
 await page.getByLabel(/^A file from\b/).setInputFiles(input);await page.getByRole('button',{name:'Preview',exact:true}).click();
 const report=page.locator('.definition-field-report');await report.waitFor();await report.locator(':scope > summary').click();
 assert.match(await report.textContent(),/unsupported/);assert.match(await report.textContent(),/unknown|supplied/i);
 const download=page.getByRole('button',{name:'Download field report JSON',exact:true});
 for(const width of [1440]){
  await page.setViewportSize({width,height:1000});
  await download.focus();assert.equal(await download.evaluate(el=>el===document.activeElement),true);await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab');assert.equal(await download.evaluate(el=>el===document.activeElement),true,'report download is reachable by keyboard');
  const pending=page.waitForEvent('download');await page.keyboard.press('Enter');const file=await pending,stream=await file.createReadStream();let text='';for await(const bytes of stream)text+=bytes;
  const data=JSON.parse(text);assert.ok(data.fields.length);assert.ok(data.fields.some(field=>field.path.includes('future')||field.path.includes('syntheticExtension')),'unknown supplied keys are named');assert.ok(!text.includes('SYNTHETIC_SOURCE_'));
  const session=await page.context().newCDPSession(page);const tree=await session.send('Accessibility.getFullAXTree');await session.detach();assert.ok(tree.nodes.some(node=>node.role?.value==='button'&&node.name?.value==='Download field report JSON'));
  await audit(page,'incumbent-field-report',evidence,width);
 }
 await page.getByRole('button',{name:/^Apply: create/}).click();await page.locator('#action-notice').filter({hasText:/^Applied:/}).waitFor();
 for(const width of [1440]){await page.setViewportSize({width,height:1000});await page.locator('.definition-field-report > summary').click();await audit(page,'incumbent-applied-report',evidence,width);if(width===1440)await page.locator('.definition-field-report > summary').click()}
 // Recognition errors preserve the reviewed report and are announced without hiding the message on refresh.
 await page.getByLabel(/^A file from\b/).setInputFiles({name:'malformed.json',mimeType:'application/json',buffer:Buffer.from('{"check":')});
 await page.getByRole('button',{name:'Preview',exact:true}).click();await page.locator('#action-notice').filter({hasText:/JSON/i}).waitFor();assert.ok(await report.isVisible());for(const width of [1440]){await page.setViewportSize({width,height:1000});await audit(page,'incumbent-input-error',evidence,width)};
 await page.reload();await page.locator('.definition-batches > li').first().getByRole('button',{name:/^Undo/}).click();await page.getByRole('dialog').getByRole('button',{name:'Undo import',exact:true}).click();await page.locator('#action-notice').filter({hasText:/^Batch undone/}).waitFor();
 for(const width of [1440]){await page.setViewportSize({width,height:1000});await audit(page,'incumbent-undone',evidence,width)}
 for(const path of ['definitions','migrating-pingdom'])for(const width of [1440]){await page.setViewportSize({width,height:1000});await page.goto(origin+'/docs/'+path);await page.locator('main h1').waitFor();await audit(page,'guide-'+path,evidence,width);if(path==='definitions'){await page.getByRole('heading',{name:'Pingdom saved check details',exact:true}).scrollIntoViewIfNeeded();await audit(page,'guide-pingdom-fields',evidence,width)}}
}

// Keep this journey's retained import and undo history out of the command journey's archive.
// Both the full command suite and this focused executable use the same isolated installation.
async function isolatedIncumbentReportJourney(existingBrowser){
 const {chromium}=await import('playwright'),{migratedWorker,runtimeDirectory,cleanupDirectory,availablePorts}=await import('./notify-acceptance-runtime.mjs'),{browserSignIn}=await import('./auth-test-support.mjs');
 const directory=await runtimeDirectory(),[port]=await availablePorts(1),origin=`http://127.0.0.1:${port}`;let worker,browser,context;
 try{
  ({worker}=await migratedWorker({port,persist:join(directory,'worker'),bindings:{UPTIME_ORIGIN:origin}}));
  browser=existingBrowser??await chromium.launch({...(process.env.UPTIME_BROWSER_EXECUTABLE?{executablePath:process.env.UPTIME_BROWSER_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']});
  context=await browser.newContext();const page=await context.newPage();await browserSignIn(page,origin);await incumbentReportJourney(page,origin);
 }finally{await context?.close();if(!existingBrowser)await browser?.close();await worker?.dispose();await cleanupDirectory(directory)}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 await isolatedIncumbentReportJourney();
 console.log('Incumbent report owner console passed: isolated history; keyboard, downloads, focus, accessibility tree, axe, errors, paused apply and undo at 1440; optional browser proof at 1440/390.');
}
