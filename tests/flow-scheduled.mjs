// FLOW-001 scheduled journeys through the public doors: the emitted Worker, two production runners each with a real Chromium and the
// owner API. A journey that runs every 120 s with the shared hard 45 s deadline visits two pages in order in one browser session. The
// first page's final response must be 200-299 and the second's 200-499 (a 401 or 403 is a real answer), with no content outcome required.
// The first failing page stops the run, a page that hangs ends at the deadline, and two failing scheduled runs open one incident.
// Needs the signed-in account HOME on macOS (runners/src/flow/browser.mjs), so it runs on Linux CI and not under the Mac fleet wrapper.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {testAuthBindings} from './auth-test-support.mjs';
import {availablePorts, cleanupDirectory, migratedWorker, ownerAPI, root, runtimeDirectory, waitFor} from './notify-acceptance-runtime.mjs';
import {startFlowFixture} from './flow-fixture.mjs';

const directory = await runtimeDirectory(), persist = join(directory, 'worker'), grantPath = join(directory, 'grant.json'), credentials = join(directory, 'credentials');
const [port, fixturePort] = await availablePorts(2), origin = `http://127.0.0.1:${port}`;
const bindings = {...testAuthBindings, UPTIME_SYNTHETIC_PORT: String(fixturePort), MAIL_PROVIDER: 'development'};
const owner = ownerAPI(origin), children = new Set();
let worker, DB, fixture;
const start = (key, runnerId, flowDir) => {
  const child = spawn(process.execPath, [join(root, 'runners/src/private-runner.mjs')], {cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, UPTIME_CONTROL_ORIGIN: origin, UPTIME_RUNNER_KEY: key, ...(runnerId ? {UPTIME_RUNNER_ID: runnerId} : {}), UPTIME_GRANT_FILE: grantPath, UPTIME_LOCAL_REVIEW: 'true', UPTIME_CREDENTIAL_DIR: credentials, UPTIME_FLOW_DIR: flowDir}});
  child.log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', c => { child.log += c; });
  children.add(child); return child;
};
const stop = async child => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } children.delete(child); };
try {
  ({worker, DB} = await migratedWorker({port, persist, bindings, cf: {country: 'US'}}));
  fixture = await startFlowFixture({port: fixturePort, grantPath});
  await mkdir(credentials, {mode: 0o700});
  await owner.signIn(bindings);
  const {api} = owner, ok = async (path, method = 'GET', body) => { const r = await api(path, method, body); assert.ok(r.status >= 200 && r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const second = await ok('/api/runners', 'POST', {networkLabel: 'second-test-network'});
  const dirs = [join(directory, 'flows-a'), join(directory, 'flows-b')];
  start(bindings.UPTIME_RUNNER_KEY, undefined, dirs[0]); start(second.key, second.runnerId, dirs[1]);

  const journey = {intent: 'Visit two pages in order in one session', steps: [
    {kind: 'goto', url: `${fixture.origin}/s/visits/one`, status: {min: 200, max: 299}},
    {kind: 'goto', url: `${fixture.origin}/s/visits/two`, status: {min: 200, max: 499}},
  ], outcomes: []};
  const definition = {name: 'Two-page journey', type: 'flow', url: `${fixture.origin}/s/visits/one`, network: 'synthetic', probes: ['local-a', 'local-b'], intervalMs: 120000, freshnessMs: 900000, confirmSlots: 2, recoverSlots: 2, flow: journey, enabled: false};

  // The limits are the product's, through the same door as every save: the shared hard deadline, and a run that cannot overlap the next.
  {
    const refuse = async (extra, pattern) => { const r = await api('/api/monitors', 'POST', {...definition, ...extra}); assert.equal(r.status, 400, JSON.stringify(extra)); assert.match(r.data.error, pattern); };
    await refuse({timeoutMs: 60000}, /at most 45 seconds/);
    await refuse({intervalMs: 60000}, /at most every 2 minutes/);
    await refuse({retries: 1}, /never retries/);
    await refuse({timeoutMs: 45000, intervalMs: 120000, flow: {...journey, steps: [{kind: 'goto', url: `${fixture.origin}/s/visits/one`}], outcomes: []}}, /status for every page/);
    await refuse({flow: {...journey, steps: [{kind: 'goto', url: `${fixture.origin}/s/visits/one`, status: {min: 200, max: 700}}]}}, /200 to 599/);
  }
  fixture.seen.visitStatus.two = 403;
  const created = await ok('/api/monitors', 'POST', definition);
  assert.equal(created.definition.intervalMs, 120000);assert.equal(created.definition.timeoutMs, 45000, 'the journey takes the shared 45 s deadline by default');assert.deepEqual(created.definition.flow.outcomes, []);
  const id = created.id;
  await ok(`/api/monitors/${id}`, 'PATCH', {...created.definition, enabled: true});
  const slots = async () => (await ok(`/api/monitors/${id}/history`)).filter(row => !row.manual);
  const monitor = async () => (await ok('/api/overview')).monitors.find(m => m.id === id);
  const alerts = async kind => (await ok('/api/overview')).alerts.filter(a => a.monitor_id === id && a.kind === kind).length;
  // One scheduled round: make the next slot due now (only a Worker test edge moves the clock of a 120 s monitor), then wait for both runners.
  const round = async () => {
    const before = (await slots()).length;
    await DB.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now(), id).run();
    return waitFor(async () => { const all = await slots(); return all.length > before && all[0].observations.length >= 2 && all[0]; }, 'the scheduled round completed', 150000);
  };

  // Both pages answer in range: the first 200, the second 403 (a real answer). One browser session carried the first page's cookie to the second.
  {
    const row = await waitFor(async () => { const all = await slots(); return all[0]?.observations.length >= 2 && all[0]; }, 'the first scheduled round', 150000);
    for (const o of row.observations) {
      assert.equal(o.outcome, 'pass', JSON.stringify(o.checks));assert.equal(o.flow.trace.length, 2);assert.deepEqual(o.flow.trace.map(e => e.kind), ['goto', 'goto']);assert.deepEqual(o.flow.outcomes, []);
      assert.match(o.checks[0].reason, /^All 2 steps passed, each page answering the status it must$/);assert.ok(o.durationMs < 45000);
    }
    // Each runner is its own session: its first page arrives without the cookie, its second with the one the first set.
    const visits = fixture.seen.visits, pages = name => visits.filter(v => v.page === name);
    assert.equal(pages('one').length, 2);assert.equal(pages('two').length, 2);assert.ok(pages('one').every(v => !v.cookie));assert.ok(pages('two').every(v => v.cookie), 'the second page was visited in the first page\'s browser session');
    assert.equal((await monitor()).state.state, 'Healthy');
    const next = (await DB.prepare('SELECT next_due FROM monitors WHERE id=?').bind(id).first()).next_due;assert.ok(next - Date.now() > 100000, 'the next scheduled run is about 120 s after this one');
  }
  // A slow second page: it answers after 15 s, which is inside the one shared 45 s deadline (not a 10 s cap per page), so the run passes.
  fixture.seen.visitDelay.two = 15000;
  {
    const row = await round();
    for (const o of row.observations) { assert.equal(o.outcome, 'pass', JSON.stringify([o.flow?.failure, o.checks]));assert.equal(o.flow.trace.length, 2);assert.ok(o.durationMs >= 15000 && o.durationMs < 45000, `a 15 s page passed in ${o.durationMs} ms`) }
    assert.equal((await monitor()).state.state, 'Healthy');
  }
  fixture.seen.visitDelay.two = 0;
  // The first page answers outside 200-299 (a 404): the run stops there. The second page is never visited.
  fixture.seen.visitStatus.one = 404; fixture.seen.visits.length = 0;
  {
    const row = await round();
    for (const o of row.observations) { assert.equal(o.outcome, 'target_failure');assert.equal(o.flow.failure.reason, 'http_status');assert.equal(o.flow.failure.status, 404);assert.equal(o.flow.failure.step, 0);assert.equal(o.flow.trace.length, 1, 'the first failure stops the journey');assert.match(o.checks[0].reason, /^Step 1: the page answered HTTP 404, outside the 200–299 it must answer$/) }
    assert.ok(fixture.seen.visits.every(v => v.page === 'one'), 'the second page was never visited');
    assert.equal((await monitor()).state.state, 'Degraded');assert.equal(await alerts('trigger'), 0);
  }
  // The second page answers 500, outside 200-499: the second consecutive failing scheduled run opens one incident.
  fixture.seen.visitStatus.one = 200; fixture.seen.visitStatus.two = 500;
  {
    const row = await round();
    for (const o of row.observations) { assert.equal(o.flow.failure.reason, 'http_status');assert.equal(o.flow.failure.status, 500);assert.equal(o.flow.failure.step, 1);assert.equal(o.flow.trace.length, 2) }
    assert.equal((await monitor()).state.state, 'Failing');assert.equal(await alerts('trigger'), 1);
  }
  // A page that never answers ends at the shared hard deadline, never later.
  fixture.seen.visitStatus.two = 200; fixture.seen.visitDelay.two = 90000;
  {
    const row = await round();
    for (const o of row.observations) { assert.equal(o.outcome, 'target_failure');assert.match(o.flow.failure.reason, /^(wall_time_exceeded|navigation_timeout)$/);assert.ok(o.durationMs >= 40000 && o.durationMs <= 46000, `ended at ${o.durationMs} ms, at the 45 s shared deadline and not at a 10 s page cap`) }
    assert.equal(await alerts('trigger'), 1, 'still one incident');
  }
  // Healthy again from both runners for two scheduled runs: the incident recovers once.
  fixture.seen.visitDelay.two = 0;
  await round();assert.equal((await monitor()).state.state, 'Recovering');
  await round();assert.equal((await monitor()).state.state, 'Healthy');assert.equal(await alerts('recovery'), 1);assert.equal(await alerts('trigger'), 1);
  console.log('FLOW-001 scheduled journeys passed: a 120 s two-page journey in one session with 200-299 then 200-499 (a 403 accepted), no content outcome, the first failing page stopped the run, a 15 s page passed inside the shared deadline, a hanging page ended at the 45 s deadline, one incident and one recovery');
} finally {
  for (const c of [...children]) await stop(c);
  await fixture?.close(); await worker?.dispose(); await cleanupDirectory(directory);
}
