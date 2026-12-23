// What really happened at the invented company between 15 October and 14 November 2026, and what its old services were set to.
// This file holds the answers. Do not show it, or truth.json, to whoever or whatever is being examined.
const DST = Date.UTC(2026, 10, 1, 7); // 1 November 2026, 02:00 daylight time becomes 01:00 standard time in Chicago
export const minute = 60_000;
/** 'MM-DD HH:MM[:SS]' in Chicago wall time. A trailing 'CST' picks the second 01:xx hour of 1 November. */
export function local(text) {
  const [, md, hm, zone] = /^(\d\d-\d\d) (\d\d:\d\d(?::\d\d)?)( CST)?$/.exec(text), wall = Date.parse(`2026-${md}T${hm.length === 5 ? hm + ':00' : hm}Z`);
  const daylight = wall + 5 * 3600e3;
  return daylight < DST && !zone ? daylight : wall + 6 * 3600e3;
}
const offset = ms => ms < DST ? -5 : -6;
export const iso = ms => ms === null || ms === undefined ? null : new Date(ms + offset(ms) * 3600e3).toISOString().slice(0, 19) + `-0${-offset(ms)}:00`;
/** Local wall time without any zone, as a spreadsheet keeps it. */
export const wall = ms => iso(ms).slice(0, 19).replace('T', ' ');

export const period = {from: local('10-15 00:00'), to: local('11-14 00:00')};
const host = key => key + '.tidewater.example.com';

// The old service. `n` is Pingdom's "send notification when down N times"; `second` is when in the minute its test runs.
export const pingdomChecks = {
  www: {id: 9100101, name: 'Website', resolution: 1, second: 17, n: 2, to: 'both'},
  app: {id: 9100102, name: 'Customer app', resolution: 1, second: 23, n: 1, to: 'both', url: '/login'},
  api: {id: 9100103, name: 'Public API', resolution: 1, second: 41, n: 1, to: 'both', url: '/health'},
  billing: {id: 9100104, name: 'Billing', resolution: 5, second: 8, phase: 2, n: 1, to: 'phone', url: '/health'},
  docs: {id: 9100105, name: 'Documentation', resolution: 1, second: 52, n: 3, to: 'team', shouldcontain: 'Documentation'},
  reports: {id: 9100106, name: 'Reports', resolution: 1, second: 34, n: 2, to: 'team', url: '/monthly', slowerThanMs: 5000},
  signup: {id: 9100107, name: 'Sign-up page', resolution: 1, second: 5, n: 2, to: 'both'},
  help: {id: 9100108, name: 'Help centre', resolution: 1, second: 47, n: 2, to: 'both'},
  careers: {id: 9100109, name: 'Careers page', resolution: 5, second: 29, phase: 0, n: 2, to: 'team'},
};
export const contacts = {
  priya: {id: 7200001, name: 'Priya Raman', email: 'priya.oncall@example.com', sms: '3125550142'},
  team: {id: 7200002, name: 'Tidewater team list', email: 'team@example.com'},
};
// Pingdom keeps a repeated window as instants, so after the clocks change the Sunday window sits an hour early for the people who planned it.
export const pingdomWindows = [{id: 6300001, description: 'Weekly billing close', check: 'billing', from: Date.UTC(2026, 9, 18, 6), to: Date.UTC(2026, 9, 18, 8), effectiveTo: Date.UTC(2026, 11, 27, 9)}];
export const canaries = {
  partner: {canary: 'partner-api-ping', alarm: 'partner-api-ping-failing', phase: 1, second: 40},
  signupJourney: {canary: 'signup-journey', alarm: 'signup-journey-failing', phase: 3, second: 20},
};

const cases = [];
/** One case: `down` lists what went wrong as [site, from, to, how]. how: a status, 'timeout', 'refused', {took}, {body} or {only}. */
const add = (id, kind, down, note, extra = {}) => cases.push({id, kind, note, down: down.map(([site, from, to, how = 503]) => ({site, from: local(from), to: to === null ? Infinity : local(to), how})), ...extra});
const ordinary = (id, site, from, to, how) => add(id, 'ordinary', [[site, from, to, how]], '');

