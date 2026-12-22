// The built Worker on a local store, hosted as a company runs it, with fakes only at the network edge: public DNS, the
// customers' sites and an alert receiver. `agent` reaches it only through the agent door; `owner` is the signed-in
// owner's own session, used where a step is truly theirs. Both count what they send.
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hostedRuntime} from '../hosted-auth-runtime.mjs';
import {testAuthBindings, definitionDoor} from '../auth-test-support.mjs';
import {splitSql} from '../migration-support.mjs';
import {completeSecondFactor} from '../mfa-auth-support.mjs';
import {seedTool} from '../business-monitor-mcp.mjs';
import {accessToken, autonomousPolicy, policyEnvelope, seconds, signJws} from '../../src/base/modules/agent-door/conformance/crypto.mjs';

export const ORIGIN = 'https://uptime.agentur.example.org';
export const RECEIVER = 'https://bereitschaft.example.org';
const SCOPE = 'uptime:read uptime:operate definitions:preview uptime:import events:read';

export async function world({scope = SCOPE} = {}) {
 const directory = await mkdtemp(join(tmpdir(), 'uptime-movein-')), edge = {down: new Set(), alerts: [], asked: new Map(), page: 'Impressum お問い合わせ'};
 const outbound = async request => {
  const url = new URL(request.url);
  if (url.origin === 'https://cloudflare-dns.com' || url.origin === 'https://dns.google') {
   const type = url.searchParams.get('type'), answer = {A: [1, '93.184.215.14'], AAAA: [28, '2606:2800:21f:cb07:6820:80da:af6b:8b2c'], MX: [15, '10 mail.agentur.example.net.']}[type];
   return Response.json({Status: 0, Answer: answer ? [{name: url.searchParams.get('name'), type: answer[0], TTL: 60, data: answer[1]}] : []});
  }
  if (url.origin === RECEIVER) {edge.alerts.push(JSON.parse(await request.text())); return new Response('ok')}
  if (url.hostname === 'independent.example.org') return new Response('ok');
  assert.match(url.hostname, /\.example\.(com|net)$/, 'only the invented company’s own addresses are asked');
  edge.asked.set(url.href, (edge.asked.get(url.href) ?? 0) + 1);
  return edge.down.has(url.hostname) ? new Response('down', {status: 503}) : new Response(edge.page, {headers: {'content-type': 'text/html; charset=utf-8'}});
 };
 const pair = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
 const signer = {privateKey: pair.privateKey, kid: 'agentur-business', issuer: 'https://business.example.test', installationId: randomUUID()};
 const keys = {[signer.kid]: await crypto.subtle.exportKey('jwk', pair.publicKey)}, business = randomUUID(), sub = randomUUID(), host = new URL(ORIGIN).host;
 const runtime = await hostedRuntime(directory, {...testAuthBindings, UPTIME_LOCAL_REVIEW: 'false', UPTIME_ORIGIN: ORIGIN, MAIL_PROVIDER: 'none', RER_OWNER_CLAIM_ISSUER: signer.issuer,
  RER_OWNER_CLAIM_INSTALLATION_ID: signer.installationId, RER_OWNER_CLAIM_APP_ORIGIN: ORIGIN, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
  RER_BUSINESS_TRUST: JSON.stringify({v: 1, issuer: signer.issuer, audience: ORIGIN, subject: signer.installationId, keys})}, outbound, {regionProbe: true});
 const close = async () => {await runtime.dispose(); await rm(directory, {recursive: true, force: true})};
 try {
  const db = await runtime.getD1Database('DB');
  for (const file of (await readdir('migrations')).filter(name => name.endsWith('.sql')).sort()) for (const sql of splitSql(await readFile(join('migrations', file), 'utf8'))) await db.prepare(sql).run();
  let cookie;
  const envelope = body => runtime.dispatchFetch('http://127.0.0.1:15504/', {method: 'POST', redirect: 'manual', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
  const send = (url, init = {}) => envelope({url, method: init.method ?? 'GET', headers: {host, 'cf-connecting-ip': '192.0.2.1', ...init.headers}, ...(init.body === undefined ? {} : {body: init.body})});
  const owner = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
   const response = await send(ORIGIN + path, {method, headers: {origin: ORIGIN, 'content-type': 'application/json', ...(cookie ? {cookie} : {})}, ...(body === undefined ? {} : {body: JSON.stringify(body)})});
   return response;
  };
  const json = async response => {assert.ok(response.ok, `${response.status} ${await response.clone().text()}`); return response.json()};
  const claimed = await owner('/auth/bootstrap', {token: testAuthBindings.SETUP_TOKEN, displayName: 'Ilse Brandtner'});
  assert.equal(claimed.status, 303); cookie = claimed.headers.get('set-cookie').split(';')[0];
  await completeSecondFactor(ORIGIN, cookie, (url, init) => owner(new URL(url).pathname, init.body === undefined ? undefined : JSON.parse(init.body)));
  await json(await owner('/api/overview'));
  // The company's Business: its signed settings and standing policy, then the access it gives its agent.
  const manager = {origin: ORIGIN, business, consent: randomUUID(), agentId: 'agent-' + randomUUID(), revision: 0, seq: 0, surface: {specialist: 'monitoring-operator', tools: [{scope}]}, signer, person: {email: testAuthBindings.OWNER_EMAIL, sub}};
  const iat = seconds();
  await json(await owner('/api/rer/business-settings', {settings: await signJws(signer.privateKey, signer.kid, 'rer-business-settings+jwt', {v: 1, iss: signer.issuer, aud: ORIGIN, sub: signer.installationId, business, email: testAuthBindings.OWNER_EMAIL, owner_id: sub, jti: randomUUID(), iat, exp: iat + 300, rev: 1, values: {}, logo: null, team: null})}));
  await json(await owner('/api/rer/agent-policy', {policy: (await policyEnvelope(manager, autonomousPolicy())).policy}));
  const log = [];
  /** One call through the agent door: its result, or the refusal the agent reads. */
  const agent = async (tool, args = {}, write = false) => {
   let {result, message, status} = await seedTool(send, {resource: ORIGIN + '/mcp', access_token: await accessToken(manager, {scope})}, tool, write ? {idempotency_key: randomUUID(), ...args} : args);
   for (let tries = 0; status === 429 && tries < 30; tries++) {await new Promise(done => setTimeout(done, 2000)); ({result, message, status} = await seedTool(send, {resource: ORIGIN + '/mcp', access_token: await accessToken(manager, {scope})}, tool, write ? {idempotency_key: randomUUID(), ...args} : args))}
   const value = result?.structuredContent ?? (result?.content ? JSON.parse(result.content[0].text) : {error: message?.error});
   const refused = Boolean(result?.isError || message?.error || value?.error);
   log.push({tool, refused}); return {refused, value, status};
  };
  const rpc = async (method, params = {}) => (await (await send(ORIGIN + '/mcp', {method: 'POST', headers: {authorization: 'Bearer ' + await accessToken(manager, {scope}), accept: 'application/json, text/event-stream', 'content-type': 'application/json', 'MCP-Protocol-Version': '2025-11-25'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})})).json()).result;
  /** The named checks fall due once, and Cron minutes pass until the Worker has run them all. */
  const round = async ids => {
   const chosen = JSON.stringify(ids), due = Date.now() - 1;
   await db.prepare('UPDATE monitors SET next_due=CASE WHEN id IN (SELECT value FROM json_each(?1)) THEN ?2 ELSE ?2+86400000 END').bind(chosen, due).run();
   for (let minutes = 0; minutes < 60; minutes++) {
    const response = await envelope({scheduled: true}); assert.equal(response.status, 204, await response.text());
    if (!(await db.prepare("SELECT COUNT(*) n FROM monitors WHERE next_due<=?2 AND json_extract(definition,'$.enabled')=1 AND id IN (SELECT value FROM json_each(?1))").bind(chosen, due).first()).n) return minutes + 1;
   }
   assert.fail('the Worker did not reach every due check within an hour');
  };
  return {db, edge, owner, json, send, agent, rpc, log, round, envelope, imports: definitionDoor({origin: ORIGIN, cookie, fetcher: send}), close};
 } catch (error) {await close(); throw error}
}
