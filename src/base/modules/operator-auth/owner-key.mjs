// The owner's own way in that does not depend on mail or on whoever deployed the
// app: an owner key. The signed-in owner makes it once (shown once, kept in their
// password manager) and later pastes it on the sign-in page. A key never opens a
// session itself: it mints the same one-time grant `rer signin` writes
// (owner-signin-grant.mjs) and hands it to the seed's existing /auth/owner-signin,
// so every seed that takes `rer signin` links takes the key with no new schema.
//
// Storage: the key's digest is a row of oa_owner_signins whose id starts with
// "owner-key:" and whose expiry is years away. Every owner-signin consumer accepts
// only grants that expire within OWNER_SIGNIN_SECONDS and hashes tokens under its
// own domain, so a key row can never be used as a link. A key admits only while its
// operator is an active owner in oa_operators (a table, or the view a native seed
// projects).
//
// A key is worth what it was made with. The first one needs only the owner's
// session, so an owner without mail is never locked out; it signs in and proves
// nothing more. Replacing a live key needs a fresh proof of the owner, and only a
// key made with that proof (id "owner-key:proven:") counts as one when used.
import { escapeHtml, securityHeaders, requireOrigin, requirePost } from './http.mjs';
import { pageResponse } from './page.mjs';
import { readInput } from './input.mjs';
import { opaqueToken } from './crypto.mjs';
import { confirmationResponse } from './identity/email-link/confirmation.mjs';
import { OWNER_KEY_GRANT, OWNER_SIGNIN_PATH, OWNER_SIGNIN_SECONDS, ownerSigninDigest } from './owner-signin-grant.mjs';

export const OWNER_KEY_PATH = '/auth/owner-key';
export const OWNER_KEY_SIGNIN_PATH = '/auth/owner-key/signin';
const KEY_YEARS = 10;
const PROVEN = 'owner-key:proven:';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// 160 random bits in Crockford base32: eight groups of four, easy to read back.
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out.match(/.{4}/g).join('-');
}
// Spaces, dashes and case do not matter; O reads as 0, I and L as 1.
export function normalizeOwnerKey(value) {
  if (typeof value !== 'string' || value.length > 80) return null;
  const key = value.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{32}$/.test(key) ? key : null;
}
async function keyDigest(key) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`owner-key\0${key}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
const isForm = request => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/x-www-form-urlencoded';
const json = (value, status = 200) => Response.json(value, { status, headers: securityHeaders() });
const seeOther = location => new Response(null, { status: 303, headers: { ...securityHeaders(), Location: location } });
const day = ms => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(ms);

/** A POST to the seed's own /auth/owner-signin carrying a freshly minted grant, with the browser's
 * own Origin, Host, cookies and client headers, for seeds whose consumer reads a request. */
export function ownerSigninRequest(request, token) {
  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/x-www-form-urlencoded');
  headers.delete('content-length');
  return new Request(new URL(OWNER_SIGNIN_PATH, request.url), { method: 'POST', headers, body: new URLSearchParams({ token }).toString() });
}

/**
 * Serves GET/POST /auth/owner-key (the signed-in owner makes or replaces the key) and
 * GET/POST /auth/owner-key/signin (anyone pastes a key); null for other paths.
 * - db: the D1 database holding oa_owner_signins and oa_operators.
 * - config: the operator-auth configuration (configure()): origin, local, branding.
 * - owner(request): the signed-in active owner's operator id, or null.
 * - freshProof(request): whether this session holds a fresh proof of the owner. Without it a
 *   first key can still be made and a live one is never replaced.
 * - mailedProof: the owner can ask for a confirmation link by mail (POST /auth/step-up).
 * - record({ id, action, now }): optional; a D1 statement that audits the key in the same transaction.
 * - made({ operatorId, id, replaced, at }): optional; tells the owner, after the key is stored.
 * - signIn(request, token): optional; completes the minted one-time grant through the seed's
 *   own owner sign-in and returns its response. Without it the owner presses Confirm on the
 *   same confirmation page a `rer signin` link shows.
 */
export function createOwnerKeyHandler({ db, config, owner, freshProof = async () => false, mailedProof = false, record, made: tell, signIn, clock = Date.now }) {
  const branding = config.branding;
  // Its forms post natively: keep the Origin header they need (no-referrer would send Origin: null).
  const page = (request, heading, content, status = 200) => pageResponse({ branding, heading, content, status, method: request.method, referrer: 'strict-origin' });
  const signInForm = (request, status = 200, notice = '') => page(request, 'Sign in with your owner key', `${notice}<p>Paste the owner key you saved when you made it in this app. It signs in the owner, with or without email.</p>
