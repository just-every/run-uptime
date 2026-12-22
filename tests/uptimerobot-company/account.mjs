// An invented agency's whole UptimeRobot account, in the shapes the v3 API answers today (see README.md for the page
// behind each file). Deterministic: the same clock gives the same bytes. No name, domain, person or secret is real.
const HOUR = 3600, DAY = 86400;
export const TAKEN_AT = '2026-12-21T07:30:00.000Z';
/** What the account knows and no saved response carries: the time zone its maintenance windows are read in. */
export const ACCOUNT_TIME_ZONE = 'Europe/Berlin';
/** Values that must never reach the agent, a preview, a monitor or a stored upload. */
export const SECRETS = ['wk-staging-Pa55', 'intranet-Pa55-ä', 'kunden-Pa55', 'legacy-Pa55', 'Bearer tok_live_invented_91', 'invented-shop-key-17',
 'invented-edge-key-23', 'invented-header-key-31', 'invented-origin-key-44', 'invented-body-token-5', 'invented-graphql-token-6', 'invented-query-key-8'];

const customers = ['Bäckerei Süß', 'Café Été', 'Zahnarztpraxis Dr. Ørsted', 'Müller & Söhne GmbH', 'Żabka Rowery', 'Studio São Bento', 'Kanzlei Weißenfels', 'Hotel Señorial',
 'Tierarzt am Markt', 'Fjordlys AS', '東京デザイン', 'Radsport Lindner', 'Weingut Trautmann', 'Physio Nord', 'Schreinerei Holzapfel', 'Atelier Čapek', 'Buchladen Eule', 'Gärtnerei Grün',
 'Optik Brillant', 'Fahrschule Ampel', 'Yoga Loft', 'Reisebüro Kompass', 'Imkerei Honigtau'];
const slug = i => `kunde-${String(i + 1).padStart(2, '0')}`;
const person = (id, name, contacts, notifyOnly = false) => ({notifyOnly, orgAlertContactId: null, user: {id, name}, alertContacts: contacts});
const contact = (id, name, type, value, threshold = 0, recurrence = 0) => ({id, name, value, type, status: 'Active', threshold, recurrence});

