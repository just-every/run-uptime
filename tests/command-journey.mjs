import {ownerProfileJourney,ownerAlertEmailJourney} from './owner-profile-browser-support.mjs';
import {completeSecondFactor,completeBrowserSecondFactor,factorRequest} from './mfa-auth-support.mjs';
import {emailSignIn} from './auth-test-support.mjs';
import {proveLocalSignInTruth} from './local-signin-truth-support.mjs';
import {testMailOptions} from './mail-provider-fixture.mjs';
import assert from 'node:assert/strict';
import { readFile, readdir, stat, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { populateArchiveFixture } from './archive-fixture.mjs';
import { archive as productArchive } from '../src/domain/archive.server.ts';
import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import { scratchInstallation, machineAvailable } from './scratch-installation.mjs';
import { openGate, readCheckoutKey } from './auth-test-support.mjs';
import { until, assertPortFree, devSignIn, smokeDocuments, monitorHydration, descendantGroups, assertGroupsGone } from './installer-support.mjs';
import { definitionsJourney } from './definitions-journey.mjs';
const scratch = await scratchInstallation();
let dev, browser, origin; const groups = new Set();
try {
 // The installed rer: the @runeditrun/rer entry this checkout pins. On the fresh scratch checkout describe, check and install
 // install the pinned package first, and every verb then runs with the scratch's own pinned rer.
 const rer = fileURLToPath(new URL('../node_modules/@runeditrun/rer/global/rer.mjs', import.meta.url));
 const invoke = args => scratch.run('node', [rer, ...args]);
 await invoke(['describe', '--json']);
 await invoke(['check', '--profile', 'first-party']);
 await invoke(['install']);
 // The owner's website is a private-file answer; it reaches the Worker through the installation's own settings and becomes its first monitor.
 const startSite = 'https://start-site.example.test/';
 await writeFile(join(scratch.root, 'answers.json'), JSON.stringify({ UPTIME_FIRST_RUN:'review', UPTIME_START_URL: startSite }), { mode: 0o600 });
 const setup = await invoke(['setup', '--owner-email', 'journey@example.test', '--owner-name', 'Command Owner', '--non-interactive', '--answers', 'answers.json']);
 origin = setup.match(/RER_SETUP_READY (http:\/\/127\.0\.0\.1:\d+)/)?.[1]; assert.ok(origin);
 await assertPortFree(Number(new URL(origin).port));
 const settingsPath = join(scratch.root, 'data/local-secrets.json'), settings = await readFile(settingsPath);
 assert.equal((await stat(settingsPath)).mode & 0o777, 0o600);
 assert.equal(JSON.parse(settings).UPTIME_START_URL, startSite, 'the website reached the installation settings');
 await invoke(['setup', '--owner-email', 'journey@example.test', '--non-interactive']);
 assert.ok((await readFile(settingsPath)).equals(settings));
 // Doctor reads the saved development mail settings without needing provider
 // inputs in the command's environment, and refuses an invalid saved provider.
 const doctorResult=text=>JSON.parse(text.split('\n').find(line=>line.startsWith('{')&&JSON.parse(line).event==='result'));
 const doctor=doctorResult(await invoke(['doctor','--json']));assert.equal(doctor.ok,true);
 assert.equal(doctor.diagnostics.operations.configuration,'valid');
 try{
  await writeFile(settingsPath,JSON.stringify({...JSON.parse(settings),MAIL_PROVIDER:'unsupported'}),{mode:0o600});
  const invalid=scratch.start('node',[rer,'doctor','--json']);
  try{assert.equal((await invalid.done).code,3);assert.equal(doctorResult(invalid.output).diagnostics.operations.configuration,'invalid')}
  finally{await scratch.stop(invalid)}
 }finally{await writeFile(settingsPath,settings,{mode:0o600})}
 assert.equal(doctorResult(await invoke(['doctor','--json'])).ok,true);

 // Inspect the real production output of setup after it built with saved keys.
 // Credentials are compared in memory and never included in diagnostics.
 const keys = ['SESSION_SECRET', 'SETUP_TOKEN', 'UPTIME_RUNNER_KEY'].map(name => JSON.parse(settings)[name]);
 async function inspectBuild(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
   const path = join(directory, entry.name);
   if (entry.isDirectory()) await inspectBuild(path);
   else if (entry.isFile()) { const bytes = await readFile(path); assert.ok(keys.every(key => !bytes.includes(key)), 'production build includes private installation credentials'); }
  }
 }
 await inspectBuild(join(scratch.root, 'dist'));

 const conflicting = scratch.start('node', [rer, 'setup', '--owner-email', 'another@example.test', '--non-interactive']);
 try { assert.equal((await conflicting.done).code, 4); } finally { await scratch.stop(conflicting); }
 await machineAvailable(); dev = scratch.start('node', [rer, 'dev', '--foreground']);
 // The launcher's separate startup writes can arrive in different output chunks.
 await until(() => {
  assert.equal(dev.exitCode, null, dev.output.split('\n').filter(line=>/not started|in use|limit is|refus|load|GiB|port|missing/i.test(line)).slice(-12).join('\n'));
  return dev.output.includes('RER_READY ' + origin)
   && dev.output.includes('RER_SIGNED_IN journey@example.test')
   && dev.output.includes('RER_OPEN ' + origin + '/__dev/key#rer-dev=');
 });
 // dev opens signed in: the owner it names and the key-carrying link (whose key stays in the fragment).
 assert.ok(dev.output.includes('RER_SIGNED_IN journey@example.test'));
 assert.ok(dev.output.includes('RER_OPEN ' + origin + '/__dev/key#rer-dev='));
 // The README's no-Node walkthrough uses rer's managed runtime to read the
 // target address for both the monitor and curl controls.
 const practiceOutput = await invoke(['run', 'practice-target']);
 const practiceTarget = practiceOutput.match(/^http:\/\/127\.0\.0\.1:\d+$/m)?.[0];
 assert.ok(practiceTarget, 'the public command prints the practice target address');
 for (const [mode, status] of [['healthy', 200], ['failing', 503], ['healthy', 200]]) {
  const controlled = await scratch.run('curl', ['--fail', '--silent', '--show-error', '--request', 'POST', practiceTarget + '/control', '--header', 'content-type: application/json', '--data', JSON.stringify({mode})]);
  assert.equal(JSON.parse(controlled).mode, mode);
  const health = await fetch(practiceTarget + '/health');
  assert.equal(health.status, status, 'the printed target responds in the selected mode');
  assert.equal((await health.json()).mode, mode);
 }
 assert.equal((await fetch(origin + '/__dev/outbox')).status, 404, 'the removed development outbox stays absent');
 const client = await fetch(origin + '/@vite/client');
 assert.equal(client.status, 200, 'real Vite asset/HMR support');
 // The client's own imports (Vite 8 names its env module by package-store path) must reach the browser too, or nothing hydrates.
 const imports = [...(await client.text()).matchAll(/^import "(\/[^"]+)";/gm)];
 assert.ok(imports.length > 0, 'the Vite client imports its env module');
 for (const [, specifier] of imports) assert.equal((await fetch(origin + specifier)).status, 200, 'the Vite client import ' + specifier + ' is served');
 // A copy left running keeps product data only. Local tracing grew without end and held private check-in addresses.
 assert.ok(!(await readdir(join(scratch.root, '.wrangler/state/v3'))).includes('observability'), 'a local start keeps no request traces');
 const resetActive = scratch.start('node', [rer, 'reset', '--yes', '--non-interactive']);
 try { assert.equal((await resetActive.done).code, 4); } finally { await scratch.stop(resetActive); }
 browser = await chromium.launch({...(process.env.UPTIME_BROWSER_EXECUTABLE?{executablePath:process.env.UPTIME_BROWSER_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--use-mock-keychain','--password-store=basic']}); const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
 const devKey = await readCheckoutKey(scratch.root);
 await openGate(page.context(), origin, devKey);
 await devSignIn(page, origin + '/__dev/key', { displayName: 'Command Owner', OWNER_EMAIL: 'journey@example.test' }, { finishSetup: false, key: devKey });
 assert.equal(new URL(page.url()).pathname, '/setup', 'rer sign-in returns the unfinished owner to setup');
 const unsigned = await browser.newContext({viewport:{width:1440,height:1000}});
 try {
  for (const method of ['get', 'post']) {
   const denied = await unsigned.request[method](origin + '/setup', { headers: { origin }, maxRedirects: 0 });
   assert.equal(denied.status(), 303);
   assert.equal(denied.headers().location, '/login?returnTo=%2Fsetup');
  }
  assert.equal((await unsigned.request.post(origin+'/api/profile',{headers:{origin},data:{email:'synthetic-uptime-denied@example.test'}})).status(),401,'signed-out profile changes are refused');
  await unsigned.newPage().then(async p => { await p.goto(origin + '/setup'); assert.equal(new URL(p.url()).pathname, '/__dev/key'); });
 } finally { await unsigned.close(); }
 for (const headers of [{ origin: 'https://attacker.example.test' }, { origin, 'sec-fetch-site': 'cross-site' }, {}]) {
  const refused = await page.request.post(origin + '/setup', { headers, maxRedirects: 0 });
  assert.equal(refused.status(), 403, 'first-run completion rejects cross-origin and missing-Origin requests');
 }
 const setupEvidence = process.env.UPTIME_SETUP_EVIDENCE;
 if (setupEvidence) await mkdir(setupEvidence, { recursive: true });
 for (const width of [1440]) {
  await page.setViewportSize({ width, height: 900 });
  for (const path of ['/app', '/app/', '/app/monitor', '/app/monitor/', '/_serverFn/private']) {
   await page.goto(origin + path); assert.equal(new URL(page.url()).pathname, '/setup', 'unfinished owner stays in setup');
  }
  const unfinishedPage = await page.request.get(origin + '/setup', { maxRedirects: 0 });
  assert.equal(unfinishedPage.status(), 200, 'denied completion left first-run unfinished');
  assert.ok((await unfinishedPage.text()).includes(`Watching ${startSite} every minute`), 'setup says which site Uptime is watching');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'setup fits the viewport');
  if (setupEvidence) await page.screenshot({ path: join(setupEvidence, `setup-${width}.png`), fullPage: true });
 }
 if (setupEvidence) {
  await page.setViewportSize({width:390,height:900});
  await page.screenshot({path:join(setupEvidence,'setup-390.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:900});
 }
 // The actual first-run form works without JavaScript or hydration.
 const setupInstallation='Synthetic workspace';
 const nativeSetup = await browser.newContext({viewport:{width:1440,height:1000}, javaScriptEnabled: false, storageState: await page.context().storageState() });
 try {
  const p = await nativeSetup.newPage(); await p.goto(origin + '/setup');
  await p.getByLabel('Your name',{exact:true}).fill('Synthetic setup owner');
  await p.getByLabel('Your email',{exact:true}).fill('synthetic-uptime-setup@example.test');
  await p.getByLabel('What should we call this?',{exact:true}).fill(setupInstallation);
  await p.getByRole('button', { name: 'Continue', exact: true }).click(); await p.waitForURL(url => url.origin === origin && url.pathname === '/app/monitors');
  const watched = (await (await page.request.get(origin + '/api/overview')).json()).monitors.filter(m => m.definition.url === startSite);
  assert.deepEqual(watched.map(m => [m.definition.name, m.definition.intervalMs]), [[new URL(startSite).hostname, 60000]], 'finishing setup lands on the owner\'s website, watched once every minute');
 } finally { await nativeSetup.close(); }
 const finished = await page.request.get(origin + '/setup', { maxRedirects: 0 });
 assert.equal(finished.status(), 303); assert.equal(finished.headers().location, '/app/monitors');
 await page.goto(origin + '/app');
 const account=(await (await page.request.get(origin+'/auth/session')).json()).operator;
 assert.equal((await (await page.request.get(origin+'/api/overview')).json()).installationName,setupInstallation);
 assert.equal(account.displayName,'Synthetic setup owner');assert.equal(account.email,'synthetic-uptime-setup@example.test');
 await ownerProfileJourney(page,origin,setupEvidence);
 if (setupEvidence) await writeFile(join(setupEvidence, 'RESULTS.json'), JSON.stringify({ widths: [1440], freshRerSetup: true, devReturn: '/setup', unfinishedRoutes: true, unsignedReturn: true, csrfRefused: true, nativeCompletion: true, finishedReturn: '/app/monitors' }, null, 2));
 // Base's existing local CLI door issues a native session. A dev-persona
 // session deliberately stops authenticating outside the dev key gate.
 const cliAdmission=JSON.parse(await scratch.run('node',['scripts/mfa.mjs','local-session','--origin',origin]));
 assert.equal(cliAdmission.secondFactorRequired,true);scratch.env.UPTIME_ACCESS_COOKIE=cliAdmission.cookie;
 assert.equal((await fetch(origin+'/api/archive',{headers:{origin,cookie:cliAdmission.cookie}})).status,403,'local installation sign-in does not bypass the second factor');
 await completeSecondFactor(origin,scratch.env.UPTIME_ACCESS_COOKIE);
 await smokeDocuments(page, origin);
 await monitorHydration(page, origin, scratch.root);
 // The README installer runs this development asset path. A report must download
 // here as well as through the emitted Worker exercised by tests/reporting.mjs.
 const reportingOverview = await (await page.request.get(origin+'/api/overview')).json();
 const reportingMonitor = reportingOverview.monitors[0];
 assert.ok(reportingMonitor, 'the installed monitor journey created a reportable monitor');
 await page.goto(origin+`/app/monitors/${encodeURIComponent(reportingMonitor.id)}?view=report`);
 const pdfButton = page.getByRole('button', {name:'Download PDF for this range',exact:true});
 await pdfButton.waitFor();
 const pdfDownload = page.waitForEvent('download');
 const pdfResponse = page.waitForResponse(response=>new URL(response.url()).searchParams.get('format')==='pdf');
 await pdfButton.click();
 const downloaded = await pdfDownload;
 assert.equal((await pdfResponse).status(),200,'the installed report door returns a PDF');
 assert.equal(await downloaded.failure(),null,'the installed app completes its PDF download');
 const pdf = await PDFDocument.load(await readFile(await downloaded.path()));
 assert.ok(pdf.getPageCount()>0,'the download is a readable PDF');
 assert.ok(pdf.getTitle().includes(reportingMonitor.definition.name),'the PDF identifies the requested monitor');
 console.log('COMMAND-JOURNEY PDF PASS: the freshly installed development app downloads a readable period report.');
 const reportEvidence = process.env.UPTIME_REPORT_EVIDENCE;
 if(reportEvidence){
  await mkdir(reportEvidence,{recursive:true});
  await downloaded.saveAs(join(reportEvidence,'installed-report.pdf'));
  await writeFile(join(reportEvidence,'pdf-download.json'),JSON.stringify({status:(await pdfResponse).status(),contentType:(await pdfResponse).headers()['content-type'],filename:downloaded.suggestedFilename(),pages:pdf.getPageCount(),title:pdf.getTitle(),freshInstallation:true},null,2)+'\n');
  for(const [path,name] of [[`/app/monitors/${encodeURIComponent(reportingMonitor.id)}?view=report`,'report'],['/docs','docs'],['/docs/definitions','definitions'],['/docs/monitors','monitors']]){
   await page.goto(origin+path);
   for(const width of [1440,390]){
    await page.setViewportSize({width,height:1000});
    await page.screenshot({path:join(reportEvidence,`after-${name}-${width}.png`),fullPage:true});
   }
  }
  await page.setViewportSize({width:1440,height:1000});
 }
 await definitionsJourney(page, origin);
 await completeBrowserSecondFactor(page,origin);
 await ownerAlertEmailJourney(page,origin);
 // The owner's email is the only contact and this copy sends none, so its pages say that nobody is told.
 await page.getByText('Nobody is told about an incident: this copy runs on your computer and sends no email.').waitFor();
 await page.goto(origin + '/app/monitors/' + encodeURIComponent(reportingOverview.monitors.find(m => m.definition.url === startSite).id));
 await page.locator('#status-told', { hasText: 'Nobody is told. This copy sends no email.' }).waitFor();
 await proveLocalSignInTruth({browser,page,origin,key:devKey,runRer:invoke,output:setupEvidence});
 const before = await page.request.get(origin + '/api/archive'); assert.equal(before.status(), 200);
 let expected = await before.json();
 for (const group of await descendantGroups(dev.pid)) groups.add(group);
 await scratch.stop(dev); dev = undefined; await assertGroupsGone(groups);
 // The local definitions command: export the current definitions to a new file; its preview is all unchanged.
 await scratch.run('node', ['scripts/definitions.mjs', 'export', '--output', 'exports/uptime.monitors.json']);
 const exportedFile = JSON.parse(await readFile(join(scratch.root, 'exports/uptime.monitors.json'), 'utf8'));
 const exported = JSON.parse((await scratch.run('node', ['scripts/definitions.mjs', 'preview', '--input', 'exports/uptime.monitors.json', '--json'])).split('\n').find(line => line.startsWith('{"kind"')));
 assert.ok(exportedFile.monitors.length >= 6); assert.deepEqual(exported.counts, { create: 0, unchanged: exportedFile.monitors.length, change: 0, refused: 0, unsupported: 0 });
 // An UptimeRobot export applied with the digest its preview printed, then a catch-up of it with one monitor changed and
 // two unchanged, applied the same way: the command applies exactly what it previewed, a catch-up included.
 const robots = timeouts => JSON.stringify({ data: timeouts.map((timeout, i) => ({ id: 101 + i, friendlyName: `Command robot ${101 + i}`, type: 'HTTP', url: `https://robot-${101 + i}.example.test/health`, interval: 300, timeout, httpMethodType: 'GET', successHttpResponseCodes: ['200'] })), nextLink: null });
 const definitionsCommand = async (args, prefix) => JSON.parse((await scratch.run('node', ['scripts/definitions.mjs', ...args, '--json'])).split('\n').find(line => line.startsWith(prefix)));
 const robotApplies = [];
 for (const [name, timeouts] of [['robots.json', [5, 5, 5]], ['robots-catchup.json', [7, 5, 5]]]) {
  await writeFile(join(scratch.root, 'exports', name), robots(timeouts));
  const reviewed = await definitionsCommand(['preview', '--input', `exports/${name}`], '{"kind"');
  robotApplies.push({ counts: reviewed.counts, applied: await definitionsCommand(['apply', '--input', `exports/${name}`, '--digest', reviewed.reviewDigest], '{"batchId"') });
 }
 assert.deepEqual(robotApplies.map(step => step.counts), [{ create: 3, unchanged: 0, change: 0, refused: 0, unsupported: 0 }, { create: 0, unchanged: 2, change: 1, refused: 0, unsupported: 0 }]);
 assert.ok(robotApplies.every(step => step.applied.job.state === 'completed'), 'each apply, the catch-up included, completes with the digest its preview printed');
 // Preview serves the fixed production build on the same origin, then stops with its owned processes.
 await machineAvailable(); const preview = scratch.start('node', [rer, 'preview']);
 try {
  await until(async () => {
   if (preview.exitCode !== null || preview.signalCode !== null) {
    await scratch.stop(preview);
    const reason = preview.signalCode ?? `exit ${preview.exitCode}`;
    assert.fail(`rer preview stopped before RER_READY (${reason})\n${await scratch.diagnostic(preview)}`);
   }
   return preview.output.includes('RER_READY ' + origin);
  });
  const landing = await fetch(origin + '/'); assert.equal(landing.status, 200);
  assert.ok(!(await landing.text()).includes('/@vite/client'), 'preview serves production output, not the Vite dev client');
  for (const group of await descendantGroups(preview.pid)) groups.add(group);
 } finally { await scratch.stop(preview); }
 await assertGroupsGone(groups);
 const { startLocalWorker } = await import(pathToFileURL(join(scratch.root, 'scripts/local-worker.mjs')));
 const values = JSON.parse(settings);
 let native = await startLocalWorker({ root: scratch.root, port:Number(new URL(values.UPTIME_ORIGIN).port), persist: join(scratch.root, '.wrangler/state'), bindings: values, assets: false });
 try {
  const env = { ...values, DB: await native.getD1Database('DB') }; await populateArchiveFixture(env); expected = await productArchive(env);
  const fetcher=fetch,cookie=scratch.env.UPTIME_ACCESS_COOKIE,state=await completeSecondFactor(origin,cookie,fetcher);
  assert.equal((await factorRequest(origin,cookie,fetcher)('/recovery/verify',{code:state.recoveryCodes.shift()})).status,200,'refresh with real single-use recovery authority immediately before CLI export');
 }
 finally { await native.dispose(); }
 const archive = join(scratch.root, 'exports/product.rer');
 const unauthenticated=scratch.start('node',[rer,'export','--output','exports/refused.rer'],{environment:{UPTIME_ACCESS_COOKIE:''}});
 try{assert.equal((await unauthenticated.done).code,4,'local archive export refuses absent session/factor authority')}finally{await scratch.stop(unauthenticated)}
 assert.equal(await stat(join(scratch.root,'exports/refused.rer')).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error}),false,'refusal creates no archive');
 await invoke(['export', '--output', 'exports/product.rer']); assert.equal((await stat(archive)).mode & 0o777, 0o600);
 // A check erased after that backup: the later backup says so when the older one is restored.
 native = await startLocalWorker({ root: scratch.root, port:Number(new URL(values.UPTIME_ORIGIN).port), persist: join(scratch.root, '.wrangler/state'), bindings: values, assets: false });
 try {
  const erased = expected.payload.tables.monitors.find(row => JSON.parse(row.definition).url === startSite);
  assert.equal((await fetch(`${origin}/api/monitors/${erased.id}/erase`, { method: 'POST', headers: { origin, cookie: scratch.env.UPTIME_ACCESS_COOKIE, 'content-type': 'application/json' }, body: JSON.stringify({ name: JSON.parse(erased.definition).name }) })).status, 200);
 } finally { await native.dispose(); }
 await invoke(['export', '--output', 'exports/later.rer']);
 await mkdir(join(scratch.root, '.rer/deploy'), { recursive: true }); await writeFile(join(scratch.root, '.rer/deploy/receipt'), 'retained');
 await invoke(['reset', '--yes', '--non-interactive']);
 assert.equal(await readFile(join(scratch.root, '.rer/deploy/receipt'), 'utf8'), 'retained');
 await invoke(['reset', '--yes', '--non-interactive']);
 // Establish receiving authority and private settings while product data is empty.
 await invoke(['setup', '--owner-email', 'receiving@example.test', '--non-interactive']);
 const receiving = JSON.parse(await readFile(settingsPath));
 // The receiving owner signs in at the real Base door, with only its mail
 // provider replaced. No session or MFA rows are inserted by the fixture.
 native=await startLocalWorker(testMailOptions({root:scratch.root,port:Number(new URL(receiving.UPTIME_ORIGIN).port),persist:join(scratch.root,'.wrangler/state'),bindings:receiving,assets:false}));
 try{scratch.env.UPTIME_ACCESS_COOKIE=await emailSignIn(receiving.UPTIME_ORIGIN,{bindings:receiving})}finally{await native.dispose()}
 const outdated = scratch.start('node', [rer, 'import', '--input', 'exports/product.rer', '--journal', 'exports/later.rer', '--yes']);
 try { assert.equal((await outdated.done).code, 4, 'a backup older than an erasure is refused beside the later one'); } finally { await scratch.stop(outdated); }
 await invoke(['import', '--input', 'exports/product.rer', '--yes']);
 await invoke(['export', '--output', 'exports/restored.rer']);
 native = await startLocalWorker({ root: scratch.root, persist: join(scratch.root, '.wrangler/state'), bindings: receiving, assets: false });
 try {
  const restored = await productArchive({ ...receiving, DB: await native.getD1Database('DB') });
  const source = { ...expected.payload.tables, ...expected.payload.productTables }, target = { ...restored.payload.tables, ...restored.payload.productTables };
  for (const name of ['observations', 'integration_attempts', 'integration_resolutions', 'integration_replays']) assert.deepEqual(target[name], source[name]);
  for (const name of ['monitors', 'slots', 'outbox', 'notification_destinations', 'notification_jobs', 'integration_deliveries']) assert.equal(target[name].length, source[name].length);
  for (const revision of source.revisions) assert.deepEqual(target.revisions.find(row => row.monitor_id === revision.monitor_id && row.revision === revision.revision), revision);
  assert.ok(target.monitors.every(row => JSON.parse(row.definition).enabled === false));
  assert.ok(target.notification_destinations.every(row => row.enabled === 0));
  assert.ok(target.notification_jobs.every(row => row.state === 'imported-inactive'));
  assert.ok(target.outbox.every(row => row.status === 'imported-inactive'));
  // Every import-door batch arrives as restored history: the console's two applied-and-undone imports, then the command's
  // UptimeRobot import and its catch-up, which stay applied.
  assert.equal(target.definition_batches.length, 4); assert.ok(target.definition_batches.every(row => row.restored_at !== null), 'every batch arrives as restored history');
  assert.deepEqual(target.definition_batches.map(row => [row.source, JSON.parse(row.counts), row.undone_at !== null]), [['uptimerobot', { create: 8, change: 0 }, true], ['uptime.monitors', { create: 1, change: 0 }, true], ['uptimerobot', { create: 3, change: 0 }, false], ['uptimerobot', { create: 0, change: 1 }, false]], 'applied-and-undone batches arrive as restored history, beside the command\'s applied ones');
  for (const name of ['monitors', 'slots', 'outbox', 'notification_destinations', 'notification_jobs', 'integration_deliveries']) for (const original of source[name]) {
   const current = target[name].find(row => row.id === original.id);
   if (JSON.stringify(current) !== JSON.stringify(original)) assert.ok(target.archive_history.some(row => row.table_name === name && row.record === JSON.stringify(original)));
  }
 } finally { await native.dispose(); }
 for (const value of Object.values(JSON.parse(settings))) if (typeof value === 'string' && value.length >= 32) assert.ok(!setup.includes(value));
 console.log('COMMAND-JOURNEY passed: explicit owner, teardown, exact rerun, conflicts, foreground Vite/HMR, dev identity/native forms, active reset refusal, private archive, confirmed reset/import/export and retained receipts.');
} finally { await scratch.stop(dev); await browser?.close(); await scratch.close(); }