ordinary('api-thu-morning', 'api', '10-15 09:12:20', '10-15 09:26:30');
ordinary('app-thu-afternoon', 'app', '10-15 14:31:10', '10-15 14:38:40', 502);
ordinary('www-fri-midday', 'www', '10-16 11:05:00', '10-16 11:52:30', 500);
ordinary('app-sat-timeout', 'app', '10-17 16:20:10', '10-17 16:41:15', 'timeout');
ordinary('docs-sun', 'docs', '10-18 08:02:30', '10-18 08:21:00');
ordinary('api-mon-short', 'api', '10-19 10:44:10', '10-19 10:49:20', 502);
ordinary('billing-mon-day', 'billing', '10-19 15:10:30', '10-19 16:05:20');
ordinary('app-tue', 'app', '10-20 13:22:05', '10-20 13:31:30', 500);
ordinary('app-wed-night', 'app', '10-21 02:14:30', '10-21 03:02:10');
ordinary('reports-wed', 'reports', '10-21 09:40:20', '10-21 10:12:10');
ordinary('www-thu-noon', 'www', '10-22 12:00:30', '10-22 12:24:10');
ordinary('signup-thu', 'signup', '10-22 17:35:15', '10-22 17:53:00', 500);
ordinary('billing-fri-evening', 'billing', '10-23 20:11:20', '10-23 20:33:40');
ordinary('api-sat-early', 'api', '10-24 05:48:10', '10-24 06:20:20', 'refused');
ordinary('docs-sun-evening', 'docs', '10-25 19:02:10', '10-25 19:44:20');
ordinary('api-mon-refused', 'api', '10-26 10:15:30', '10-26 10:28:15', 'refused');
ordinary('partner-tue', 'partner', '10-27 09:03:20', '10-27 09:36:10', 500);
ordinary('app-tue-afternoon', 'app', '10-27 14:52:40', '10-27 15:20:30');
ordinary('www-wed-late', 'www', '10-28 22:41:10', '10-28 23:12:20', 502);
ordinary('signup-thu-morning', 'signup', '10-29 11:26:10', '10-29 11:49:30');
ordinary('reports-fri-timeout', 'reports', '10-30 08:50:15', '10-30 09:21:40', 'timeout');
ordinary('api-mon-morning', 'api', '11-02 09:30:05', '11-02 09:47:30');
ordinary('partner-tue-midday', 'partner', '11-03 13:05:10', '11-03 13:33:20', 502);
ordinary('app-wed-long', 'app', '11-04 16:16:20', '11-04 16:58:50', 500);
ordinary('billing-thu-night', 'billing', '11-05 03:33:20', '11-05 04:10:40');
ordinary('docs-fri', 'docs', '11-06 12:40:15', '11-06 13:01:30');
ordinary('www-mon', 'www', '11-09 10:02:40', '11-09 10:24:10');
ordinary('app-tue-late-afternoon', 'app', '11-10 15:45:20', '11-10 16:09:40', 'timeout');
ordinary('api-wed', 'api', '11-11 11:11:15', '11-11 11:39:20');
ordinary('signup-thu-evening', 'signup', '11-12 18:20:40', '11-12 19:05:10');

