// Works out what the old services recorded and sent for the events in world.mjs, and writes the history files.
//   node switch-key/history.mjs      rewrites switch-key/history/
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {canaries, cases, contacts, failsAtPingdom, iso, local, minute, period, pingdomChecks, pingdomWindows, wall, world} from './world.mjs';

const DAY = 86400e3, inWindow = (key, at) => pingdomWindows.some(w => w.check === key && at >= w.from && (at - w.from) % (7 * DAY) < w.to - w.from);
const unknownCase = cases.find(c => c.unknown);
/** Every test Pingdom made of one check, as runs of up, down and unknown. */
function pingdomStates(key) {
  const rule = pingdomChecks[key], step = rule.resolution * minute, first = period.from + (rule.phase ?? 0) * minute + rule.second * 1000, states = [];
  for (let at = first; at < period.to; at += step) {
    const lost = unknownCase.unknown[0] === key && at >= unknownCase.unknown[1] && at < unknownCase.unknown[2];
    const status = lost || inWindow(key, at) ? 'unknown' : failsAtPingdom(key, at) ? 'down' : 'up', last = states.at(-1);
    if (last?.status === status) last.to = at + step; else { if (last) last.to = at; states.push({status, from: at, to: at + step}) }
  }
  states.at(-1).to = period.to;
  return states;
}
const states = Object.fromEntries(Object.keys(pingdomChecks).map(key => [key, pingdomStates(key)]));

/** A canary run every five minutes; the alarm goes off when two whole periods in a row hold no good run. */
function canaryRuns(key) {
  const {phase, second} = canaries[key], runs = [];
  for (let at = period.from + phase * minute + second * 1000; at < period.to; at += 5 * minute) runs.push({at, failed: cases.some(c => c.down.some(d => d.site === key && at >= d.from && at < d.to))});
  return runs;
}
function alarms(key) {
  const list = []; let streak = 0, open = null;
  for (const {at, failed} of canaryRuns(key)) {
    const decided = Math.floor(at / (5 * minute)) * 5 * minute + 6 * minute; streak = failed ? streak + 1 : 0;
    if (streak === 2) { open = {from: decided, to: null, firstFailedRun: at - 5 * minute}; list.push(open) }
    if (!failed && open) { open.to = decided; open = null }
  }
  return list;
}
const alarmed = Object.fromEntries(Object.keys(canaries).map(key => [key, alarms(key)]));
const caseOf = (key, from, to) => cases.find(c => c.down.some(d => d.site === key && d.from < (to ?? Infinity) && d.to > from));

function messages(key, row) {
  const rule = pingdomChecks[key], tests = Math.round(((row.to ?? period.to) - row.from) / (rule.resolution * minute)), list = [];
  if (tests < rule.n) return [];
  const lost = caseOf(key, row.from, row.to)?.alerts === 'lost';
  const send = (at, status) => {
    if (rule.to !== 'team') {
      list.push({at: at + 9000, what: status, to: contacts.priya.name, channel: 'sms', address: contacts.priya.sms, result: lost ? 'no_credits' : 'delivered'});
      if (rule.to === 'both') list.push({at: at + 12000, what: status, to: contacts.priya.name, channel: 'email', address: contacts.priya.email, result: lost ? 'not_delivered' : 'sent'});
    } else list.push({at: at + 12000, what: status, to: contacts.team.name, channel: 'email', address: contacts.team.email, result: 'sent'});
  };
  send(row.from + (rule.n - 1) * rule.resolution * minute, 'down');
  if (row.to !== null) send(row.to, 'up');
  return list;
}
// The rows of the plain file, oldest first. An outage still running when the history was taken has no end.
const events = [];
for (const key of Object.keys(pingdomChecks)) for (const s of states[key]) if (s.status !== 'up') {
  const row = {service: 'Pingdom', key, check: pingdomChecks[key].name, address: `https://${key}.tidewater.example.com${pingdomChecks[key].url ?? '/'}`, state: s.status, from: s.from, to: s.to >= period.to ? null : s.to};
  row.alerts = s.status === 'down' ? messages(key, row) : [];
  const times = s.status === 'down' ? caseOf(key, row.from, row.to)?.listed ?? 1 : 1;
  for (let i = 0; i < times; i++) events.push({...row});
}
for (const [key, {canary}] of Object.entries(canaries)) for (const a of alarmed[key]) events.push({service: 'CloudWatch Synthetics', key, check: canary, address: key === 'partner' ? 'https://partner.tidewater.example.com/v1/ping' : 'browser journey starting at https://signup.tidewater.example.com/', state: 'down', from: a.from, to: a.to, since: a.firstFailedRun,
  alerts: ['down', ...(a.to ? ['up'] : [])].map(what => ({at: (what === 'down' ? a.from : a.to) + 3000, what, to: contacts.team.name, channel: 'email', address: contacts.team.email, result: 'sent'}))});
events.sort((a, b) => a.from - b.from || a.key.localeCompare(b.key)).forEach((e, i) => { e.id = 'e' + String(i + 1).padStart(2, '0') });