export function account(takenAt = TAKEN_AT) {
 const taken = Date.parse(takenAt), iso = seconds => new Date(taken - seconds * 1000).toISOString();
 const userId = 7100001, monitors = [];
 const tagIds = new Map(), tag = name => ({id: tagIds.get(name) ?? tagIds.set(name, 300 + tagIds.size).get(name), name, color: '#5b8def'});
 const windows = [
  {id: 41, userId, name: 'Sonntagswartung', interval: 'weekly', date: '2024-03-03', time: '02:00:00', duration: 120, autoAddMonitors: true, monitorIds: [], days: [7], status: 'active', created: '2024-02-28T10:11:12.000Z', repeatEvery: 1, startDate: null, endDate: null, monthlyMode: 'days', monthWeekOrdinal: null, monthWeekday: null, nextMaintenanceStart: '2026-12-27T01:00:00.000Z'},
  {id: 42, userId, name: 'Umzug Rechenzentrum (alt)', interval: 'once', date: '2025-05-10', time: '22:00:00', duration: 480, autoAddMonitors: false, monitorIds: [], days: [], status: 'paused', created: '2025-05-01T08:00:00.000Z', repeatEvery: 1, startDate: null, endDate: null, monthlyMode: 'days', monthWeekOrdinal: null, monthWeekday: null, nextMaintenanceStart: null},
 ];
 const add = (type, friendlyName, url, interval, extra = {}) => {
  const id = 798000000 + monitors.length * 37 + 11, {tags = [], contacts = [[501, 0, 0]], old = false, ...fields} = extra;
  const monitor = {type, interval, sslBrand: null, sslExpiryDateTime: null, domainExpireDate: null, checkSSLErrors: true, sslExpirationReminder: false, domainExpirationReminder: false,
   followRedirections: true, authType: 'NONE', httpUsername: '', httpPassword: '', customHttpHeaders: {}, httpMethodType: ['HTTP', 'KEYWORD'].includes(type) ? 'HEAD' : null,
   successHttpResponseCodes: ['2xx', '3xx'], timeout: type === 'HEARTBEAT' ? null : 30, postValueData: null, postValueType: null, port: null, gracePeriod: type === 'HEARTBEAT' ? 0 : null,
   keywordValue: '', keywordCaseType: 0, keywordType: null, responseTimeThreshold: 0, responseTimeThresholdMode: 'off', autoThresholds: {}, config: {}, regionalData: {REGION: ['eu'], MANUAL_SELECTED: false},
   heartbeatUrl: type === 'HEARTBEAT' ? `https://heartbeat.uptimerobot.com/m${id}-invented${id.toString(36)}` : null, maintenanceWindows: [], psps: [], id, friendlyName, status: 'UP', url,
   currentStateDuration: 40 * DAY + monitors.length * 977, lastIncidentId: null, userId, tags: tags.map(tag), assignedAlertContacts: contacts.map(([alertContactId, threshold, recurrence]) => ({alertContactId, threshold, recurrence})),
   lastDayUptimes: null, createDateTime: iso(DAY * (900 - monitors.length * 5)), apiKey: null, groupId: 0, ...fields};
  // Rows from before 2025 were never saved again and lack what was added since.
  if (old) for (const key of ['config', 'regionalData', 'groupId', 'responseTimeThresholdMode', 'autoThresholds', 'keywordCaseType', 'timeout']) delete monitor[key];
  monitors.push(monitor);
  return monitor;
 };

 // 70 customer sites: every customer has a home page; larger ones a shop, a booking page or a staging copy as well.
 const intervals = [60, 300, 300, 60, 900, 300, 30], kinds = ['Startseite', 'Shop', 'Termine', 'Staging'];
 for (let i = 0; i < 70; i++) {
  const c = i % customers.length, kind = kinds[Math.floor(i / customers.length)], customer = customers[c], host = `${kind === 'Startseite' ? 'www' : kind.toLowerCase()}.${slug(c)}.example.com`;
  const keyword = i % 4 === 3, common = {tags: [customer, ...(kind === 'Shop' ? ['shop'] : [])], sslExpirationReminder: i % 5 !== 4, sslBrand: "Let's Encrypt", sslExpiryDateTime: iso(-DAY * (20 + i)),
   domainExpirationReminder: i % 9 === 0, contacts: [[501, 0, 0], ...(kind === 'Shop' ? [[502, 5, 30], [503, 0, 0]] : []), ...(c < 4 ? [[504, 10, 60]] : [])]};
  if (i % 5 === 1) common.config = {sslExpirationPeriodDays: [21, 7, 3]};
  // Only a customer's extra pages carry the customer's name; the agency called every home page "Startseite – …".
  add(keyword ? 'KEYWORD' : 'HTTP', `${customer} – ${kind}`, `https://${host}/${kind === 'Termine' ? 'termine?sprache=de' : ''}`, intervals[i % intervals.length], {...common,
   ...(keyword ? {httpMethodType: 'GET', keywordType: i % 8 === 7 ? 'ALERT_EXISTS' : 'ALERT_NOT_EXISTS', keywordValue: i % 8 === 7 ? 'Wartungsarbeiten' : c === 10 ? 'お問い合わせ' : 'Impressum', keywordCaseType: i % 3 === 0 ? 0 : 1} : {})});
 }
 const site = (customer, kind) => monitors.find(m => m.friendlyName === `${customer} – ${kind}`);
 // Request settings: basic sign-in, own headers and two POST checks.
 for (const [m, user, pass] of [[monitors[69], 'staging', SECRETS[0]], [monitors[23], 'intranet', SECRETS[1]], [monitors[30], 'kunde', SECRETS[2]], [monitors[50], 'alt', SECRETS[3]]]) Object.assign(m, {authType: 'HTTP_BASIC', httpUsername: user, httpPassword: pass});
 for (const [i, headers] of [[24, {Authorization: SECRETS[4]}], [25, {'X-Shop-Key': SECRETS[5], Accept: 'text/html'}], [26, {'X-Edge-Auth': SECRETS[6]}], [51, {'X-Api-Key': SECRETS[7], 'User-Agent': 'agentur-check'}], [52, {'X-Origin-Verify': SECRETS[8]}]]) monitors[i].customHttpHeaders = headers;
 Object.assign(monitors[28], {httpMethodType: 'POST', postValueType: 'RAW_JSON', postValueData: {token: SECRETS[9], ping: true}});
 Object.assign(monitors[36], {httpMethodType: 'POST', postValueType: 'KEY_VALUE', postValueData: {query: '{health}', token: SECRETS[10]}, successHttpResponseCodes: ['200', '202']});
 // Slow back ends the agency gave more time, and slow-response thresholds.
 monitors[45].timeout = 60; monitors[44].timeout = 45;
 for (const [i, ms] of [[32, 4000], [37, 2500]]) Object.assign(monitors[i], {responseTimeThresholdMode: 'manual', regionalData: {REGION: ['eu'], MANUAL_SELECTED: false, THRESHOLD: {eu: ms}}});
 monitors[9].followRedirections = false; monitors[14].checkSSLErrors = false; monitors[3].regionalData = {REGION: ['na', 'eu', 'as'], MANUAL_SELECTED: true};
 // Ports, hosts, name servers and scheduled jobs.
 for (const [name, host, port, seconds, owner] of [['Mailserver Submission', 'mail.agentur.example.net', 587, 300, 'Agentur'], ['Mailserver IMAPS', 'mail.agentur.example.net', 993, 300, 'Agentur'], ['SFTP Druckerei', 'sftp.kunde-04.example.com', 22, 900, customers[3]], ['Warenwirtschaft', 'erp.kunde-12.example.com', 8443, 60, customers[11]], ['Kassenserver', 'kasse.kunde-02.example.com', 9100, 60, customers[1]]])
  add('PORT', name, host, seconds, {port, tags: [owner], contacts: [[501, 0, 0], [502, 0, 0]]});
 add('PING', 'Router Büro', 'router.agentur.example.net', 60, {tags: ['Agentur']}); add('PING', 'VPN Gateway Hotel', 'vpn.kunde-08.example.com', 300, {tags: [customers[7]]});
 add('DNS', 'MX Agentur', 'agentur.example.net', 3600, {tags: ['Agentur'], config: {dnsRecords: {MX: ['10 mail.agentur.example.net']}}});
 add('DNS', 'DNS Weingut', 'kunde-13.example.com', 3600, {tags: [customers[12]], config: {dnsRecords: {A: ['192.0.2.13'], TXT: ['v=spf1 -all']}}});
 for (const [name, period, gracePeriod] of [['Cron: Bestellabgleich', 300, 60], ['Cron: Datensicherung nachts', DAY, 2 * HOUR], ['Cron: Rechnungslauf wöchentlich', 7 * DAY, 6 * HOUR], ['Cron: Monatsbericht', 31 * DAY, DAY], ['Cron: Newsletter', HOUR, 300]]) add('HEARTBEAT', name, null, period, {gracePeriod, tags: ['Agentur', 'cron'], contacts: [[501, 0, 0], [505, 0, 0]]});
 add('API', 'Buchungs-API', 'https://api.kunde-08.example.com/v1/health', 300, {tags: [customers[7]], httpMethodType: 'GET', config: {apiAssertions: {logic: 'AND', checks: [{property: '$.status', comparison: 'equals', target: 'ok'}]}}});
 // The mess: a second row for a site someone added again, one name used for two different sites, rows nobody saved since
 // 2024, a key in an address, and checks switched off on purpose.
 add('HTTP', 'Café Été – Startseite', 'https://www.kunde-02.example.com/', 300, {tags: [customers[1]]});
 add('HTTP', 'Landingpage', 'https://aktion.kunde-05.example.com/', 300, {tags: [customers[4]]}); add('HTTP', 'Landingpage', 'https://aktion.kunde-13.example.com/', 300, {tags: [customers[12]]});
 add('HTTP', 'Alter Webshop', 'http://alt.kunde-06.example.com/shop/', 300, {old: true, tags: [customers[5]], status: 'PAUSED'});
 add('HTTP', 'Test bitte löschen', 'https://test.agentur.example.net/', 86400, {old: true, contacts: [], status: 'PAUSED'});
 add('HTTP', 'Lagerstand Feed', `https://feed.kunde-12.example.com/stock?api_key=${SECRETS[11]}`, 900, {tags: [customers[11]]});
 for (const m of [site('Gärtnerei Grün', 'Startseite'), site('Weingut Trautmann', 'Shop'), site('Yoga Loft', 'Shop'), monitors.find(m => m.friendlyName === 'Kassenserver'), monitors.find(m => m.friendlyName === 'Cron: Newsletter')]) m.status = 'PAUSED';

 for (const m of monitors) m.maintenanceWindows = windows.filter(w => w.autoAddMonitors).map(w => ({...w, monitorIds: []}));
 const all = monitors.map(m => m.id);
 for (const w of windows) if (w.autoAddMonitors) w.monitorIds = all;
 const page = (id, friendlyName, urlKey, rows, extra = {}) => ({id, friendlyName, customDomain: null, isPasswordSet: false, monitorIds: rows.map(m => m.id), tagIds: [], monitorsCount: rows.length, status: 'ENABLED', urlKey, homepageLink: null, gaCode: null, shareAnalyticsConsent: false,
  useSmallCookieConsentModal: false, icon: null, noIndex: false, logo: null, hideUrlLinks: false, subscription: true, showCookieBar: false, pinnedAnnouncementId: null, customSettings: null, ...extra});
 const psps = [page(61, 'Agentur Status', 'inv3nted1', monitors.filter(m => m.tags.some(t => t.name === 'Agentur'))), page(62, 'Hotel Señorial Status', 'inv3nted2', monitors.filter(m => m.tags.some(t => t.name === customers[7])), {customDomain: 'status.kunde-08.example.com'}),
  page(63, 'Müller & Söhne', 'inv3nted3', monitors.filter(m => m.tags.some(t => t.name === customers[3])), {isPasswordSet: true, noIndex: true})];
 for (const p of psps) for (const m of monitors) if (p.monitorIds.includes(m.id)) m.psps.push({id: p.id, friendlyName: p.friendlyName, customDomain: p.customDomain, isPasswordSet: p.isPasswordSet, monitorIds: p.monitorIds, tagIds: [], monitorsCount: p.monitorsCount, status: p.status, urlKey: p.urlKey});

 // Two years of incidents, newest first, with a repeating fault, one excluded from reports, and two sites down right now.
 const incidents = [], reasons = [['Connection Timeout', 1], ['Internal Server Error', 500], ['Bad Gateway', 502], ['Service Unavailable', 503], ['DNS Resolving problems', 2], ['Keyword not found', 3]];
 const incident = (m, started, duration, n, extra = {}) => incidents.push({id: String(910000000 + incidents.length * 13), status: duration === null ? 'Ongoing' : 'Resolved', type: 'Downtime', cause: reasons[n % 6][1], reason: reasons[n % 6][0], monitor: {id: m.id, friendlyName: m.friendlyName},
  commentsCount: 0, startedAt: iso(started), resolvedAt: duration === null ? null : iso(started - duration), duration, includeInReports: true, ...extra});
 const watched = monitors.filter(m => m.status !== 'PAUSED' && !['API'].includes(m.type));
 for (let n = 0; n < 640; n++) incident(watched[(n * 29) % watched.length], DAY * 3 + Math.floor(n * 1.13 * DAY) + (n * 5077) % DAY, 120 + (n * 911) % 7200, n, n % 97 === 5 ? {includeInReports: false} : {});
 const down = [site('Radsport Lindner', 'Shop'), site('Physio Nord', 'Startseite')];
 for (const [i, m] of down.entries()) {incident(m, [5400, 32400][i], null, 1 + i); const open = incidents.at(-1); Object.assign(m, {status: 'DOWN', currentStateDuration: [5400, 32400][i], lastIncidentId: open.id, lastIncident: {id: open.id, status: open.status, cause: open.cause, reason: open.reason, startedAt: open.startedAt, duration: null}})}
 incidents.sort((a, b) => b.startedAt.localeCompare(a.startedAt));

 const paged = (rows, path, size) => {const pages = []; for (let i = 0; i < rows.length; i += size) pages.push({nextLink: i + size < rows.length ? `https://api.uptimerobot.com/v3/${path}?limit=${size}&cursor=${rows[i + size - 1].id}` : null, data: rows.slice(i, i + size)}); return pages};
 return {
  monitors: paged(monitors, 'monitors', 50), incidents: paged(incidents, 'incidents', 200), 'maintenance-windows': paged(windows, 'maintenance-windows', 50), psps: paged(psps, 'psps', 50),
  'user-all-alert-contacts': [[
   person(7100001, 'Ilse Brandtner', [contact(501, 'Ilse E-Mail', 'Email', 'ilse@agentur.example.net')]), person(7100002, 'Tomás Quintela', [contact(502, 'Tomás SMS', 'ProSms', '+49 151 00000002', 5, 30)]),
   person(7100003, 'Noor van Wijk', [contact(503, 'Bereitschaft Slack', 'Slack', 'https://hooks.slack.com/services/T0INVENTED/B0INVENTED/invented'), contact(506, 'Noor alt (Handy)', 'MobileApp', 'invented-device')]),
   person(7100004, 'Åsa Lindqvist', [contact(504, 'Åsa E-Mail', 'Email', 'asa@agentur.example.net', 10, 60)]), person(7100005, 'Kofi Mensah-Ruiz', [contact(505, 'Kofi Telegram', 'Telegram', '@invented_kofi')], true)]],
 };
}
export const FILES = ['monitors', 'incidents', 'maintenance-windows', 'psps', 'user-all-alert-contacts'];
export const flat = pages => pages.flatMap(page => page.data ?? page);
/** One saved file per endpoint: its pages one after another, as `curl >> file` leaves them. */
export const saved = pages => pages.map(page => JSON.stringify(page)).join('\n') + '\n';
