// Runs the built Uptime over the thirty days in world.mjs and writes down what it did.
//   node switch-key/run.mjs                 measure this build and compare it with truth.json (exit 1 when a case changed)
//   node switch-key/run.mjs --write         measure and rewrite the "new" side of truth.json
//   node switch-key/run.mjs --judge         keep what was measured and take judgement.json and the old side in again
//   node switch-key/run.mjs --only ID,ID   measure some cases and print them
//   node switch-key/run.mjs --continuous FROM TO    every minute from FROM to TO ('10-15 08:00'), to test the skipping of quiet hours
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openInstallation} from './live.mjs';
import {applySetup, setup} from './setup.mjs';
import {cases, iso, local, minute, period, world} from './world.mjs';
import {buildTruth, differences, newSide} from './truth.mjs';

const args = process.argv.slice(2), option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const PARTS = 8, ceil = at => Math.ceil(at / minute) * minute;
const end = c => Math.max(...c.down.map(d => d.to)), begin = c => Math.min(...c.down.map(d => d.from));
/** The minutes a case needs: enough healthy checks before it, and long enough after it for every recovery and notice. */
const everyMinute = new Set(setup.checks.filter(k => k.definition.intervalMs === minute).map(k => k.key));
const span = c => { const quick = c.down.every(d => everyMinute.has(d.site)); return {from: ceil(begin(c)) - (quick ? 7 : 17) * minute, to: Math.min(Math.max(ceil(end(c)) + (quick ? 12 : 22) * minute, c.until ?? 0), period.to)} };

function stretches(list) {
  const merged = [];
  for (const s of list.map(c => ({...span(c), cases: [c]})).sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && s.from <= last.to + 10 * minute) { last.to = Math.max(last.to, s.to); last.cases.push(...s.cases) } else merged.push(s);
  }
  return merged;
}

async function measure(parts) {
  const start = Date.parse(setup.installedAt), shop = await openInstallation({start, world: (url, now) => world(url, now), owner: setup.owner, business: 'Tidewater Ledger'});
  try {
    const {checks, contacts} = await applySetup(shop.owner, at => shop.setClock(start + at * minute + 1000));
    shop.sent.length = 0; // the security notices of setting up
    // The first checks after setting up: every monitor starts Healthy, as an installation that has been running does.
    for (let at = start + 5 * minute; at <= start + 25 * minute; at += minute) await shop.tick(at);
    let ticks = 21;
    for (const {from, to} of parts) for (let at = from; at <= to; at += minute) { await shop.tick(at); ticks++ }
    const q = async sql => (await shop.db.prepare(sql).all()).results;
    const key = Object.fromEntries(Object.entries(checks).map(([k, id]) => [id, k])), contact = Object.fromEntries(Object.entries(contacts).map(([k, id]) => [id, k]));
    const events = (await q("SELECT id,kind,event FROM outbox ORDER BY rowid")).map(row => ({id: row.id, kind: row.kind, ...JSON.parse(row.event)}));
    const jobs = await q(`SELECT j.event_id,j.destination_id,j.kind,j.finished_at,COALESCE(CASE WHEN j.state='queued' THEN d.state END,j.state) state,
      COALESCE(j.code,(SELECT a.code FROM notification_delivery_attempts a WHERE a.delivery_id=j.id ORDER BY number DESC LIMIT 1)) code,
      (SELECT MIN(started_at) FROM notification_delivery_attempts a WHERE a.delivery_id=j.id) started_at
      FROM notification_jobs j LEFT JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id ORDER BY j.rowid`);
    const slots = await q('SELECT monitor_id,due_at,hosted FROM slots ORDER BY due_at');
    // Uptime also writes to its owner about itself: a daily "all healthy", and a note when its schedule stood still (here: the hours this script skips).
    const aboutItself = shop.sent.filter(s => s.to === setup.owner.email && s.title.startsWith('Uptime')), left = shop.sent.length - aboutItself.length;
    assert.equal(jobs.filter(j => j.state === 'accepted').length, left, 'every accepted delivery left the Worker, and nothing else did');
    const byEvent = Object.groupBy(jobs, j => j.event_id);
    return {ticks, aboutItself: aboutItself.map(s => [iso(s.at), s.title]),
      events: events.map(e => ({check: key[e.monitorId], kind: e.kind, at: e.observedAt, incident: e.incidentKey, why: e.explanation, downtime: e.incidentContext?.downtimeSeconds ?? null,
        deliveries: (byEvent[e.id] ?? []).map(j => ({to: contact[j.destination_id], channel: j.kind, at: j.state === 'accepted' ? j.started_at ?? j.finished_at : null, state: j.state, code: j.code}))})),
      failed: slots.map(s => ({check: key[s.monitor_id], at: s.due_at, attempts: JSON.parse(s.hosted ?? '{}').attempts ?? []})).filter(s => s.attempts.length && s.attempts.at(-1).outcome !== 'pass').map(({check, at, attempts}) => ({check, at, outcome: attempts.at(-1).outcome, why: attempts.at(-1).checks.filter(c => !c.pass).map(c => c.reason).join('; ')})),
      visits: Object.fromEntries(Object.keys(checks).map(k => [k, shop.visits.filter(v => v.host.startsWith(k + '.')).length])),
      firstVisits: Object.fromEntries(Object.keys(checks).map(k => [k, shop.visits.filter(v => v.host.startsWith(k + '.')).slice(0, 3).map(v => iso(v.at).slice(11, 16))]))};
  } finally { await shop.close() }
}