<form method="post" action="${OWNER_KEY_SIGNIN_PATH}"><label for="owner-key">Owner key</label><input id="owner-key" name="key" type="password" autocomplete="current-password" required maxlength="80" spellcheck="false"><button type="submit">Sign in</button></form>
<p class="secondary-link"><a href="${escapeHtml(branding.signInPath)}">Other ways to sign in</a></p>`, status);

  const LIVE = "id LIKE 'owner-key:%' AND operator_id=? AND consumed_at IS NULL AND expires_at>?";
  async function current(operatorId) {
    return db.prepare(`SELECT id,created_at AS createdAt FROM oa_owner_signins WHERE ${LIVE} ORDER BY created_at DESC LIMIT 1`)
      .bind(operatorId, clock()).first();
  }
  // Without a proof the insert itself requires that no key is live, so two presses at once make one key.
  async function make(operatorId, proven, replaced) {
    const key = newKey(), id = `${proven ? PROVEN : 'owner-key:'}${crypto.randomUUID()}`, now = clock();
    await db.batch([
      ...(proven ? [db.prepare("UPDATE oa_owner_signins SET consumed_at=? WHERE id LIKE 'owner-key:%' AND operator_id=? AND consumed_at IS NULL").bind(now, operatorId)] : []),
      db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
        SELECT ?,?,o.id,o.version,?,? FROM oa_operators o WHERE o.id=? AND o.role='owner' AND o.status='active'
        AND NOT EXISTS(SELECT 1 FROM oa_owner_signins WHERE ${LIVE})`)
        .bind(id, await keyDigest(normalizeOwnerKey(key)), now, now + KEY_YEARS * 365 * 86400000, operatorId, operatorId, now),
      ...(record ? [record({ id, action: replaced ? 'owner:key-replaced' : 'owner:key-made', now })] : []),
    ]);
    const stored = await db.prepare('SELECT id FROM oa_owner_signins WHERE id=?').bind(id).first();
    if (!stored) return null;
    // The key stands whether or not the notice can be sent.
    try { await tell?.({ operatorId, id, replaced, at: now }); } catch { console.error('Owner key notice not sent'); }
    return { key, createdAt: now };
  }
  // The key's owner, still an active owner, gets one fresh one-time grant at their current version.
  // The grant's id says when the key itself was made without a proof, so its use is not one either.
  async function mint(key) {
    const now = clock(), token = opaqueToken(), id = crypto.randomUUID();
    const row = await db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
      SELECT CASE WHEN k.id LIKE '${PROVEN}%' THEN '' ELSE '${OWNER_KEY_GRANT}' END||?,?,o.id,o.version,?,? FROM oa_owner_signins k JOIN oa_operators o ON o.id=k.operator_id
      WHERE k.token_hash=? AND k.id LIKE 'owner-key:%' AND k.consumed_at IS NULL AND k.expires_at>? AND o.role='owner' AND o.status='active' LIMIT 1
      RETURNING id`).bind(id, await ownerSigninDigest(token), now, now + OWNER_SIGNIN_SECONDS * 1000, await keyDigest(key), now).first();
    return row ? token : null;
  }
  const terminal = 'sign in with a one-time link from <code>rer signin</code>, on the computer that deployed this app, and come back here within 10 minutes.';
  const confirmFirst = `<h2>To make a new key, confirm it is you</h2><p>${mailedProof ? `Open the link we mail you in this browser, then come back here within 10 minutes. Or ${terminal}` : `This app cannot mail you a link. Instead, ${terminal}`}</p>
${mailedProof ? `<form method="post" action="/auth/step-up"><input type="hidden" name="action" value="owner-key:replace"><input type="hidden" name="returnTo" value="${OWNER_KEY_PATH}"><button type="submit">Mail me a link</button></form>` : ''}`;
  const back = '<p class="secondary-link"><a href="/app">Back to the app</a></p>';

  return async function ownerKey(request) {
    const path = new URL(request.url).pathname;
    if (path !== OWNER_KEY_PATH && path !== OWNER_KEY_SIGNIN_PATH) return null;
    requireOrigin(request, config);
    if (!['GET', 'HEAD', 'POST'].includes(request.method)) return json({ error: 'method_not_allowed' }, 405);
    if (path === OWNER_KEY_SIGNIN_PATH) {
      if (request.method !== 'POST') return signInForm(request);
      requirePost(request, config);
      const key = normalizeOwnerKey((await readInput(request)).key);
      const token = key && await mint(key);
      if (!token) return isForm(request)
        ? signInForm(request, 400, '<p class="notice" role="alert">That owner key did not work. Check it and try again, or use another way to sign in.</p>')
        : json({ error: 'invalid_owner_key' }, 400);
      return signIn ? signIn(request, token)
        : confirmationResponse({ branding, preview: { kind: 'owner', expiresInMinutes: OWNER_SIGNIN_SECONDS / 60 }, token, method: 'GET', action: OWNER_SIGNIN_PATH });
    }
    const operatorId = await owner(request);
    if (!operatorId) {
      if (request.method === 'POST' && !isForm(request)) return json({ error: 'owner_required' }, 403);
      const signin = new URL(branding.signInPath, config.origin);
      signin.searchParams.set('returnTo', OWNER_KEY_PATH);
      return seeOther(signin.pathname + signin.search);
    }
    if (request.method === 'POST') requirePost(request, config);
    let held = await current(operatorId);
    const proven = await freshProof(request);
    if (request.method === 'POST' && (!held || proven)) {
      const made = await make(operatorId, proven, !!held);
      if (made) {
        if (!isForm(request)) return json(made, 201);
        return page(request, 'Save your owner key', `<p>This is the only time it is shown. Keep it in your password manager. Any earlier owner key no longer works.</p>
<label for="made-key">Owner key</label><input id="made-key" type="text" readonly value="${escapeHtml(made.key)}" spellcheck="false" autocomplete="off">
<p>To sign in on any device, with or without email: open ${escapeHtml(new URL(branding.signInPath, config.origin).href)}, choose <strong>Sign in with your owner key</strong> and paste it.</p>
<a class="action" href="/app">Done</a>`, 201);
      }
      held = await current(operatorId);
      if (!held) return isForm(request) ? page(request, 'No owner key was made', '<p>Only an active owner can make an owner key.</p><a class="action" href="/app">Back to the app</a>', 403) : json({ error: 'owner_required' }, 403);
    }
    if (request.method === 'POST' && !isForm(request)) return json({ error: 'step_up_required' }, 403);
    const makeForm = label => `<form method="post" action="${OWNER_KEY_PATH}"><button type="submit">${label}</button></form>`;
    if (!held) return page(request, 'Your owner key', `<p>An owner key lets you sign in without email and without anyone else. It is shown once: keep it in your password manager.</p>
${makeForm('Make an owner key')}${back}`);
    return page(request, 'Your owner key', `<p>You made your owner key on ${day(held.createdAt)}. It signs you in from the sign-in page, with or without email.</p>
<p>Signing out, or ending your sessions, does not end this key. A new key does: the old one stops working at once. If you did not make this key, make a new one, then end the sessions you do not know.</p>
${proven ? makeForm('Make a new owner key') : confirmFirst}${held.id.startsWith(PROVEN) ? '' : '<p class="secondary-link">This key was made without a confirmation, so signing in with it does not confirm a sensitive change. A new key made after one does.</p>'}${back}`,
    request.method === 'POST' ? 403 : 200);
  };
}
