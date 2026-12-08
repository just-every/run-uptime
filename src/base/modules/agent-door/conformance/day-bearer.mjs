import { accessToken, autonomousPolicy, renewalEnvelope, seconds } from './crypto.mjs';
import { errorCode } from './protocol.mjs';
// The conformance suite runs as plain JavaScript, so these repeat the door's SHORT_BEARER_SECONDS and IAT_SKEW_SECONDS in bearer-revision.ts.
const SHORT_BEARER_SECONDS = 900;
const IAT_SKEW_SECONDS = 30;
// The suite cannot read the door's adoption time, so it assumes the two clocks differ by at most CLOCK_OFFSET seconds and keeps
// CLOCK_MARGIN seconds clear of every edge of the door's rule (issued more than the skew after the adoption).
const CLOCK_OFFSET = 2;
const CLOCK_MARGIN = 3;

/** The policy clock moves in whole seconds: wait until a new second has begun. */
export async function afterSecond(c, second) {
 for (let waited = 0; seconds(c.now) <= second; waited += 100) {
  if (waited > 60000) throw new Error('The conformance clock did not advance; a day-long bearer cannot be ordered against a policy revision.');
  await new Promise(resolve => setTimeout(resolve, 100));
 }
}

/** The longest bearer the door says it admits, or undefined when it says nothing beyond its short default. */
export async function advertisedLifetime(c) {
 const metadata = await (await c.request('/.well-known/oauth-protected-resource')).json().catch(() => ({}));
 return Number.isInteger(metadata.bearer_max_lifetime_seconds) && metadata.bearer_max_lifetime_seconds > SHORT_BEARER_SECONDS ? metadata.bearer_max_lifetime_seconds : undefined;
}

/**
 * A long bearer issued CLOCK_MARGIN seconds past the skew after an adoption the runner saw in `adoptedSecond`; it waits until the door's
 * clock can no longer call that issue time ahead of itself. The door admits it unless a newer policy revision has been adopted.
 */
export async function longBearer(c, lifetime, adoptedSecond, overrides = {}) {
 const iat = adoptedSecond + IAT_SKEW_SECONDS + CLOCK_MARGIN;
 await afterSecond(c, adoptedSecond + CLOCK_MARGIN + CLOCK_OFFSET - 1);
 return accessToken(c, { iat, exp: iat + lifetime, ...overrides });
}

/** A day-long Business bearer carries no policy claim, so the door itself ends it on the next adopted policy revision, including a Pause. */
export async function dayBearerPhase(c) {
 const step = c.surface.journey[0];
 const lifetime = await advertisedLifetime(c);
 c.add('BASE-AGENT-004.3.day.advertised', lifetime !== undefined, 'The door must advertise bearer_max_lifetime_seconds above its short default; the day-bearer points then run.');
 if (lifetime === undefined) return;
 const status = async token => (await c.mcp('tools/list', {}, { token })).status;
 await c.adopt(autonomousPolicy());
 const first = seconds(c.now), day = await longBearer(c, lifetime, first);
 c.add('BASE-AGENT-004.3.day.admitted', await status(day) === 200, 'A Business bearer valid for the advertised lifetime must be admitted while no newer policy revision has been adopted.');
 const closeCall = await longBearer(c, lifetime, first, { iat: first + IAT_SKEW_SECONDS - CLOCK_OFFSET - 1, exp: first + IAT_SKEW_SECONDS - CLOCK_OFFSET - 1 + lifetime });
 c.add('BASE-AGENT-004.3.day.skew', await status(closeCall) === 401, 'A bearer issued within the clock skew of the adoption cannot be told from one issued before it and must be refused (the suite stays two seconds clear of the rule\'s edge for clock offset).');
 const renewed = await renewalEnvelope(c, c.adoptedPolicy);
 const push = await c.request('/api/rer/agent-policy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy: renewed.policy }) });
 await push.body?.cancel();
 c.adoptedPolicy = structuredClone(renewed.payload);
 c.add('BASE-AGENT-004.3.day.same-sequence', push.status === 200 && await status(day) === 200, 'Re-signing the policy sequence already adopted must not end a day-long bearer.');
 await c.adopt(autonomousPolicy());
 const second = seconds(c.now);
 c.add('BASE-AGENT-004.3.day.revision', await status(day) === 401, 'A day-long bearer issued before the next policy revision was adopted must be refused on its next request.');
 const fresh = await longBearer(c, lifetime, second);
 c.add('BASE-AGENT-004.3.day.fresh', await status(fresh) === 200, 'A day-long bearer issued after the revision was adopted must be admitted.');
 // A door whose clock is behind the issuer's: the envelope's signed issue time, not the door's clock, dates the adoption.
 const ahead = seconds(c.now) + 10, issuerClock = ahead + IAT_SKEW_SECONDS - 5;
 await c.adopt(autonomousPolicy(), { iat: ahead, exp: ahead + 300 });
 await afterSecond(c, issuerClock - IAT_SKEW_SECONDS + CLOCK_OFFSET);
 const behind = await accessToken(c, { iat: issuerClock, exp: issuerClock + lifetime });
 c.add('BASE-AGENT-004.3.day.issuer-clock', await status(behind) === 401, 'A bearer issued within the skew of the envelope\'s signed issue time must be refused even when the door clock dates the adoption earlier.');
 await c.adopt(autonomousPolicy(), { paused: true });
 const paused = seconds(c.now);
 c.add('BASE-AGENT-004.3.day.pause-live', await status(fresh) === 401, 'A day-long bearer issued before Business Pause must be refused on its next request.');
 const whilePaused = await longBearer(c, lifetime, paused);
 const answer = await c.stepTool(step, c.args(step, new Map(), { unresolved: true }), { token: whilePaused });
 c.add('BASE-AGENT-004.3.day.pause', errorCode(answer) === 'agents_paused', 'A day-long bearer issued while Business Pause is set must not run any tool.');
 await c.adopt(autonomousPolicy());
}