export function perCase(results, c) {
  const {from, to} = span(c), sites = [...new Set(c.down.map(d => d.site === 'signupJourney' ? 'signup' : d.site))];
  const inside = row => sites.includes(row.check) && row.at >= from && row.at <= to + minute;
  const events = results.flatMap(r => r.events).filter(inside).sort((a, b) => a.at - b.at), failed = results.flatMap(r => r.failed).filter(inside);
  return {events, failed, sites};
}

async function child(file) {
  const {part} = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file + '.out', JSON.stringify(await measure(stretches(cases.filter(c => part.includes(c.id))))));
}

async function main() {
  if (option('--child')) return child(option('--child'));
  if (args.includes('--continuous')) {
    const [from, to] = args.slice(args.indexOf('--continuous') + 1).map(local);
    const inside = cases.filter(c => span(c).from >= from && span(c).to <= to), whole = await measure([{from, to}]), skipped = await measure(stretches(inside));
    for (const c of inside) assert.deepEqual(plain(perCase([whole], c)), plain(perCase([skipped], c)), c.id);
    console.log(`${inside.length} cases came out the same with all ${whole.ticks} minutes run as with ${skipped.ticks}: ${inside.map(c => c.id).join(', ')}`);
    return;
  }
  const path = new URL('./truth.json', import.meta.url);
  if (args.includes('--judge')) {
    const kept = new Map(JSON.parse(await readFile(path, 'utf8')).cases.map(c => [c.id, c.new])), truth = await buildTruth(cases, c => kept.get(c.id));
    await writeFile(path, serialize(truth));
    return console.log('truth.json written again; what Uptime did was kept as measured');
  }
  const wanted = option('--only')?.split(','), list = wanted ? cases.filter(c => wanted.includes(c.id)) : cases;
  // Each part is an installation of its own that starts from the same setup; the longest stretches are shared out first.
  const parts = Array.from({length: Math.min(PARTS, list.length)}, () => ({length: 0, ids: []}));
  for (const s of stretches(list).sort((a, b) => (b.to - b.from) - (a.to - a.from))) { const least = parts.reduce((a, b) => b.length < a.length ? b : a); least.length += s.to - s.from; least.ids.push(...s.cases.map(c => c.id)) }
  const directory = await mkdtemp(join(tmpdir(), 'switch-key-')), began = Date.now();
  try {
    const results = await Promise.all(parts.filter(p => p.ids.length).map(async ({ids}, i) => {
      const file = join(directory, `part-${i}.json`); await writeFile(file, JSON.stringify({part: ids}));
      let errors = ''; const code = await new Promise((done, fail) => { const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--child', file], {stdio: ['ignore', 'ignore', 'pipe']}); p.stderr.on('data', d => { errors += d }); p.on('close', done).on('error', fail) });
      assert.equal(code, 0, 'part ' + i + ' stopped: ' + errors);
      return JSON.parse(await readFile(file + '.out', 'utf8'));
    }));
    console.log(`${list.length} cases, ${results.reduce((n, r) => n + r.ticks, 0)} scheduled minutes, ${Math.round((Date.now() - began) / 1000)} s`);
    if (option('--raw')) await writeFile(option('--raw'), JSON.stringify(results));
    const truth = await buildTruth(list, c => newSide(c, perCase(results, c)));
    if (wanted) return console.log(JSON.stringify(truth.cases, null, 1));
    console.log('first checks at', JSON.stringify(results[0].firstVisits));
    if (args.includes('--write')) { await writeFile(path, serialize(truth)); return console.log('truth.json written') }
    const changed = differences(JSON.parse(await readFile(path, 'utf8')), truth);
    console.log(changed.length ? changed.join('\n') : `This build does what truth.json says in all ${truth.cases.length} cases.`);
    process.exitCode = changed.length ? 1 : 0;
  } finally { await rm(directory, {recursive: true, force: true}) }
}
const plain = ({events, failed}) => ({events: events.map(({incident, ...e}) => e), failed});
const serialize = truth => `{\n "about": ${JSON.stringify(truth.about, null, 1).replaceAll('\n', '\n ')},\n "cases": [\n${truth.cases.map(c => '  ' + JSON.stringify(c)).join(',\n')}\n ]\n}\n`;
await main();