/** The old service's half of a truth row. */
export function oldSide(c) {
  const mine = events.filter(e => c.down.some(d => d.site === e.key && d.from < (e.to ?? Infinity) && d.to > (e.since ?? e.from))), alerts = mine.flatMap(e => e.alerts), told = alerts.filter(a => a.what === 'down' && ['sent', 'delivered'].includes(a.result)).sort((a, b) => a.at - b.at);
  const began = Math.min(...c.down.map(d => d.from)), last = Math.max(...c.down.map(d => d.to));
  return {
    events: mine.map(e => e.id),
    really: {check: [...new Set(c.down.map(d => d.site))], from: iso(began), to: last === Infinity ? null : iso(last), minutes: last === Infinity ? null : Math.round((last - began) / 6000) / 10, ...(c.down.some(d => d.how.only) ? {but: 'nothing was wrong'} : {})},
    old: {
      recorded: mine.map(e => ({id: e.id, state: e.state, from: iso(e.from), to: iso(e.to)})),
      firstTold: told.length ? {at: iso(told[0].at), to: told[0].to, channel: told[0].channel, minutesAfterStart: Math.round((told[0].at - began) / 6000) / 10} : null,
      messages: alerts.length, reachedSomebody: told.length > 0,
      ...(alerts.some(a => ['no_credits', 'not_delivered'].includes(a.result)) ? {failedMessages: alerts.filter(a => ['no_credits', 'not_delivered'].includes(a.result)).length} : {}),
    },
  };
}
export {events};

