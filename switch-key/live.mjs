// Drives the emitted Worker (dist/server) exactly as it is deployed: its scheduled handler, its four check queues, its D1 schema,
// its owner console API and its own mail, Slack and check code. What is played, and only at the edge of the Worker:
//   the clock, public DNS, the watched sites, the external check site, the mail provider, Slack, and the queue transport.
// Nothing here decides anything about an outage or an alert.
import assert from 'node:assert/strict';
import {randomUUID, webcrypto} from 'node:crypto';
import {access, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, parse, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';
import {seconds, signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {sessionCookie, testAuthBindings} from '../tests/auth-test-support.mjs';
import {completeSecondFactor} from '../tests/mfa-auth-support.mjs';
import {splitSql} from '../tests/migration-support.mjs';

export const minute = 60_000;
const root = fileURLToPath(new URL('../', import.meta.url)), origin = 'https://uptime.example.net';
// D1 reads its own clock in some statements; they get the same instant as the Worker.
const onClock = (sql, ms) => { const instant = "'" + new Date(ms).toISOString().slice(0, -1) + "'"; return sql.replaceAll("'now'", instant).replaceAll('unixepoch()', 'unixepoch(' + instant + ')').replaceAll("unixepoch('subsec')", 'unixepoch(' + instant + ",'subsec')") };

const edge = app => `import app,{ScheduledWork as Work} from ${JSON.stringify(app)};
import {AsyncLocalStorage} from 'node:async_hooks';
const check=new AsyncLocalStorage(),wallFetch=globalThis.fetch,wallTimeout=AbortSignal.timeout.bind(AbortSignal);
let now=Date.now();
console.log=()=>{};console.info=entry=>{if(entry?.errorClass)console.error(JSON.stringify(entry).slice(0,1500))};
Date.now=()=>now+(check.getStore()?.elapsed??0);
// A check's time limit runs on the played clock, so a 14-second page passes a 10-second limit without anybody waiting for it.
AbortSignal.timeout=ms=>{const store=check.getStore();if(!store)return wallTimeout(ms);const c=new AbortController();store.limit={c,at:store.elapsed+ms};return c.signal};
globalThis.fetch=async(input,init)=>{const response=await wallFetch(input,init),store=check.getStore();if(!store)return response;
 const took=Number(response.headers.get('x-played-took')??0),limit=store.limit;
 if(limit&&store.elapsed+took>limit.at){store.elapsed=limit.at;const error=new DOMException('The operation timed out','TimeoutError');limit.c.abort(error);throw error}
 store.elapsed+=took;if(response.headers.get('x-played-refused'))throw new TypeError('Network connection lost.');
 const headers=new Headers(response.headers);headers.delete('x-played-took');return new Response(response.body,{status:response.status,headers})};
const onClock=${onClock};
const queued=[],queue={async sendBatch(messages){queued.push(...messages.map(m=>structuredClone(m.body)))}};
const clocked=env=>({...env,MONITOR_CHECKS_0:queue,MONITOR_CHECKS_1:queue,MONITOR_CHECKS_2:queue,MONITOR_CHECKS_3:queue,
 DB:new Proxy(env.DB,{get(db,key){if(key==='prepare')return sql=>db.prepare(onClock(sql,Date.now()));const value=db[key];return typeof value==='function'?value.bind(db):value}})});
export class ScheduledWork extends Work{constructor(ctx,env){super(ctx,clocked(env))}
 queued(wake){return check.run({elapsed:0},()=>super.queued(wake))}
 complete(claim,slot,attempts){return check.run({elapsed:Math.max(0,...attempts.map(a=>a.completedAt-now))},()=>super.complete(claim,slot,attempts))}}
export default {
 async fetch(request,env,ctx){const set=request.headers.get('x-played-clock');if(set)now=Number(set);
  const url=new URL(request.url),next=new Request(new URL(url.pathname+url.search,env.UPTIME_ORIGIN),request);next.headers.set('host',new URL(env.UPTIME_ORIGIN).host);
  // The console starts due work after it answers. Wait for it, so the clock never moves under it.
  const later=[],response=await app.fetch(next,clocked(env),new Proxy(ctx,{get:(target,key)=>key==='waitUntil'?work=>{later.push(work)}:Reflect.get(target,key)}));
  for(let i=0;i<later.length;i++)await Promise.resolve(later[i]).catch(()=>{});return response},
 async scheduled(controller,env,ctx){now=controller.scheduledTime;const played=clocked(env);
  await app.scheduled(controller,played,ctx);
  // The queue hands the due checks over once the scheduled run has sent them.
  while(queued.length)await app.queue({messages:queued.splice(0).map(body=>({body,ack(){},retry(){throw Error('a check was not accepted')}}))},played,ctx)}};
`;

/** Starts an empty installation at `start` (ms). `world(url, now)` answers for the company's sites: {status, body, took, refused}. */
export async function openInstallation({start, world, owner: person, business: businessName}) {
  const directory = await mkdtemp(join(await access('/dev/shm').then(() => '/dev/shm', tmpdir), 'uptime-switch-key-')), emitted = join(root, 'dist/server');
  const config = JSON.parse(await readFile(join(emitted, 'wrangler.json'), 'utf8').catch(() => { throw Error('No build here: run `pnpm run build:app` first.') }));
  let clock = start; const sent = [], visits = [];
  const pair = await webcrypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']), publicKey = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  const kid = 'switch-key', issuer = 'https://business.example.net', installationId = randomUUID();
  const wrapper = join(directory, 'edge.mjs'), entry = join(emitted, config.main), assets = join(emitted, 'assets');
  await writeFile(wrapper, edge(relative(directory, entry)));
  const {UPTIME_LOCAL_REVIEW: _, ...auth} = testAuthBindings;
  const bindings = {...config.vars, ...auth, UPTIME_ORIGIN: origin, OWNER_EMAIL: person.email, BUSINESS_NAME: businessName, MAIL_PROVIDER: 'sendgrid', SENDGRID_API_KEY: 'played-not-a-key', MAIL_FROM: 'Uptime <uptime@example.com>',
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: origin, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({[kid]: publicKey})};
  const worker = new Miniflare(convertV4MiniflareOptions({host: '127.0.0.1', port: 0, cf: false, scriptPath: wrapper, modulesRoot: parse(emitted).root, bindings,
    modules: [wrapper, entry, ...(await readdir(assets)).filter(name => name.endsWith('.js')).map(name => join(assets, name))].map(path => ({type: 'ESModule', path})),
    compatibilityDate: config.compatibility_date, compatibilityFlags: config.compatibility_flags,
    assets: {directory: resolve(emitted, config.assets.directory), binding: 'ASSETS', routerConfig: {has_user_worker: true}, run_worker_first: true},
    d1Databases: {DB: 'switch-key'}, resourcePersistencePath: join(directory, 'state'), unsafeLocalExplorer: false, unsafeObservability: false,
    async outboundService(request) {
      const url = new URL(request.url);
      if (url.hostname === 'cloudflare-dns.com') return Response.json({Status: 0, Answer: url.searchParams.get('type') === 'A' ? [{type: 1, data: '93.184.215.14'}] : []});
      if (url.hostname === 'api.sendgrid.com') { const mail = await request.json(); for (const to of mail.personalizations.flatMap(p => p.to)) sent.push({at: clock, channel: 'email', to: to.email, title: mail.subject, text: mail.content.find(c => c.type === 'text/plain')?.value}); return new Response(null, {status: 202}) }
      if (url.hostname === 'hooks.slack.com') { const text = await request.text(); sent.push({at: clock, channel: 'slack', to: 'slack', title: text, text}); return new Response('ok') }
      if (url.hostname === 'example.com') return new Response('an independent site answers');
      assert.ok(url.hostname.endsWith('.example.com'), 'only the invented company is visited: ' + url.hostname);
      visits.push({at: clock, host: url.hostname});
      const {status = 200, body = 'ready', took = 180, refused = false} = world(url, clock);
      return new Response(body, {status, headers: {'x-played-took': String(took), ...(refused ? {'x-played-refused': '1'} : {})}});
    }}));
  const close = async () => { await worker.dispose(); await rm(directory, {recursive: true, force: true}) };
  try {
    const db = await worker.getD1Database('DB');
    for (const name of (await readdir(join(root, 'migrations'))).filter(name => name.endsWith('.sql')).sort()) await db.batch(splitSql(await readFile(join(root, 'migrations', name), 'utf8')).map(sql => db.prepare(onClock(sql, start))));
    const fetcher = (url, init = {}) => worker.dispatchFetch(url, {redirect: 'manual', ...init, headers: {origin, 'cf-connecting-ip': '192.0.2.10', ...Object.fromEntries(new Headers(init.headers)), 'x-played-clock': String(clock)}});
    const token = await signJws(pair.privateKey, kid, 'rer-owner-claim+jwt', {v: 1, iss: issuer, aud: origin, jti: randomUUID(), iat: seconds(clock), exp: seconds(clock) + 300, installationId, email: person.email});
    const cookie = sessionCookie(await fetcher(origin + '/auth/owner-claim', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({token, displayName: person.name, returnTo: '/app'})}));
    await completeSecondFactor(origin, cookie, fetcher, clock);
    /** One request of the signed-in owner. */
    const owner = async (path, body, method = body === undefined ? 'GET' : 'POST') => {
      const response = await fetcher(origin + path, {method, headers: {cookie, 'content-type': 'application/json'}, ...(body === undefined ? {} : {body: JSON.stringify(body)})}), text = await response.text();
      if (!response.ok) throw Error(`${method} ${path} ${response.status} ${text}`);
      return JSON.parse(text);
    };
    const service = await worker.getWorker();
    /** One minute of the deployed schedule. */
    const tick = async at => { clock = at; const run = await service.scheduled({scheduledTime: new Date(at), cron: '* * * * *'}); assert.equal(run.outcome, 'ok', 'scheduled run at ' + new Date(at).toISOString()) };
    return {owner, tick, sent, visits, db, close, now: () => clock, setClock: at => { clock = at }};
  } catch (error) { await close(); throw error }
}
