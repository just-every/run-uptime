// Runs one flow in its own process, the way the brief for FLOW-001 requires: a fresh private context and browser temporary directory (mode 0700, inside
// the runner's own flow folder, deleted afterwards), a sanitized environment, one flow at a time (the runner awaits this), the
// browser's whole network through the filtering proxy, and a process-tree kill at the wall-clock limit. Returns an observation in the
// evidence format; it never throws for a failing flow, and it reports a runner-side problem (no browser, missing credential) as
// runner_error, which the control plane shows as Unknown, never as a pass or a failure. No credential value leaves this function:
// every URL, expectation and reason it returns has each named value replaced, in whatever encoding the site gave it.
import {tryCaptureFailureSnapshot} from '../../../src/domain/failure-snapshot.mjs';
import {demoMode} from '../demo-policy.mjs';
import {spawn} from 'node:child_process';
import {mkdtemp, mkdir, rm, chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {browserCapability} from './browser.mjs';
import {readFlowSecret, credentialRedactor} from './secrets.mjs';
import {startFlowProxy} from './proxy.mjs';
import {killTree, killFolderHolders} from './processes.mjs';
import {FLOW_LIMITS, describeExpectation, flowDigest, plainUrl, timingFailure} from '../../../src/domain/flow.mjs';
import {RUNNER_VERSION} from '../../../src/domain/policy.mjs';
import {CredentialBindingRequired} from '../credential-diagnostic.mjs';
import {readGrant} from '../grants.mjs';
import {flowProfile} from '../../../src/domain/flow-profile.mjs';
import {apiCleanupSummary} from '../../../src/domain/api-transaction-evidence.mjs';
import {fixtureContext, runApiSteps, syntheticSend} from '../api-steps.mjs';
import {cleanupReserve} from '../api-transaction.mjs';
import {publicHttp} from '../public-http.mjs';

// The least time a flow's setup leaves its browser steps.
const FIXTURE_BROWSER_MS = 5000;

const here = new URL('./child.mjs', import.meta.url).pathname;
const MAX_CHILD_OUTPUT = 512 * 1024;

const reasonText = (failure, flow, wallMs) => {
  const at = failure.step !== undefined ? `Step ${failure.step + 1}` : 'The run';
  const named = failure.step !== undefined && failure.step < flow.steps.length ? flow.steps[failure.step] : flow.outcomes[failure.step - flow.steps.length];
  const what = named?.what ? ` (${describeExpectation(named)})` : named?.kind ? ` (${named.kind})` : '';
  switch (failure.reason) {
    case 'expectation_not_met': return `${at}${what} did not see what the flow expects`;
    case 'element_missing': return `${at}${what} found no matching element on the page`;
    case 'outcome_missing': return `Required outcome${what ? what : ''} was not observed`;
    case 'http_status': return `${at}: the page answered HTTP ${failure.status ?? 'error'}${named?.status ? `, outside the ${named.status.min}–${named.status.max} it must answer` : ''}`;
    case 'step_too_slow': return `${at}${what} took ${(failure.ms / 1000).toFixed(1)} s, over its ${(failure.maxMs / 1000).toFixed(1)} s budget`;
    case 'duration_exceeded': return `The journey took ${(failure.ms / 1000).toFixed(1)} s, over its ${(failure.maxMs / 1000).toFixed(1)} s budget`;
    case 'wall_time_exceeded': return `The flow ran past its ${wallMs / 1000} s time limit (wallMs)`;
    case 'steps_limit': case 'pages_limit': case 'bytes_limit': case 'trace_limit': return `The flow exceeded its ${failure.limit} limit`;
    case 'blocked_request': return `${at}: the page tried to reach a forbidden network address (${failure.blocked?.replace(/_/g, ' ') ?? 'blocked'}); nothing was fetched`;
    case 'undeclared_origin': return `${at}: the page tried to leave the origins the flow declares`;
    case 'extra_page': return `${at}: the page tried to open a second window`;
    case 'navigation_timeout': return `${at}: the page did not finish loading within the bounded step timeout`;
    case 'navigation_failed': return `${at}: the page could not be loaded`;
    case 'credential_origin_mismatch': return `${at}: the named credential is bound to a different origin than the page`;
    default: return `The flow failed (${failure.reason})`;
  }
};

export async function runFlow(definition, probe, {grantPath, controlPort, workspace, credentialDir = process.env.UPTIME_CREDENTIAL_DIR, capability, monitorId, signal, privateAccess, snapshotPolicy, grants, now = Date.now} = {}) {
  const startedAt = Date.now(), flow = definition.flow, profile = flowProfile(flow);
  const observation = data => ({id: randomUUID(), probe, startedAt, completedAt: Date.now(), durationMs: 0, runnerVersion: RUNNER_VERSION, ...data});
  const finish = o => ({...o, durationMs: o.completedAt - o.startedAt});
  const runnerError = (assertion, reason) => finish(observation({outcome: 'runner_error', checks: [{assertion, pass: false, reason}]}));
  const interrupted = () => runnerError('runner', 'Runner stopped before the attempt completed');
  if (signal?.aborted) return interrupted();
  const browser = capability ?? await browserCapability(profile.browser);
  if (signal?.aborted) return interrupted();
  if (!browser.available) return runnerError('browser', browser.reason);
  if (!workspace) return runnerError('browser', 'This runner has no private flow folder (UPTIME_FLOW_DIR must be a folder this runner owns)');
  let grant = null;
  if (definition.network === 'synthetic') {
    try {
      grant = await readGrant(grantPath, controlPort);
      const origin = new URL(definition.url).origin;
      if (origin !== `http://127.0.0.1:${grant.port}`) throw Error('Grant mismatch');
    } catch { return runnerError('grant', 'The local synthetic grant is missing, expired or does not cover this flow'); }
  }
  const credentials = {};
  try { for (const ref of new Set(flow.steps.filter(s => s.kind === 'fill').map(s => s.credentialRef))) credentials[ref] = await readFlowSecret(ref, credentialDir, monitorId); }
  catch (error) { if (error instanceof CredentialBindingRequired) return {...runnerError('credential', error.message), credentialBinding: error.diagnostic}; return runnerError('credential', 'A credential this flow names is missing or invalid on this runner'); }

  if (signal?.aborted) return interrupted();
  const wallMs = Math.min(definition.timeoutMs ?? FLOW_LIMITS.wallMs, FLOW_LIMITS.wallMs);
  if (!flow.fixtures) return browserRun(wallMs);
  // API-004: setup runs before the first page; teardown runs after the browser however it ended (a failure, a cancellation),
  // inside a reserved share of the wall time, through the same pinned network door as every other request of this flow.
  const allDeadline = startedAt + wallMs, reserve = cleanupReserve(wallMs, flow.fixtures.teardown.length), origin = new URL(definition.url).origin;
  const send = grant ? syntheticSend(grant) : (step, values, o) => publicHttp({network: definition.network, url: values.url, method: step.method}, o.signal, o.onRequest, {monitorId, privateAccess, requestValues: values.requestValues, onPhase: o.onPhase, beforeSend: o.beforeSend});
  const ctx = fixtureContext(flow.fixtures.variables), run = (steps, requestDeadline) => runApiSteps(steps, ctx, {origin, send, deadline: allDeadline, requestDeadline, signal, grants, now});
  await run(flow.fixtures.setup, allDeadline - reserve - FIXTURE_BROWSER_MS);
  const result = ctx.failed ? null : await browserRun(Math.max(1000, allDeadline - reserve - Date.now()));
  const cancelled = ctx.cancelled || Boolean(signal?.aborted);
  await run(flow.fixtures.teardown, allDeadline);
  const fixtures = {steps: ctx.entries, cleanup: apiCleanupSummary(ctx.entries), ...(cancelled ? {cancelled: true} : {})}, completedAt = Date.now();
  const timed = o => ({...o, completedAt, durationMs: completedAt - o.startedAt, fixtures, ...(o.failureSnapshot && !('unavailable' in o.failureSnapshot) ? {failureSnapshot: {...o.failureSnapshot, durationMs: completedAt - o.startedAt}} : {})});
  // A cancelled journey is never a pass: it is Unknown, and its teardown is retained beside it.
  if (cancelled) return timed(runnerError('runner', 'Cancelled: the runner stopped this journey before it completed; its teardown still ran'));
  if (result) return timed(result);
  const refused = ctx.entries.find(e => e.phase === 'setup' && e.outcome === 'runner_error');
  if (refused) return timed(runnerError(refused.checks[0].assertion, `Setup could not run on this runner (${refused.checks[0].assertion}); its teardown still ran`));
  return timed(observation({outcome: 'target_failure', checks: [{assertion: 'flow', pass: false, reason: 'Setup did not pass, so the browser steps did not run; teardown still ran'}],
    flow: {digest: await flowDigest(flow), profile, trace: [], outcomes: flow.outcomes.map(o => ({id: o.id, observed: false})), failure: {reason: 'setup_failed'}, finalUrl: plainUrl(definition.url).slice(0, 300), pages: 0, bytes: 0}}));

  async function browserRun(deadlineMs) {
  // The proxy starts first, so the run folder exists for as short a time as possible before the process that cleans it up does.
  const proxy = await startFlowProxy({grant,privateAccess:privateAccess?(url,accessSignal)=>privateAccess(url,AbortSignal.any([accessSignal,...(signal?[signal]:[])])):undefined, maxBytes: FLOW_LIMITS.maxBytes});
  let base;
  try { base = await mkdtemp(join(workspace, 'run-')); await chmod(base, 0o700); await mkdir(join(base, 'home'), {mode: 0o700}); }
  catch { await proxy.close(); if (base) await rm(base, {recursive: true, force: true}); return runnerError('browser', 'The flow folder on this runner could not be prepared'); }
  const home = join(base, 'home');
  let child, timer, killedForTime = false, output = '', tooMuch = false, stats;
  const entries = [], arrivals = [];
  let done, failureArtifacts;
  const stop = () => { if (child?.pid) void killTree(child.pid); };
  try {
    // The fourth pipe is the child's lifeline: it closes only when this process ends, however it ends, and the child then removes
    // its browser and this run's folder itself.
    child = spawn(process.execPath, [here, base], {detached: true, stdio: ['pipe', 'pipe', process.env.UPTIME_FLOW_DEBUG ? 'inherit' : 'ignore', 'pipe'], cwd: home, env: {HOME: process.env.HOME, TMPDIR: home, LANG: 'C.UTF-8', ...(browser.browsersPath ? {PLAYWRIGHT_BROWSERS_PATH: browser.browsersPath} : {})}});
    const exited = new Promise(resolve => child.once('close', resolve));
    child.stdout.on('data', chunk => {
      output += chunk;
      if (output.length > MAX_CHILD_OUTPUT) { tooMuch = true; killTree(child.pid); return; }
      let i;
      while ((i = output.indexOf('\n')) >= 0) {
        const line = output.slice(0, i); output = output.slice(i + 1);
        try { const m = JSON.parse(line); if (m.t === 'entry') { entries.push(m.entry); arrivals.push(Date.now()); } else if (m.t === 'done') done = m; else if(m.t==='artifacts')failureArtifacts=m.value; } catch {}
      }
    });
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({demo:demoMode(),network:definition.network,snapshotPolicy,flow, profile, url: definition.url, home, proxy: {port: proxy.port, username: proxy.username, password: proxy.password}, credentials, deadlineMs: deadlineMs - 3000, maxPages: FLOW_LIMITS.maxPages}));
    signal?.addEventListener('abort', stop, {once: true});
    if (signal?.aborted) stop();
    timer = setTimeout(() => { killedForTime = true; killTree(child.pid); }, deadlineMs);
    await exited;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    if (child?.pid) await killTree(child.pid);
    child?.stdio[3]?.destroy();
    // A browser whose child process was killed outright is no longer below it, but still names its profile in this folder.
    await killFolderHolders(base);
    stats = proxy.stats();
    await proxy.close();
    await rm(base, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
  if (signal?.aborted) return interrupted();
  if(stats.blocked.some(b=>b.class==='private_grant_refused'))return runnerError('grant','Private network permission was unavailable for a page request; no forbidden destination was contacted');
  const completedAt = Number.isSafeInteger(done?.completedAt)?done.completedAt:Date.now();
  if ((!done && (tooMuch || !killedForTime)) || done?.launchFailed || done?.crashed) return runnerError('browser', done?.launchFailed ? 'The browser could not be started on this runner' : 'The browser process ended without a result');
  // Reasons and the step they belong to, in the order of authority: the clock, the byte limit, what the proxy refused, then the page.
  let failure = done?.failure ?? undefined;
  const stepAt = at => Math.min(arrivals.filter(a => a <= at).length, flow.steps.length + flow.outcomes.length - 1);
  const violation = stats.blocked.find(b => b.violation);
  if (violation && !(failure && ['undeclared_origin', 'extra_page'].includes(failure.reason))) failure = {step: stepAt(violation.at), reason: 'blocked_request', blocked: violation.class};
  if (stats.exceeded) failure = {step: failure?.step ?? stepAt(completedAt), reason: 'bytes_limit', limit: 'maxBytes'};
  if (killedForTime&&!done || done?.failure?.reason === 'wall_time_exceeded') failure = {step: failure?.reason === 'wall_time_exceeded' ? failure.step : stepAt(completedAt), reason: 'wall_time_exceeded', limit: 'wallMs'};
  // The step a failure belongs to shows that failure's reason, whichever way the page first showed it.
  const redact = credentialRedactor(credentials), text = value => redact(value, 300);
  const measured = entries.map(e => ({...e, ...(e.url !== undefined ? {url: text(e.url)} : {}), ...(e.expect !== undefined ? {expect: text(e.expect)} : {})}))
  // A journey that passed every step and outcome can still have broken a time budget: that is a failure of the target, with its time.
  let late = null;
  if (!failure && measured.every(e => e.outcome !== 'fail') && flow.outcomes.every(o => done?.outcomes?.find(x => x.id === o.id)?.observed)) { late = timingFailure(flow, measured); if (late) failure = late; }
  const trace = measured
    .map(e => failure && failure.step === e.i ? {...e, outcome: 'fail', reason: failure.reason} : e);
  if (failure && !trace.some(e => e.i === failure.step) && failure.step < flow.steps.length + flow.outcomes.length) trace.push({i: failure.step, kind: failure.step < flow.steps.length ? flow.steps[failure.step].kind : 'outcome', outcome: 'fail', ms: 0, reason: failure.reason});
  trace.sort((a, b) => a.i - b.i);
  const outcomes = flow.outcomes.map(o => ({id: o.id, observed: (!failure || Boolean(late)) && Boolean(done?.outcomes?.find(x => x.id === o.id)?.observed)}));
  const passed = !failure && outcomes.every(o => o.observed) && trace.every(e => e.outcome !== 'fail');
  if (!passed && !failure) failure = {step: trace.find(e => e.outcome === 'fail')?.i, reason: 'outcome_missing'};
  let result = {digest: await flowDigest(flow), profile, trace, outcomes, ...(failure ? {failure: Object.fromEntries(Object.entries(failure).filter(([, v]) => v !== undefined))} : {}), finalUrl: text(done?.finalUrl ?? plainUrl(definition.url)), pages: Math.min(done?.pages ?? 0, FLOW_LIMITS.maxPages + 1), bytes: stats.bytes};
  if (JSON.stringify(result).length > FLOW_LIMITS.traceBytes) {
    // Over the cap: keep the first entries and fail naming the limit; the trace never grows past its bound.
    result = {...result, trace: result.trace.slice(0, 10).map(({expect, ...e}) => e), failure: {reason: 'trace_limit', limit: 'traceBytes', ...(failure?.step !== undefined ? {step: failure.step} : {})}};
  }
  const ok = !result.failure && passed;
  const reason = ok ? `All ${flow.steps.length} steps passed${flow.outcomes.length ? ` and ${flow.outcomes.length} required outcome${flow.outcomes.length === 1 ? ' was' : 's were'} observed` : ', each page answering the status it must'}` : redact(reasonText(result.failure, flow, deadlineMs), 290);
  const failureSnapshot=ok?undefined:tryCaptureFailureSnapshot({requestSecrets:Object.values(credentials).map(c=>c.value),masks:snapshotPolicy?.masks??[],version:1,method:'GET',url:text(plainUrl(definition.url)),redirects:[],requestHeaders:{},responseHeaders:{},status:null,durationMs:completedAt-startedAt,body:reason,bodyTruncated:false,policyVersion:snapshotPolicy?.version??0,...(failureArtifacts??{screenshot:{unavailable:'capture_failed'},artifacts:{video:{unavailable:'capture_failed'},trace:{unavailable:'capture_failed'},waterfall:[],console:[]}})});
  return finish(observation({...(failureSnapshot?{failureSnapshot}:{}),completedAt, outcome: ok ? 'pass' : 'target_failure', checks: [{assertion: 'flow', pass: ok, reason}], flow: result}));
  }
}
