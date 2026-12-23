// Only the Business writes this table. A cross-site form can exchange a grant
// for a short-lived browser proof, never for a session. The tool's own POST
// checks the proof, the current account and the grant together before entry.
import { deny } from '../errors.mjs';
import { constantEqual, validToken } from '../crypto.mjs';
import { readCookie, requireOrigin, requirePost, securityHeaders } from '../http.mjs';
import { readInput } from '../input.mjs';
import { ownerSigninDigest, OWNER_SIGNIN_PATH } from '../owner-signin-grant.mjs';
import { sha256 } from '../csp.mjs';
import { MAX_STATEMENT, openCookie } from './open-cookie.mjs';

const grantId = /^business_open:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const cookieName = id => '__Host-business-open-' + id.slice('business_open:'.length);
const script = 'document.forms[0].submit()';
const invalid = () => deny('invalid_or_expired', 400);

function navigation(request) {
  const h = request.headers;
  if (new URL(request.url).search || h.get('sec-fetch-mode') !== 'navigate' || h.get('sec-fetch-dest') !== 'document'
    || h.has('purpose') || h.has('sec-purpose') || h.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded') deny('invalid_origin');
}

// Besides its one field a form may carry `signed`, the Business's signed Open. Nothing else is accepted.
const fields = (input, name) => {
  const { [name]: value, signed, ...others } = input;
  if (typeof value !== 'string' || Object.keys(others).length || Object.hasOwn(input, 'signed') && typeof signed !== 'string') invalid();
  return { value, signed };
};

export function businessOpen({ config, store, clock, sessions, limit, businessOpenProof }) {
  // Require the installation's current claim on both POSTs and in the session write.
  const allow = config.allowList;
  const live = `FROM oa_business_opens g JOIN oa_operators o ON o.id=g.operator_id
    JOIN oa_bootstrap b ON b.singleton=1 AND b.claim_id=o.id
    WHERE g.consumed_at IS NULL AND g.operator_version=o.version AND g.tool_origin=?
    AND o.role='owner' AND o.status='active'
    AND typeof(g.created_at)='integer' AND typeof(g.expires_at)='integer'
    AND g.created_at<=? AND g.expires_at>? AND g.expires_at-g.created_at BETWEEN 1 AND 60000
    ${allow ? 'AND o.email IN (' + (allow.map(() => '?').join(',') || 'NULL') + ')' : ''}`;
  const args = now => [config.origin, now, now, ...(allow ?? [])];
  const proof = g => sessions.hash('business-open', JSON.stringify([g.id, g.token_hash, g.operator_id, g.operator_version,
    g.issuer_origin, g.tool_origin, g.created_at, g.expires_at]));
  // An Open without a signed statement signs in and proves nothing more. One that carries a wrong statement is refused.
  async function requireSigned(signed, grant, now) {
    if (signed === undefined) return;
    if (signed.length > MAX_STATEMENT) invalid();
    const open = await businessOpenProof?.verify(signed, { openId: grant.id, at: Math.floor(now / 1000) });
    if (!open || open.iss !== grant.issuer_origin || open.aud !== config.origin) invalid();
  }

  async function begin(request) {
    requireOrigin(request, config);
    if (!config.secure || config.local || new URL(request.url).search) deny('not_found', 404);
    if (request.method === 'HEAD') {
      const tables = await store.first("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oa_owner_signins','oa_business_opens')");
      if (tables.n !== 2) deny('not_found', 404);
      await store.first('SELECT g.id,g.token_hash,g.issuer_origin,g.operator_id,g.consumed_at ' + live + ' LIMIT 0', args(clock()));
      return new Response(null, { status: 204, headers: { ...securityHeaders(), 'RER-Business-Open': '1',
        ...(await businessOpenProof?.available() ? { 'RER-Business-Open-Signed': '1' } : {}) } });
    }
    if (request.method !== 'POST') deny('method_not_allowed', 405);
    navigation(request);
    const issuer = request.headers.get('origin');
    if (!issuer?.startsWith('https://') || !URL.canParse(issuer) || new URL(issuer).origin !== issuer || issuer === config.origin) deny('invalid_origin');
    const { value: token, signed } = fields(await readInput(request), 'token');
    if (!validToken(token)) invalid();
    const digest = await ownerSigninDigest(token), now = clock();
    const grant = await store.first('SELECT g.* ' + live + ' AND g.token_hash=? AND g.issuer_origin=?', [...args(now), digest, issuer]);
    if (!grant || !grantId.test(grant.id)) invalid();
    await requireSigned(signed, grant, now);
    // Only the public grant ID travels in the second form, with the signed Open
    // when there is one: base64url and dots, checked above and again there. A
    // copied page or URL lacks the host-only proof set by this navigation.
    const headers = securityHeaders();
    headers['Content-Security-Policy'] += `; script-src ${await sha256(script)}`;
    headers['Referrer-Policy'] = 'strict-origin';
    headers['Content-Type'] = 'text/html; charset=utf-8';
    headers['Set-Cookie'] = `${cookieName(grant.id)}=${await proof(grant)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=60`;
    return new Response(`<!doctype html><html><head><meta charset="utf-8"><title>Opening tool</title></head><body>
      <form method="post" action="${OWNER_SIGNIN_PATH}"><input type="hidden" name="businessOpen" value="${grant.id}">${signed === undefined ? '' : `<input type="hidden" name="signed" value="${signed}">`}</form>
      <script>${script}</script></body></html>`, { headers });
  }

  async function complete(request, input) {
    requirePost(request, config);
    navigation(request);
    const { value: id, signed } = fields(input, 'businessOpen');
    if (!config.secure || config.local || !grantId.test(id)) invalid();
    await limit(request, id, 'confirmation');
    const grant = await store.first('SELECT g.* ' + live + ' AND g.id=?', [...args(clock()), id]);
    const cookies = (request.headers.get('cookie') || '').split(';').map(part => part.trim());
    const prefix = cookieName(id) + '=';
    const proofs = cookies.filter(part => part.startsWith(prefix));
    if (!grant || proofs.length !== 1 || !constantEqual(proofs[0].slice(prefix.length), await proof(grant))) invalid();
    // SameSite=Lax sessions may be absent on the initial cross-site POST.
    // Inspect them here, including sessions outside the current allow list.
    const token = readCookie(request, config);
    if (!token && cookies.some(part => part.startsWith(config.cookieName + '='))) deny('invalid_session');
    const current = token && await store.session(await sessions.hash('session', token), clock());
    if (current && current.operatorId !== grant.operator_id) deny('account_mismatch');
    const session = await sessions.newSession(), now = clock();
    await requireSigned(signed, grant, now);
    await store.batch([
      [`INSERT INTO oa_sessions(id,token_hash,operator_id,operator_version,kind,created_at,expires_at)
        SELECT ?,?,o.id,o.version,'native',?,? ${live} AND g.id=? AND g.token_hash=? AND g.operator_id=?
        AND g.operator_version=? AND g.issuer_origin=? AND g.created_at=? AND g.expires_at=?`,
      [session.id, session.hash, now, session.expiresAt, ...args(now), id, grant.token_hash, grant.operator_id,
        grant.operator_version, grant.issuer_origin, grant.created_at, grant.expires_at]],
      ['UPDATE oa_business_opens SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM oa_sessions WHERE id=?)', [now, id, session.id]],
      [`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at)
        SELECT ?,operator_id,'owner:business-open',?,? FROM oa_sessions WHERE id=?`, [crypto.randomUUID(), id, now, session.id]],
    ]);
    const completed = sessions.completed(session, await store.session(session.hash, now), undefined);
    // Only this browser keeps the statement, for provesPerson to check again at every decision.
    return signed === undefined ? completed : { ...completed, proofCookie: await openCookie({ config, hash: sessions.hash }, session, id, signed) };
  }
  return { begin, complete };
}
