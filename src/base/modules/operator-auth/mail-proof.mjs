import { constantEqual, hashToken, validToken } from './crypto.mjs';
import { deny } from './errors.mjs';
import { requirePost } from './http.mjs';
import { safeProviderMessageId } from '../mail/src/core/transport.mjs';

export const MAIL_PROOF_PATH = '/auth/rer-mail-proof';
export const MAIL_PROOF_PROTOCOL = 'rer-mail-proof/1';
const lifetime = 60_000;

export function mailProofSignature(secret, { origin, fingerprint, versionId, nonce, expiresAt }) {
  return hashToken(secret, MAIL_PROOF_PROTOCOL, JSON.stringify([origin, fingerprint, versionId, nonce, expiresAt]));
}

function deliveryMode({ MAIL_PROVIDER, MAIL_RELAY_URL }) {
  if (MAIL_PROVIDER === 'cloudflare') return 'cloudflare';
  // The owner-path walk binds mail.sender to its HTTPS loopback recorder relay.
  // The public Business relay uses SendGrid, so smoke never calls it.
  const relay = typeof MAIL_RELAY_URL === 'string' && URL.parse(MAIL_RELAY_URL);
  if (MAIL_PROVIDER === 'rer' && relay?.protocol === 'https:' && relay.port && relay.pathname === '/api/managed-mail/send' &&
      !relay.username && !relay.password && !relay.search && !relay.hash && ['127.0.0.1', 'localhost'].includes(relay.hostname)) return 'recorder';
  return null;
}

export function ownerMailProof({ config, store, clock, mailSender, deployment }) {
  if (!deployment?.RER_DEPLOY_FINGERPRINT || !deployment.RER_VERSION?.id || config.local) return undefined;
  const { RER_DEPLOY_FINGERPRINT: fingerprint, RER_VERSION: { id: versionId }, RER_DEPLOY_VERSION: version } = deployment;
  const mode = deliveryMode(deployment);
  const provider = deployment.MAIL_PROVIDER?.trim();
  // 'none': this Worker sends no real mail (a demo, or no provider). 'unverifiable': it sends
  // mail, but not through a sender the proof can confirm, so smoke fails and names the Worker.
  const availability = deployment.RER_DEMO === '1' || !provider || ['none', 'development'].includes(provider) ? 'none'
    : mode && mailSender && config.MAIL_FROM ? 'available' : 'unverifiable';
  const proof = { protocol: MAIL_PROOF_PROTOCOL, versionId, ...(version ? { version } : {}) };
  async function send(request, input) {
    requirePost(request, config);
    const { nonce, expiresAt, signature } = input;
    const now = clock();
    if (Object.keys(input).length !== 3 || !validToken(nonce) || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + lifetime ||
        !constantEqual(signature, await mailProofSignature(config.SESSION_SECRET, { origin: config.origin, fingerprint, versionId, nonce, expiresAt }))) deny('invalid_mail_proof', 403);
    if (availability !== 'available') return { ...proof, status: availability };

    const key = `mail-proof:${nonce}`;
    const window = Math.floor(expiresAt / (config.limitWindowSeconds * 1000));
    if (!await reserveProof(store, mode, key, window, config.OWNER_EMAIL)) {
      if (await store.first('SELECT key FROM oa_limits WHERE key=?', [key])) deny('invalid_mail_proof', 403);
      return { ...proof, status: 'unverified' };
    }

    // The proof carries no link, customer data, destination or caller-supplied content.
    const result = await mailSender.send({ deliveryId: crypto.randomUUID(), from: config.MAIL_FROM, to: [config.OWNER_EMAIL],
      subject: 'Run Edit Run mail check', text: 'Your deployed tool sent this message when its mail was checked.',
      ...(mode === 'recorder' ? { messageKey: `rer-mail-proof:${nonce}` } : {}), headers: { 'Auto-Submitted': 'auto-generated' } });
    const providerMessageId = safeProviderMessageId(result?.providerMessageId);
    if (result?.status !== 'accepted' || result.provider !== (mode === 'recorder' ? 'rer' : mode) || !providerMessageId) return { ...proof, status: 'unconfirmed', mode };
    return { ...proof, status: 'accepted', mode, providerMessageId };
  }
  return { availability, send };
}

async function reserveProof(store, mode, key, window, email) {
  // The walk relay checks the destination against the verified Business owner.
  if (mode === 'recorder') return store.first('INSERT OR IGNORE INTO oa_limits(key,window,count) VALUES(?,?,1) RETURNING key', [key, window]);
  // Direct Cloudflare delivery spends the request only while the installation's
  // IdP claim still names the active owner's current mailbox.
  const tables = await store.first("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('oc_owner_claims','oc_idp_grants')");
  if (tables.n !== 2) return false;
  return store.first(`INSERT OR IGNORE INTO oa_limits(key,window,count)
    SELECT ?,?,1 FROM oc_owner_claims c JOIN oc_idp_grants g ON g.jti=c.jti AND g.sector_id=c.installation_id
    JOIN oa_bootstrap b ON b.claim_id=c.operator_id JOIN oa_operators o ON o.id=c.operator_id
    WHERE c.completed=1 AND o.status='active' AND o.role='owner' AND o.email=c.email AND c.email=? RETURNING key`, [key, window, email]);
}
