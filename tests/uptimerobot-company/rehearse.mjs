// Moves the invented agency from UptimeRobot into Uptime through the agent door, switches over, works a week and
// undoes the import. Run it after `pnpm run build`: node tests/uptimerobot-company/rehearse.mjs
import assert from 'node:assert/strict';
import {account, flat, saved, SECRETS, ACCOUNT_TIME_ZONE} from './account.mjs';
import {world, RECEIVER} from './world.mjs';

const w = await world(), a = account(new Date().toISOString()), sources = flat(a.monitors), counts = {ownerSteps: [], refusals: []};
const step = (name, facts) => console.log(`${name}: ${typeof facts === 'string' ? facts : JSON.stringify(facts)}`);
const owner = (name, run) => {counts.ownerSteps.push(name); return run()};
const ok = async (tool, args, write) => {const r = await w.agent(tool, args, write); assert.equal(r.refused, false, `${tool} ${JSON.stringify(r.value).slice(0, 400)}`); return r.value};
const inventory = async () => {const all = []; let cursor; do {const page = await ok('uptime.monitors.list', {limit: 100, ...(cursor ? {cursor} : {})}); all.push(...page.items); cursor = page.nextCursor} while (cursor); return all};
const incidents = async (id, from) => (await ok('uptime.incidents.list', {monitorId: id, from, to: Date.now()})).items;
const outages = () => w.edge.alerts.map(event => `${event.kind} ${event.monitor?.name ?? ''}`);
try {
 // 1. Look: the agent plans the saved file; nothing is written.
 const file = saved(a.monitors), plan = await ok('uptime.definitions.preview', {text: file});
 step('plan', plan.counts);
 const outcome = new Map(plan.entries.map(entry => [entry.index, entry])), noted = pattern => new Set(plan.notes.filter(n => pattern.test(n.note)).flatMap(n => n.entries));
 for (const [i, m] of sources.entries()) assert.ok(outcome.get(i).action === 'create' || outcome.get(i).reason, `${m.friendlyName} arrives or says why not`);
 const paused = noted(/^Paused in UptimeRobot/);
 for (const [i, m] of sources.entries()) assert.equal(paused.has(i), m.status === 'PAUSED' , `${m.friendlyName}: a check paused on purpose is named`);
 assert.equal((await inventory()).length, 0, 'a plan creates nothing');
 // 2. The owner's one decision: apply that plan. The same screen imports the saved incidents as labelled history.
 const reviewed = (await owner('apply the reviewed file', () => w.imports.preview(file))).body;
 assert.equal(reviewed.reviewDigest, plan.reviewDigest, 'the owner sees the plan the agent read');
 const batch = await w.imports.apply(reviewed); assert.equal(batch.status, 200);
 let monitors = await inventory();
 assert.equal(monitors.length, plan.counts.create); assert.ok(monitors.every(m => !m.enabled), 'everything arrives paused');
 // What arrived equals what was there, or the plan said otherwise.
 const kept = new Map((await w.json(await w.owner('/api/definitions/export'))).monitors.map(m => [m.name, m]));
 for (const [i, m] of sources.entries()) {
  const entry = outcome.get(i); if (entry.action !== 'create') continue;
  const d = kept.get(entry.name), said = pattern => plan.notes.some(n => pattern.test(n.note) && n.entries.includes(i)), same = (field, now, before) => assert.deepEqual(now, before, `${m.friendlyName}: ${field}`);
  if (entry.name !== m.friendlyName) assert.ok(said(/uses the name/));
  same('tags', [...d.tags ?? []].sort(), m.tags.map(t => t.name).sort());
  if (m.type === 'HEARTBEAT') {same('period', [d.heartbeat.maxAgeMs, d.heartbeat.graceMs], [m.interval * 1000, m.gracePeriod * 1000]); continue}
  if (d.intervalMs !== m.interval * 1000) assert.ok(said(/^Cadence change/) && d.intervalMs === 60000);
  if (m.type === 'PORT') same('port', [d.tcp.host, d.tcp.port], [m.url, m.port]);
  if (!['HTTP', 'KEYWORD'].includes(m.type)) continue;
  same('address', d.url, m.url); if (d.timeoutMs !== (m.timeout ?? 0) * 1000) assert.ok(said(/timeout/i));
  if (m.type === 'KEYWORD') same('keyword', d.assertions[m.keywordType === 'ALERT_EXISTS' ? 'bodyExcludes' : 'bodyIncludes'], m.keywordValue);
  if (m.authType !== 'NONE' || Object.keys(m.customHttpHeaders).length || m.postValueData) assert.ok(said(/^Needs a local credential/));
 }
 step('arrived as they were, or named', `${sources.filter((m, i) => outcome.get(i).action === 'create').length} of ${sources.length}`);
 const history = {text: saved(a.incidents), extractedAt: new Date().toISOString()};
 const looked = await w.json(await owner('import the saved incidents', () => w.owner('/api/definitions/history/preview', history)));
 const stored = await w.json(await w.owner('/api/definitions/history/apply', {...history, digest: looked.digest}));
 step('history', {rows: looked.rows, added: stored.addedRows, unmapped: stored.unmappedRows});
 await w.json(await owner('choose the independent address that proves the checker is online', () => w.owner('/api/external-check', {url: 'https://independent.example.org/ok'})));
 // 3. Sunday maintenance before any check runs, in the zone only the owner knows.
 counts.ownerSteps.push(`name the UptimeRobot account's time zone (${ACCOUNT_TIME_ZONE})`);
 const wrong = await w.agent('uptime.maintenance.preview', {monitorIds: [monitors[0].id], window: {name: 'Sonntagswartung', weekday: 7, time: '02:00'}}, true);
 assert.ok(wrong.refused && wrong.value.reason, 'a wrong window says what is wrong');
 const day = at => new Date(at).toISOString().slice(0, 10), now = Date.now();
 const window = {id: 'sonntag', name: 'Sonntagswartung', timeZone: ACCOUNT_TIME_ZONE, mode: 'suppress', weekly: {weekdays: [0], localTime: '02:00', durationMinutes: 120, fromDate: day(now), untilDate: day(now + 360 * 86400000)}};
 for (let i = 0; i < monitors.length; i += 100) {
  const monitorIds = monitors.slice(i, i + 100).map(m => m.id), seen = await ok('uptime.maintenance.preview', {monitorIds, window}, true);
  if (!i) step('first windows', seen.occurrences.slice(0, 2).map(o => new Date(o.startsAt ?? o.from).toISOString()));
  await ok('uptime.maintenance.update', {monitorIds, window, digest: seen.digest}, true);
 }
 // 4. Uptime starts checking while UptimeRobot still alerts: with no destination, nothing is sent.
 monitors = await inventory();
 const keep = new Set(plan.entries.filter(e => paused.has(e.index)).map(e => e.monitorId)), twins = new Set(plan.entries.filter(e => noted(/checks the same address/).has(e.index)).map(e => e.monitorId));
 const own = new Set(plan.entries.filter(e => e.credentialRef || ['ping', 'heartbeat'].includes(e.type) || noted(/requires a private runner/).has(e.index)).map(e => e.monitorId));
 let resumed = 0;
 const start = monitors.filter(m => ![keep, twins, own].some(held => held.has(m.id)));
 for (let i = 0; i < start.length; i += 8) await Promise.all(start.slice(i, i + 8).map(async m => {
  const r = await w.agent('uptime.monitors.resume', {id: m.id, version: m.revision}, true);
  if (r.refused) counts.refusals.push(`${m.name}: ${JSON.stringify(r.value)}`); else resumed++;
 }));
 step('running', {resumed, pausedOnPurpose: keep.size, sameAddressTwice: twins.size, needsRunnerOrNewUrl: own.size, refused: counts.refusals.length});
 const down = sources.filter(m => m.status === 'DOWN').map(m => new URL(m.url).hostname);
 for (const host of down) w.edge.down.add(host);
 const web = (await inventory()).filter(m => m.enabled && ['http', 'keyword'].includes(m.type)).map(m => m.id), idOf = m => plan.entries.find(e => e.index === sources.indexOf(m)).monitorId;
 const minutes = [await w.round(web)]; for (let i = 0; i < 2; i++) minutes.push(await w.round(web));
 step('Cron minutes for every website check once', {checks: web.length, minutes});
 const states = {}; for (const m of (await inventory()).filter(m => web.includes(m.id))) states[m.current.state] = (states[m.current.state] ?? 0) + 1; step('states', states);
 const sick = sources.filter(m => m.status === 'DOWN').map(idOf), open = (await Promise.all(sick.map(id => incidents(id, now - 3600000)))).flat().length;
 step('open on the day', {inUptimeRobot: down.length, inUptime: open, alerts: w.edge.alerts.length});
 // 5. Switch the alerts: the owner adds the destination here and turns UptimeRobot's contacts off in the same minute.
 await w.json(await owner('add the alert destinations, then pause the UptimeRobot monitors', () => w.owner('/api/notifications/destinations', {name: 'Bereitschaft', kind: 'webhook', url: RECEIVER + '/alarm', enabled: true})));
 for (let i = 0; i < 3; i++) await w.round(sick);
 step('alerts for outages people already know', w.edge.alerts.length);
 const fresh = sources.find(m => m.type === 'HTTP' && m.status === 'UP' && m.interval === 60 && m.authType === 'NONE' && !Object.keys(m.customHttpHeaders).length && !m.postValueData), host = new URL(fresh.url).hostname;
 w.edge.down.add(host); for (let i = 0; i < 4; i++) await w.round([idOf(fresh)]); const failed = outages();
 w.edge.down.delete(host); for (let i = 0; i < 4; i++) await w.round([idOf(fresh)]);
 step('a new outage', {failed, afterRecovery: outages()});
 // 6. The same file again changes nothing.
 const again = await ok('uptime.definitions.preview', {text: file});
 step('the same file again', again.counts); assert.equal(again.counts.create + again.counts.change, 0);
 // 7. The week.
 const target = plan.entries.find(e => e.index === sources.findIndex(m => m.lastIncident)), list = await incidents(target.monitorId, now - 3600000);
 const incident = list[0], work = await ok('uptime.incidents.read', {id: incident.triggerId}); step('incident', {status: work.status, startedAt: work.startedAt});
 await ok('uptime.incidents.acknowledge', {id: incident.triggerId, version: work.version}, true);
 await ok('uptime.incidents.note', {id: incident.triggerId, text: 'Hoster ist informiert, Ticket 4711.'}, true);
 const created = await ok('uptime.monitors.create', {definition: {name: 'Blumen Ångström – Startseite', url: 'https://www.kunde-24.example.com/', tags: ['Blumen Ångström'], enabled: true}}, true);
 step('a new customer', {id: Boolean(created.id)});
 const year = new Date(now).getUTCFullYear() - 1, past = await ok('uptime.reports.read', {id: target.monitorId, from: Date.UTC(year, 0, 1), to: Date.UTC(year, 11, 31)});
 step('last year', {native: past.availability.uptimePercent, nativeObservedMs: past.availability.observedMs, imported: past.sourceHistory?.segments.map(s => ({source: s.source, uptimePercent: s.uptimePercent})), incidents: past.sourceHistory?.sourceIncidents?.length});
 const month = await ok('uptime.reports.read', {id: target.monitorId, period: 'last-month'}); step('last month', {native: month.availability.uptimePercent, imported: month.sourceHistory?.segments.map(s => s.uptimePercent)});
 assert.ok((await inventory()).filter(m => keep.has(m.id)).every(m => !m.enabled), 'what was paused on purpose is still paused');
 // 8. No secret reached the agent, a monitor or a saved upload.
 const tables = (await w.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all()).results;
 const everything = (await Promise.all(tables.map(async ({name}) => JSON.stringify((await w.db.prepare(`SELECT * FROM "${name}"`).all()).results)))).join('\n') + JSON.stringify([plan, again, await inventory()]);
 for (const secret of SECRETS) assert.ok(!everything.includes(secret), `${secret} is stored or shown`);
 step('secrets stored or shown', '0');
 // 9. Undo keeps what is running and releases the rest.
 const undone = await w.imports.undo(batch.body); step('undo', JSON.stringify(undone.body ?? undone).slice(0, 300));
 step('after undo', {monitors: (await inventory()).length, enabled: (await inventory()).filter(m => m.enabled).length});
 step('counted', {agentCalls: w.log.length, agentRefusals: w.log.filter(l => l.refused).length, ownerSteps: counts.ownerSteps});
 for (const refusal of counts.refusals.slice(0, 5)) console.log('refused', refusal);
} finally {await w.close()}
