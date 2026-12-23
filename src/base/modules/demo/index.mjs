// Import first in the Worker entry. Production build/deploy rejects RER_DEMO, and so does the Worker itself: a demo lifts
// the owner's fences, so it never starts in a real installation or on a store that already had its owner.
import { env } from 'cloudflare:workers';
import { decideDemo, demoEffectsEnabled, demoEffectsMocked, installDemoEffects, guardConnect as checkConnect } from './effects.mjs';
import { isLoopbackHost } from '../operator-auth/loopback.mjs';
import { decorateLabel } from './label.mjs';
import { withOwnerClaimStatus } from './owner-claim-status.mjs';

// `rer dev --demo` serves a throwaway store on this computer only, and may sign its owner in before this wrapper runs.
const local = [env?.RER_DEV_ORIGIN, env?.AUTH_LOCAL === 'true' ? env.AUTH_ORIGIN : undefined].some(origin => {
  try { return isLoopbackHost(new URL(origin).hostname); } catch { return false; }
});
// What only a deployed or a Business-linked installation carries. Neither `rer dev --demo` nor a hosted demo has them.
const installed = env?.RER_DEPLOY_FINGERPRINT || env?.RER_DEPLOY_SOURCE || env?.RER_VERSION?.id
  || !local && (env?.RER_INSTALLATION_ID || env?.RER_BUSINESS_TRUST);
const asked = env?.RER_DEMO === '1';
if (asked && !installed) installDemoEffects();
if (asked && installed) refuse('this is a deployed or Business-linked installation');

/** The tool then runs as the real one it is: without the setting for every reader, real sign-in and real effects. */
function refuse(reason) {
  decideDemo(false);
  Reflect.deleteProperty(env, 'RER_DEMO');
  console.error(`RER_DEMO is ignored: ${reason}. Remove it from this Worker's settings.`);
}
function real(bindings) {
  const { RER_DEMO: _demo, ...rest } = bindings;
  return rest;
}

let database = 'DB';
const db = () => env[database];

/** Direct mail transports are denied; use demoEffect around non-HTTP sends. */
export function guardConnect(address) { if (demoEffectsMocked()) checkConnect(address); }

/** Non-HTTP effects (bindings, SDKs): supply the provider's success shape. */
export async function demoEffect(send, success) {
  return demoEffectsMocked() ? (typeof success === 'function' ? success() : success) : send();
}

/** A public read/check which uses POST, for example a monitor or DNS query. */
export { fetchDemoRead } from './effects.mjs';

// Base operator-auth's owner; a seed with its own accounts passes `owner`.
async function operatorOwner(bindings) {
  if (!await bindings[database].prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_operators'").first()) return null;
  const row = await bindings[database].prepare("SELECT email FROM oa_operators WHERE role = 'owner' AND status = 'active' ORDER BY created_at LIMIT 1").first();
  return row?.email ?? null;
}

const marked = name => db().prepare('SELECT 1 FROM rer_demo WHERE name = ?').bind(name).first();
const mark = name => db().prepare('INSERT OR IGNORE INTO rer_demo(name, value) VALUES (?, ?)').bind(name, new Date().toISOString()).run();

// A demo writes its mark before anyone owns the store. A store with an owner and no such mark is a real one.
async function decide(bindings, owner) {
  const table = await db().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rer_demo'").first();
  if (!table || !await marked('started')) {
    if (!local && await owner(bindings)) return refuse('this store already has an owner');
    await db().prepare('CREATE TABLE IF NOT EXISTS rer_demo (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)').run();
    await mark('started');
  }
  decideDemo(true);
}

let seeded = false, preparing;
async function prepare(bindings, seed, owner) {
  if (!demoEffectsEnabled()) await decide(bindings, owner);
  if (!demoEffectsEnabled() || seeded) return;
  if (!seed || await marked('seeded')) { seeded = true; return; }
  const ownerEmail = await owner(bindings);
  if (!ownerEmail) return;
  await seed(bindings, { ownerEmail, now: new Date() });
  await mark('seeded');
  seeded = true;
}

/** Adds demo data and product labels; all effects are real without RER_DEMO. Every seed's Worker passes through here,
 * so Base's owner-claim-status door (./owner-claim-status.mjs) is mounted here, demo or not. */
export function withDemo(worker, { seed, binding = 'DB', owner = operatorOwner, importDoor } = {}) {
  const door = { binding, importDoor };
  if (!asked) return withOwnerClaimStatus(worker, door);
  database = binding;
  // The bindings each handler gets: as they are in a demo, without RER_DEMO in a refused one.
  const admitted = async bindings => {
    if (demoEffectsMocked()) await (preparing ??= prepare(bindings, seed, owner).finally(() => { preparing = undefined; }));
    return demoEffectsEnabled() ? bindings : real(bindings);
  };
  return withOwnerClaimStatus({
    ...worker,
    async fetch(request, bindings, execution) {
      const own = await admitted(bindings), response = await worker.fetch(request, own, execution);
      return demoEffectsEnabled() ? decorateLabel(response, 'Demo') : response;
    },
    ...(worker.scheduled ? { async scheduled(controller, bindings, execution) { return worker.scheduled(controller, await admitted(bindings), execution); } } : {}),
    ...(worker.queue ? { async queue(batch, bindings, execution) { return worker.queue(batch, await admitted(bindings), execution); } } : {}),
  }, door);
}