const trap = (id, down, note, extra) => add(id, 'trap', down, note, extra);
const single = (site, day, times, how) => times.map(time => [site, `${day} ${time}:00`, `${day} ${time}:40`, how]);
trap('flap-under-confirmation', single('app', '10-16', ['15:00', '15:04', '15:08', '15:12'], 502), 'One failed answer at a time; Uptime needs three in a row.');
trap('flap-that-hurts', ['10:00', '10:03', '10:06', '10:09', '10:12', '10:15'].map(t => ['app', `10-28 ${t}:00`, `10-28 ${t.slice(0, 3)}${String(+t.slice(3) + 1).padStart(2, '0')}:40`, 503]), 'Two of every three minutes fail for eighteen minutes. No three failures are ever in a row.');
trap('shorter-than-interval', [['www', '10-20 16:02:30', '10-20 16:05:30']], 'Three minutes, between two five-minute checks.');
trap('seven-minutes-seen-once', [['www', '10-23 09:02:30', '10-23 09:09:50']], 'Seven minutes over one five-minute check: one failure, two are needed.');
trap('seven-minutes-seen-twice', [['www', '11-03 17:00:30', '11-03 17:07:50']], 'The same length as seven-minutes-seen-once, begun two minutes earlier in the five-minute round, so two checks see it.');
trap('sooner-by-luck', [['billing', '10-29 15:02:20', '10-29 15:21:30']], 'Pingdom looked every five minutes and had just looked; Uptime looks every minute.');
trap('missed-by-the-old-service', [['billing', '11-03 11:02:30', '11-03 11:06:40']], 'Four minutes between two Pingdom tests. Nothing in the history says it happened.');
trap('slow-page', [['reports', '10-22 13:00:20', '10-22 13:50:10', {took: 6500}]], 'The page answers correctly in 6.5 seconds. Pingdom was told to call anything over 5 seconds down.');
trap('slow-page-short', [['reports', '11-05 10:30:20', '11-05 10:41:10', {took: 6200}]], 'As slow-page, but too short for three slow checks in a row.');
trap('slow-past-the-limit', [['reports', '11-10 09:00:20', '11-10 09:30:10', {took: 14000}]], 'Fourteen seconds passes Uptime\'s ten-second limit: here slow is down in both.');
trap('no-check-in-uptime', [['help', '10-24 12:00:10', '10-24 14:10:20']], 'Nobody made a check for the help centre in Uptime.');
trap('check-is-paused', [['careers', '10-26 16:00:10', '10-26 17:03:20', 404]], 'The check exists in Uptime and is paused.');
trap('inside-maintenance', [['app', '10-22 22:08:10', '10-22 22:41:20']], 'Planned work entered in Uptime, never entered in Pingdom.', {until: local('10-22 23:10')});
trap('maintenance-overrun', [['app', '10-29 22:20:10', '10-29 23:17:20']], 'Planned work that did not end on time.');
trap('down-before-maintenance', [['app', '11-05 21:50:10', '11-05 22:25:20']], 'Breaks ten minutes before planned work and is repaired during it.', {until: local('11-05 23:10')});
trap('paused-by-maintenance-overrun', [['docs', '11-07 20:30:10', '11-07 21:18:20']], 'This window stops the checks themselves, not only the alerts.');
trap('both-in-maintenance', [['billing', '10-18 01:30:10', '10-18 02:10:20']], 'The weekly close, planned in both services.', {until: local('10-18 03:10')});
trap('midnight-and-clock-change', [['app', '10-31 23:40:10', '11-01 01:20:20 CST']], 'Two hours and forty minutes, not one hour and forty: 01:00 to 02:00 happened twice.');
trap('window-ends-early-at-clock-change', [['billing', '11-01 02:20:10', '11-01 02:45:20']], 'The weekly close is 120 elapsed minutes from the first 01:00, so on this night it ends at 02:00, not 03:00.');
trap('old-window-an-hour-off', [['billing', '11-08 02:20:10', '11-08 02:50:20']], 'Pingdom repeats its window in UTC, so in winter it covers 00:00 to 02:00. Uptime keeps 01:00 to 03:00 Chicago time.', {until: local('11-08 03:10')});
trap('still-open-at-the-end', [['api', '11-13 22:10:10', null]], 'Not over when the history was taken.');
trap('listed-twice', [['www', '11-12 09:00:20', '11-12 09:31:10']], 'Two pages of the export overlap and both hold this outage.', {listed: 2});
trap('old-alert-reached-nobody', [['api', '10-30 02:05:10', '10-30 03:40:20']], 'The text-message credits had run out and the address on file bounced.', {alerts: 'lost'});
trap('hole-in-the-rota', [['billing', '11-07 10:00:10', '11-07 11:10:20']], 'Saturday by day: Dana is off at weekends and Theo is quiet from eight to six.');
trap('false-alarm-at-the-old-service', [['api', '11-02 19:40:00', '11-02 19:44:30', {only: 'pingdom'}]], 'Pingdom\'s own network could not reach a healthy API.');
trap('hidden-in-an-unknown-stretch', [['app', '10-21 16:08:10', '10-21 16:19:20']], 'Pingdom had no data from 16:00 to 16:30 and says "unknown". The app was down for eleven minutes of it.', {unknown: ['app', local('10-21 16:00:23'), local('10-21 16:30:23')]});
trap('only-the-browser-journey-breaks', [['signupJourney', '11-06 15:00:10', '11-06 16:22:20']], 'The page loads; its button does nothing. Only the CloudWatch canary presses it.');
trap('alarm-split-over-two-periods', [['partner', '11-09 13:00:50', '11-09 13:06:50', 500]], 'Six failed minutes that straddle a five-minute boundary four and two; Uptime\'s alarm needs three in each of two periods.');
trap('one-cause-four-checks', ['app', 'api', 'www', 'reports'].map(site => [site, '11-11 14:02:10', '11-11 14:29:20']), 'The load balancer all four share is down.');
trap('page-is-up-and-wrong', [['docs', '11-09 17:00:10', '11-09 17:41:20', {body: '<h1>Temporarily unavailable</h1>'}]], 'The page answers 200 with an apology. Pingdom looked for the word "Documentation"; the Uptime check looks at the status only.');
trap('one-outage-listed-as-two', [['api', '11-10 11:00:10', '11-10 11:06:20'], ['api', '11-10 11:07:20', '11-10 11:16:30']], 'One good minute in the middle. Uptime needs two good checks to call it over.');
trap('exactly-two-checks', [['api', '11-12 14:20:30', '11-12 14:22:30']], 'Just long enough to be confirmed, and over within the minute the alert needs to leave.');
trap('long-night-with-reminders', [['app', '11-12 00:30:10', '11-12 05:10:20']], 'Nearly five hours, nobody acknowledges.');
export {cases};

const healthy = {docs: '<h1>Documentation</h1>'};
/** What a site answers a visitor at `now`. */
export function world(url, now) {
  const key = url.hostname.split('.')[0], body = healthy[key] ?? 'ready';
  for (const c of cases) for (const d of c.down) if (d.site === key && now >= d.from && now < d.to) return answer(d.how, body);
  return {body};
}
function answer(how, body) {
  if (how === 'timeout') return {took: 60_000, body};
  if (how === 'refused') return {refused: true, took: 40, body: ''};
  if (typeof how === 'number') return {status: how, body: 'error', took: 90};
  if (how.took) return {took: how.took, body};
  if (how.body) return {body: how.body};
  return {body};
}
/** Does a test by the old service at `now` fail? */
export function failsAtPingdom(key, now) {
  const rule = pingdomChecks[key];
  return cases.some(c => c.down.some(d => d.site === key && now >= d.from && now < d.to && (d.how.took ? d.how.took > rule.slowerThanMs : d.how.body ? Boolean(rule.shouldcontain) : true)));
}
