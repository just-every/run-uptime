// FLOW-001 time budgets through the public doors: the emitted Worker, two production runners each with a real browser, a controlled
// sign-in app behind its grant, and the monitor API. One ordered journey carries a budget on its confirm step. A step that finishes
// past its budget fails with the time it took, a missing control mid-journey fails at its step, and the two count toward the same
// threshold and open one incident; a whole-journey budget fails the journey that finishes late. A runner that is gone, or has no
// browser, leaves Unknown coverage that never recovers the incident; recovery needs the threshold of passing slots from both again.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {testAuthBindings} from './auth-test-support.mjs';
import {availablePorts, cleanupDirectory, migratedWorker, ownerAPI, root, runtimeDirectory, waitFor} from './notify-acceptance-runtime.mjs';
import {FIXTURE_EMAIL, FIXTURE_PASSWORD, startFlowFixture} from './flow-fixture.mjs';
import {timingFailure, validateFlow, validateFlowEvidence} from '../src/domain/flow.mjs';

const directory = await runtimeDirectory(), persist = join(directory, 'worker'), grantPath = join(directory, 'grant.json'), credentials = join(directory, 'credentials');
const [port, fixturePort] = await availablePorts(2), origin = `http://127.0.0.1:${port}`;
const bindings = {...testAuthBindings, UPTIME_SYNTHETIC_PORT: String(fixturePort), MAIL_PROVIDER: 'development'};
const owner = ownerAPI(origin), children = new Set();
let worker, DB, fixture;
const start = (key, runnerId, flowDir, extra = {}) => {
  const child = spawn(process.execPath, [join(root, 'runners/src/private-runner.mjs')], {cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: {...process.env, UPTIME_CONTROL_ORIGIN: origin, UPTIME_RUNNER_KEY: key, ...(runnerId ? {UPTIME_RUNNER_ID: runnerId} : {}), UPTIME_GRANT_FILE: grantPath, UPTIME_LOCAL_REVIEW: 'true', UPTIME_CREDENTIAL_DIR: credentials, UPTIME_FLOW_DIR: flowDir, ...extra}});
  child.log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', c => { child.log += c; });
  children.add(child); return child;
};
const stop = async child => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); } children.delete(child); };
try {
  // The shared rule the runner and the Worker both apply: first step past its budget, else the whole journey past its.
  {
    const flow = validateFlow({intent: 'x', maxMs: 3000, steps: [{kind: 'goto', url: 'https://example.com/', maxMs: 500}, {kind: 'click', target: {text: 'Go'}}], outcomes: [{id: 'ok', what: 'text', value: 'Done'}]}, {network: 'public', startUrl: 'https://example.com/'});
    const trace = (a, b) => [{i: 0, kind: 'goto', outcome: 'pass', ms: a}, {i: 1, kind: 'click', outcome: 'pass', ms: b}];
    assert.deepEqual(timingFailure(flow, trace(400, 900)), null);
    assert.deepEqual(timingFailure(flow, trace(600, 100)), {step: 0, reason: 'step_too_slow', ms: 600, maxMs: 500});
    assert.deepEqual(timingFailure(flow, trace(400, 2700)), {reason: 'duration_exceeded', ms: 3100, maxMs: 3000});
    const evidence = (failure, t) => ({digest: 'a'.repeat(64), trace: t, outcomes: [{id: 'ok', observed: true}], ...(failure ? {failure} : {}), finalUrl: 'https://example.com/done', pages: 1, bytes: 10, profile: {browser: 'chromium', device: 'desktop', viewport: {width: 1280, height: 800}}});
    assert.throws(() => validateFlowEvidence(evidence(undefined, trace(900, 100)), {flow}), /Inconsistent flow timing/, 'a pass that broke a budget is refused');
    assert.throws(() => validateFlowEvidence(evidence({step: 1, reason: 'step_too_slow', ms: 900, maxMs: 500}, trace(400, 900)), {flow}), /Inconsistent flow timing/, 'a claimed breach the trace does not show is refused');
    assert.throws(() => validateFlow({intent: 'x', steps: [{kind: 'goto', url: 'https://example.com/', maxMs: 5}], outcomes: [{id: 'ok', what: 'text', value: 'Done'}]}, {network: 'public', startUrl: 'https://example.com/'}), /time budget/);
  }

  ({worker, DB} = await migratedWorker({port, persist, bindings, cf: {country: 'US'}}));
  fixture = await startFlowFixture({port: fixturePort, grantPath});
  await mkdir(credentials, {mode: 0o700});
  await owner.signIn(bindings);
  const {api} = owner, ok = async (path, method = 'GET', body) => { const r = await api(path, method, body); assert.ok(r.status >= 200 && r.status < 300, `${path}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
  const second = await ok('/api/runners', 'POST', {networkLabel: 'second-test-network'});
  const dirs = [join(directory, 'flows-a'), join(directory, 'flows-b')], keys = [[bindings.UPTIME_RUNNER_KEY, undefined, dirs[0]], [second.key, second.runnerId, dirs[1]]];
  start(...keys[0]); let runnerB = start(...keys[1]);

  const journey = (scenario, budgets = {}) => ({
    intent: 'Sign in and confirm an order', ...(budgets.total ? {maxMs: budgets.total} : {}),
    steps: [
      {kind: 'goto', url: `${fixture.origin}/s/${scenario}/login`},
      {kind: 'fill', target: {label: 'Email'}, credentialRef: 'login-email'},
      {kind: 'fill', target: {label: 'Password'}, credentialRef: 'login-password'},
      {kind: 'click', target: {role: 'button', name: 'Sign in'}},
      {kind: 'waitFor', what: 'text', value: 'Welcome back'},
      {kind: 'click', target: {text: 'Confirm order'}, ...(budgets.confirm ? {maxMs: budgets.confirm} : {})},
      {kind: 'expect', what: 'url', value: `/s/${scenario}/confirm`},
    ],
    outcomes: [{id: 'order-confirmed', what: 'text', value: 'Order confirmed'}],
  });
  const create = async (name, scenario, budgets) => {
    const prefix = crypto.randomUUID(), flow = journey(scenario, budgets);
    flow.steps = flow.steps.map(step => step.kind === 'fill' ? {...step, credentialRef: `${prefix}-${step.credentialRef}`} : step);
    const created = await ok('/api/monitors', 'POST', {name, type: 'flow', url: `${fixture.origin}/s/${scenario}/login`, network: 'synthetic', probes: ['local-a', 'local-b'], intervalMs: 300000, freshnessMs: 900000, confirmSlots: budgets.confirmSlots ?? 2, recoverSlots: 2, flow, enabled: false});
    for (const [ref, value] of [['login-email', FIXTURE_EMAIL], ['login-password', FIXTURE_PASSWORD]]) await writeFile(join(credentials, `${prefix}-${ref}.json`), JSON.stringify({monitorId: created.id, origin: fixture.origin, value}), {mode: 0o600});
    await ok(`/api/monitors/${created.id}`, 'PATCH', {...created.definition, enabled: true});
    return created.id;
  };
  const slots = async id => (await ok(`/api/monitors/${id}/history`)).filter(row => !row.manual);
  const monitor = async id => (await ok('/api/overview')).monitors.find(m => m.id === id);
  const alerts = async (id, kind) => (await ok('/api/overview')).alerts.filter(a => a.monitor_id === id && a.kind === kind).length;
  // One scheduled round: make the next slot due now, then wait until `parts` observations of the new slot are in. Only a Worker
  // test edge moves the clock of a monitor whose interval is five minutes.
  const round = async (id, parts = 2) => {
    const before = (await slots(id)).length;
    await DB.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now(), id).run();
    return waitFor(async () => { const all = await slots(id); return all.length > before && all[0].observations.length >= parts && all[0]; }, 'the scheduled round completed', 150000)
      .catch(async error => { throw Error(`${error.message}: ${JSON.stringify((await slots(id)).slice(0, 3).map(r => ({due: r.due_at, status: r.status, seen: r.observations.map(o => `${o.probe}:${o.outcome}:${o.checks?.[0]?.reason?.slice(0, 80)}`)})))} ${[...children].map(c => c.log.slice(-400)).join(' | ')}`); });
  };
  const only = (row, probe) => row.observations.find(o => o.probe === probe);

  // A middle step that finishes late. Healthy first: the journey inside every budget passes on both runners with timed steps.
  const combined = await create('Checkout journey', 'journey', {confirm: 2000, total: 30000});
  fixture.setScenario('journey', 'timed'); fixture.seen.confirmDelay = 0;
  {
    const row = await waitFor(async () => { const all = await slots(combined); return all[0]?.observations.length >= 2 && all[0]; }, 'the first scheduled round', 150000);
    for (const o of row.observations) { assert.equal(o.outcome, 'pass', JSON.stringify(o.checks)); assert.ok(o.flow.trace.every(e => e.outcome === 'pass' && Number.isInteger(e.ms)), 'every step carries its time'); }
    assert.equal((await monitor(combined)).state.state, 'Healthy');
  }
  // The confirm step answers after 2.6 s, past its 2 s budget: the journey still reaches its outcome, and fails at that step with the time.
  fixture.seen.confirmDelay = 2600;
  {
    const row = await round(combined);
    for (const o of row.observations) {
      assert.equal(o.outcome, 'target_failure');
      assert.equal(o.flow.failure.reason, 'step_too_slow');assert.equal(o.flow.failure.step, 5);assert.equal(o.flow.failure.maxMs, 2000);assert.ok(o.flow.failure.ms > 2000);
      assert.equal(o.flow.trace.at(-1).outcome, 'pass', 'the checks after the slow step still ran, as the page was reached');
      assert.equal(o.flow.trace.find(e => e.i === 5).outcome, 'fail');assert.ok(o.flow.outcomes.every(x => x.observed), 'the required outcome was reached; only the time failed');
      assert.match(o.checks[0].reason, /^Step 6 .* took \d\.\d s, over its 2\.0 s budget$/);
    }
    const state = (await monitor(combined)).state;
    assert.equal(state.state, 'Degraded', 'one failing slot is below the threshold of two');assert.equal(await alerts(combined, 'trigger'), 0);
  }
  // Next slot, a control missing mid-journey: a different failure, the same alarm. The second consecutive failing slot opens one incident.
  fixture.setScenario('journey', 'no-order-link');
  {
    const row = await round(combined);
    for (const o of row.observations) { assert.equal(o.flow.failure.reason, 'element_missing');assert.equal(o.flow.failure.step, 5);assert.equal(o.flow.trace.length, 6, 'nothing after the failed step ran') }
    assert.equal((await monitor(combined)).state.state, 'Failing');assert.equal(await alerts(combined, 'trigger'), 1, 'one combined alarm for a slow step then a missing control');
  }
  // Capacity gone: the journey is healthy again, but a runner that is gone leaves Unknown, never a recovery.
  fixture.setScenario('journey', 'timed'); fixture.seen.confirmDelay = 0;
  await stop(runnerB);
  {
    const row = await round(combined, 1);
    assert.equal(row.observations.length, 1, 'only the runner that is there has evidence');assert.equal(row.observations[0].outcome, 'pass');
    const state = (await monitor(combined)).state;assert.notEqual(state.state, 'Healthy');assert.equal(await alerts(combined, 'recovery'), 0);
  }
  // Back without a browser: the runner reports it cannot run the journey, which is Unknown with its reason, not a pass or a failure.
  runnerB = start(...keys[1], {UPTIME_RUNNER_BROWSER: 'off'});
  {
    // The slot that B missed is still open: B takes its part now and reports it cannot run it.
    const row = await waitFor(async () => { const all = await slots(combined); return all[0].observations.length >= 2 && all[0]; }, 'the browserless runner reported', 150000);
    const unavailable = only(row, 'local-b');assert.equal(unavailable.outcome, 'runner_error');assert.match(unavailable.checks[0].reason, /browser/i);
    const state = (await monitor(combined)).state;assert.notEqual(state.state, 'Healthy');assert.equal(await alerts(combined, 'recovery'), 0, 'no recovery without the browser');
  }
  await stop(runnerB);runnerB = start(...keys[1]);
  // Recovery needs the threshold of two passing slots from both runners, then one recovery notice for the one incident.
  {
    await round(combined);
    const mid = (await monitor(combined)).state;assert.equal(mid.state, 'Recovering');assert.equal(await alerts(combined, 'recovery'), 0);
    await round(combined);
    assert.equal((await monitor(combined)).state.state, 'Healthy');assert.equal(await alerts(combined, 'recovery'), 1);assert.equal(await alerts(combined, 'trigger'), 1);
  }

  // The whole journey that finishes late: no step budget, a 3 s budget on the whole, the page answers in 4 s.
  fixture.setScenario('whole', 'timed'); fixture.seen.confirmDelay = 4000;
  const whole = await create('Whole-journey budget', 'whole', {total: 3000, confirmSlots: 1});
  {
    const row = await waitFor(async () => { const all = await slots(whole); return all[0]?.observations.length >= 2 && all[0]; }, 'the whole-journey round', 150000);
    for (const o of row.observations) {
      assert.equal(o.outcome, 'target_failure');assert.equal(o.flow.failure.reason, 'duration_exceeded');assert.equal(o.flow.failure.step, undefined);assert.equal(o.flow.failure.maxMs, 3000);assert.ok(o.flow.failure.ms > 3000);
      assert.ok(o.flow.outcomes.every(x => x.observed));assert.match(o.checks[0].reason, /^The journey took \d\.\d s, over its 3\.0 s budget$/);
    }
    assert.equal((await monitor(whole)).state.state, 'Failing');assert.equal(await alerts(whole, 'trigger'), 1);
  }
  console.log('FLOW-001 time budgets passed: a slow middle step and a missing control failed at their steps and opened one incident, a late whole journey failed with its time, a gone or browserless runner left Unknown and never recovered it, and recovery took the threshold of passing slots from both runners');
} finally {
  for (const c of [...children]) await stop(c);
  await fixture?.close(); await worker?.dispose(); await cleanupDirectory(directory);
}
