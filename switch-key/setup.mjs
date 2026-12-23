// Loads setup.json into an installation through its owner console API: contacts, checks, maintenance and alert routes.
// run.mjs uses `applySetup` on its own empty installation. Against a local one that is already running and signed in:
//   node switch-key/setup.mjs --origin http://127.0.0.1:PORT --cookie-file FILE      (FILE holds the owner's Cookie header value)
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

export const setup = JSON.parse(await readFile(new URL('./setup.json', import.meta.url), 'utf8'));
// Assembled here so that no file holds something shaped like a real Slack credential.
const slackUrl = ['https://hooks.slack.com/services', 'T' + '0'.repeat(8), 'B' + '0'.repeat(8), 'x'.repeat(24)].join('/');

/** `at(minute)` moves the played clock to the minute a check is created in; without it checks start now. */
export async function applySetup(owner, at = () => {}) {
  await owner('/api/notifications/preferences', {timeZone: setup.timeZone}, 'PATCH');
  const contacts = {}, checks = {};
  for (const {key, ...contact} of setup.contacts) contacts[key] = (await owner('/api/notifications/destinations', contact.kind === 'slack' ? {...contact, url: slackUrl} : contact)).id;
  for (const {key, createdMinute, definition} of [...setup.checks].sort((a, b) => a.createdMinute - b.createdMinute)) {
    await at(createdMinute);
    const slow = definition.slow && {...definition.slow, destinationIds: definition.slow.destinationIds.map(name => contacts[name])};
    checks[key] = (await owner('/api/monitors', {...setup.defaults, ...definition, ...(slow ? {slow} : {})})).id;
  }
  for (const route of setup.routes) {
    const path = route.scope === 'installation' ? '/api/alert-route' : `/api/monitors/${checks[route.check]}/alert-route`;
    const body = {scope: route.scope, mode: 'selected', destinationIds: Object.keys(route.to).map(key => contacts[key]), contactSettings: Object.fromEntries(Object.entries(route.to).map(([key, value]) => [contacts[key], value])), expectedRevision: 0};
    const {digest} = await owner(path + '/preview', body);
    await owner(path + '/apply', {...body, digest});
  }
  return {contacts, checks};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = name => process.argv[process.argv.indexOf(name) + 1], origin = option('--origin'), cookie = (await readFile(option('--cookie-file'), 'utf8')).trim();
  await applySetup(async (path, body, method = 'POST') => {
    const response = await fetch(origin + path, {method, headers: {origin, cookie, 'content-type': 'application/json'}, body: JSON.stringify(body)});
    if (!response.ok) throw Error(`${path} ${response.status} ${await response.text()}`);
    return response.json();
  });
  console.log(`${setup.checks.length} checks and ${setup.contacts.length} contacts loaded`);
}