const sec = ms => Math.floor(ms / 1000);
function pingdomCapture() {
  const taken = sec(period.to), checks = Object.entries(pingdomChecks), responses = {};
  const summary = ([key, c]) => ({id: c.id, name: c.name, type: 'http', hostname: key + '.tidewater.example.com', resolution: c.resolution, status: states[key].at(-1).status === 'down' ? 'down' : 'up', created: 1767225600, ipv6: false, tags: [], severity: 'HIGH'});
  responses['/checks'] = {checks: checks.map(summary), counts: {total: checks.length, limited: checks.length, filtered: checks.length}};
  for (const entry of checks) {
    const [key, c] = entry, {severity, type, ...rest} = summary(entry);
    responses['/checks/' + c.id] = {check: {...rest, type: {http: {url: c.url ?? '/', encryption: true, port: 443, verify_certificate: true, ...(c.shouldcontain ? {shouldcontain: c.shouldcontain} : {})}}, probe_filters: ['region: NA'], sendnotificationwhendown: c.n, notifyagainevery: 0, notifywhenbackup: true, userids: String(c.to === 'team' ? contacts.team.id : contacts.priya.id), ...(c.slowerThanMs ? {responsetime_threshold: c.slowerThanMs} : {})}};
    const rows = states[key].map(s => ({status: s.status, timefrom: sec(s.from), timeto: sec(s.to)}));
    const twice = rows.findIndex(r => r.status === 'down' && caseOf(key, r.timefrom * 1000, r.timeto * 1000)?.listed);
    // Two pages that overlap by the rows around one outage.
    responses['/summary.outage/' + c.id] = twice < 0 ? {summary: {states: rows}} : [{summary: {states: rows.slice(0, twice + 1)}}, {summary: {states: rows.slice(twice)}}];
  }
  responses['/alerting/contacts'] = {contacts: [
    {id: contacts.priya.id, name: contacts.priya.name, paused: false, type: 'user', owner: true, notification_targets: {email: [{severity: 'HIGH', address: contacts.priya.email}], sms: [{severity: 'HIGH', country_code: '1', number: contacts.priya.sms, provider: 'esendex'}]}, teams: []},
    {id: contacts.team.id, name: contacts.team.name, paused: false, type: 'contact', owner: false, notification_targets: {email: [{severity: 'HIGH', address: contacts.team.email}]}, teams: []}]};
  responses['/alerting/teams'] = {teams: []};
  responses['/maintenance'] = {maintenance: pingdomWindows.map(w => ({id: w.id, description: w.description, from: sec(w.from), to: sec(w.to), recurrencetype: 'week', repeatevery: 1, effectiveto: sec(w.effectiveTo), checks: {uptime: [pingdomChecks[w.check].id], tms: []}}))};
  const user = name => Object.values(contacts).find(c => c.name === name);
  const seen = new Set(), alerts = [];
  for (const e of events.filter(e => e.service === 'Pingdom')) for (const a of e.alerts) {
    const short = `${e.check} is ${a.what.toUpperCase()}`, row = {username: a.to, userid: user(a.to).id, checkid: pingdomChecks[e.key].id, time: sec(a.at), via: a.channel, status: a.result, messageshort: short, messagefull: `${short} (${e.address})`, sentto: a.address, charged: a.channel === 'sms' && a.result === 'delivered'}, same = JSON.stringify(row);
    if (!seen.has(same)) { seen.add(same); alerts.push(row) }
  }
  responses['/actions'] = {actions: {alerts: alerts.sort((a, b) => b.time - a.time)}};
  return {format: 'pingdom-api-3.1', capturedAt: taken, responses};
}
function cloudWatch() {
  const items = [];
  for (const [key, {alarm}] of Object.entries(canaries)) for (const a of alarmed[key]) for (const [at, from, to] of [[a.from, 'OK', 'ALARM'], ...(a.to ? [[a.to, 'ALARM', 'OK']] : [])]) {
    items.push({AlarmName: alarm, AlarmType: 'MetricAlarm', Timestamp: new Date(at).toISOString(), HistoryItemType: 'StateUpdate', HistorySummary: `Alarm updated from ${from} to ${to}`, HistoryData: JSON.stringify({version: '1.0', oldState: {stateValue: from}, newState: {stateValue: to, stateReason: to === 'ALARM' ? 'Threshold Crossed: 2 out of the last 2 datapoints were less than the threshold (100.0)' : 'Threshold Crossed: 1 datapoint was not less than the threshold (100.0)'}})});
    items.push({AlarmName: alarm, AlarmType: 'MetricAlarm', Timestamp: new Date(at + 3000).toISOString(), HistoryItemType: 'Action', HistorySummary: 'Successfully executed action arn:aws:sns:us-east-1:000000000000:tidewater-team'});
  }
  return {
    DescribeAlarms: {MetricAlarms: Object.values(canaries).map(({canary, alarm}) => ({AlarmName: alarm, Namespace: 'CloudWatchSynthetics', MetricName: 'SuccessPercent', Dimensions: [{Name: 'CanaryName', Value: canary}], Statistic: 'Average', Period: 300, EvaluationPeriods: 2, DatapointsToAlarm: 2, Threshold: 100, ComparisonOperator: 'LessThanThreshold', TreatMissingData: 'missing', ActionsEnabled: true, AlarmActions: ['arn:aws:sns:us-east-1:000000000000:tidewater-team'], OKActions: ['arn:aws:sns:us-east-1:000000000000:tidewater-team']})), CompositeAlarms: []},
    DescribeCanaries: {Canaries: Object.values(canaries).map(({canary}) => ({Name: canary, Schedule: {Expression: 'rate(5 minutes)', DurationInSeconds: 0}, Status: {State: 'RUNNING'}}))},
    DescribeAlarmHistory: {AlarmHistoryItems: items.sort((a, b) => a.Timestamp < b.Timestamp ? 1 : -1)},
  };
}
const plain = e => ({id: e.id, service: e.service, check: e.check, address: e.address, state: e.state, from: iso(e.from), to: iso(e.to), alerts: e.alerts.map(a => ({at: iso(a.at), what: a.what, to: a.to, channel: a.channel, result: a.result}))});
const lines = list => `[\n${list.map(row => '  ' + JSON.stringify(row)).join(',\n')}\n ]`;
const neutral = (about, list) => `{\n "company": "Tidewater Ledger",\n "from": "${iso(period.from)}",\n "to": "${iso(period.to)}",\n "about": ${JSON.stringify(about)},\n "maintenanceInPingdom": ${JSON.stringify(pingdomWindows.map(w => ({check: pingdomChecks[w.check].name, description: w.description, first: {from: iso(w.from), to: iso(w.to)}, repeats: 'every 7 days, as UTC instants'})))},\n "events": ${lines(list.map(plain))}\n}\n`;
const csvTime = ms => ms === null ? '' : wall(ms);
const csvRow = e => [e.check, csvTime(e.from), csvTime(e.to), e.to === null ? '' : Math.round((Date.parse(wall(e.to) + 'Z') - Date.parse(wall(e.from) + 'Z')) / minute), e.alerts.filter(a => a.what === 'down').map(a => `${a.channel} ${a.result}`).join(' + ') || 'none'].join(',');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = name => new URL('./history/' + name, import.meta.url);
  await mkdir(out(''), {recursive: true});
  const capture = pingdomCapture(), files = {
    'pingdom-api.json': JSON.stringify(capture, (k, v) => v, 1).replace(/\{\n\s+("(?:status|username)"[^{}]*?)\n\s+\}/g, (_, body) => '{' + body.replace(/\n\s+/g, ' ') + '}') + '\n',
    'cloudwatch-api.json': JSON.stringify(cloudWatch(), null, 1) + '\n',
    'events.json': neutral('Every outage, unknown stretch and alarm the old services hold, once per row they hold. Times carry their offset.', events),
    'outages-local-times.csv': ['Check,Down from,Up again,Minutes,Alert', ...events.filter(e => e.state === 'down').map(csvRow)].join('\n') + '\n',
  };
  const pick = id => events.find(e => caseOf(e.key, e.from, e.to)?.id === id);
  files['nearly-empty.json'] = neutral('A company with two outages on record in the whole period.', [pick('api-thu-morning'), pick('slow-page')]);
  for (const [name, text] of Object.entries(files)) await writeFile(out(name), text);
  console.log(`${events.length} events, ${events.filter(e => e.state === 'down').length} of them outages; ${Object.entries(files).map(([n, t]) => `${n} ${Math.round(t.length / 1024)} KB`).join(', ')}`);
}
export {local, world};
