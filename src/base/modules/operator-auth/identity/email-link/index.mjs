import { configure } from '../../config.mjs';
import { AuthError, deny } from '../../errors.mjs';
import { opaqueToken, validToken } from '../../crypto.mjs';
import { safeReturnTo, normalizeEmail } from '../../policy.mjs';
import { requirePost, requireOrigin } from '../../http.mjs';
import { emailAllowed, isActiveOperator } from '../../accounts/roles.mjs';
import { isLocalCli } from '../../local-cli.mjs';
import { linkMessage, linkUrl } from './message.mjs';
import { completionHook } from '../after-confirm.mjs';
import { demoEffectsEnabled } from '../../../demo/effects.mjs';
export const STEP_UP_ACTIONS = Object.freeze(['providers:unlink', 'providers:relink', 'domains:change', 'owner:transfer', 'export', 'delete', 'credentials:mint', 'email:change', 'business:stop']);
export const STEP_UP_SECONDS = 600;

// Persistence owns the atomic authority check, proof consumption and session
// issuance. It never receives a raw email token; only its keyed digest.
export function createEmailLinkLifecycle({ config: input, clock = Date.now, mailSender, clientIp, hash, persistence, hooks = {}, afterConfirm, deferred }) {
  const config = configure(input);
  const required = ['limits', 'token', 'revokeLink', 'authorizedLink', 'consumeLink', 'byEmail', 'authenticate', 'requiredProvider', 'stepUpPreview', 'stepUpChallenge', 'consumeStepUp', 'revokeStepUp', 'steppedUp'];
  if (!persistence || required.some(k => typeof persistence[k] !== 'function') || typeof hash !== 'function' || typeof clientIp !== 'function') throw new AuthError('invalid_proof_persistence', 503);
  if (afterConfirm !== undefined && typeof afterConfirm !== 'function' || hooks.afterConfirm !== undefined && (typeof hooks.afterConfirm !== 'function' || afterConfirm !== undefined || typeof persistence.revokeSession !== 'function')) throw new AuthError('invalid_confirmation_hooks', 503);
  const complete = afterConfirm ?? completionHook({ hooks, revokeSession: id => persistence.revokeSession(id) });
  const store = persistence;
  async function limit(request, email, scope) {
    // The CLI's own loopback sign-in and owner claim are not a person's attempts.
    if ((scope === 'magic' || scope === 'bootstrap') && await isLocalCli(request, config)) return;
    const ip = await clientIp(request);
    if (typeof ip !== 'string' || !ip || ip.length > 128) deny('client_ip_unavailable', 503);
    // The source budget is charged and checked first: a refused source never
    // allocates a counter for the subject (an email or token) it submitted.
    const count = async (subject, max) => {
      const counts = await store.limits([await hash('rate', subject)], clock(), config.limitWindowSeconds * 1000);
      if (!Array.isArray(counts) || counts.length !== 1 || !Number.isSafeInteger(counts[0]) || counts[0] < 0) deny('invalid_proof_persistence', 503);
      if (counts[0] > max) deny('rate_limited', 429);
    };
    await count(`${scope}:ip:${ip}`, config.ipLimit);
    // Bootstrap's email is the configured owner, shared by every caller. An
    // unauthenticated caller must not spend another client's setup budget.
    if (scope !== 'bootstrap') await count(`${scope}:email:${email}`, config.emailLimit);
  }
  async function newToken(kind, returnTo) {
    const token = opaqueToken();
    const lifetime = kind === 'invite' ? config.invitationSeconds : config.linkSeconds;
    return { id: crypto.randomUUID(), token, hash: await hash('link', token), kind, returnTo, expiresAt: clock() + lifetime * 1000 };
  }
  // Every unsent link answers one uniform mail_unavailable. Its cause goes to the Worker log for whoever runs the
  // app: the reason, error class and code only, never the address, the link or a provider's words.
  function unsent(cause, deliveryId = null) {
    console.error('Sign-in mail not sent', JSON.stringify({ deliveryId, ...cause }));
  }
  const missing = () => ({ reason: mailSender ? 'mail_from_missing' : 'mail_sender_missing' });
  // The email link: the app's own proof that a person holds an address.
  async function sendLink(email, token, revoke = () => store.revokeLink(token.id, clock())) {
    if (!mailSender || !config.MAIL_FROM) { unsent(missing(), token.id); await revoke(); deny('mail_unavailable', 503); }
    let result;
    try {
      result = await mailSender.send({ deliveryId: token.id, from: config.MAIL_FROM, to: [email],
        ...linkMessage(config, token, linkUrl(config.origin, token)),
        headers: { 'Auto-Submitted': 'auto-generated' } });
    } catch (error) {
      unsent({ reason: 'send_threw', error: error instanceof Error ? error.name : typeof error,
        code: typeof error?.code === 'string' ? error.code : null }, token.id);
      await revoke(); deny('mail_unavailable', 503);
    }
    // 'uncertain' (a timeout, a dropped connection, a provider 5xx) is not a refusal: the provider may still deliver
    // this link to its one recipient, so it stays live, single-use, for its normal lifetime and the caller answers as
    // for a sent link. Only a definite refusal revokes it.
    if (result?.status === 'uncertain') return result.status;
    if (result?.status !== 'accepted' && !(result?.status === 'development' && (config.local || demoEffectsEnabled()))) {
      unsent({ reason: 'not_accepted', status: typeof result?.status === 'string' ? result.status : null,
        provider: typeof result?.provider === 'string' ? result.provider : null, code: typeof result?.code === 'string' ? result.code : null }, token.id);
      await revoke(); deny('mail_unavailable', 503);
    }
    // 'accepted' reached a mail provider; 'development' was suppressed on purpose (local or demo).
    return result.status;
  }

  async function requireFreshProof(actor) {
    // Authentication already required the local key gate for this session.
    // Dev confirms actions directly rather than sending an unusable mail link.
    if (config.local && actor.kind === 'dev') return;
    // The demo's mail is mocked. Its configured owner can confirm directly,
    // after authentication against this visitor's isolated session store.
    // Another demo's cookie cannot authenticate here; ordinary runtimes never
    // install the demo guard, even if a caller supplies demo request headers.
    if (demoEffectsEnabled() && actor.operator.role === 'owner' && actor.operator.email === config.OWNER_EMAIL) return;
    if (!await store.steppedUp(actor, clock() - STEP_UP_SECONDS * 1000, clock())) deny('step_up_required', 403);
  }
  const authenticate = request => store.authenticate(request);
  async function deferredProof(digest) {
    const proof = await deferred?.preview(digest, clock());
    if (proof && emailAllowed(proof.email, config.allowList) && !await store.requiredProvider(proof.email)) return proof;
    return null;
  }
  return {
    limit, newToken, sendLink, requireFreshProof,
    async requestMagicLink(request, { email: raw, returnTo }) {
      requirePost(request, config);
      const email = normalizeEmail(raw);
      await limit(request, email, 'magic');
      // Configuration failure is uniform for all addresses; unknown addresses
      // otherwise have the same successful public response as admitted ones.
      if (!mailSender || !config.MAIL_FROM) { unsent(missing()); deny('mail_unavailable', 503); }
      // A domain rule is said for the whole domain, whoever asks.
      const required = await store.requiredProvider(email);
      const accepted = { status: 'accepted', ...(required ? { requiredProvider: required } : {}) };
      const operator = await store.byEmail(email);
      if (!operator && deferred && !required && emailAllowed(email, config.allowList)) {
        const token = await newToken('magic', safeReturnTo(returnTo));
        if (await deferred.issue({ email, hash: token.hash, expiresAt: token.expiresAt, returnTo: token.returnTo, now: clock() })) {
          await sendLink(email, token, () => deferred.revoke(token.hash));
        }
        return accepted;
      }
      if (!isActiveOperator(operator, config.allowList)) return accepted;
      if (required && !operator.owner && operator.role !== 'owner') return accepted;
      if (hooks.beforeMagicLink && await hooks.beforeMagicLink({ request, email, operator }) === false) return accepted;
      const token = await newToken('magic', safeReturnTo(returnTo));
      const { token: _secret, ...record } = token;
      if (await store.token({ ...record, operatorId: operator.id, email: operator.email, expectedVersion: operator.version, now: clock() })) await sendLink(operator.email, token);
      return accepted;
    },
    async previewLink(request, token) {
      requireOrigin(request, config);
      if (!['GET', 'HEAD'].includes(request.method)) deny('method_not_allowed', 405);
      if (!validToken(token)) return null;
      const digest = await hash('link', token);
      const result = await store.authorizedLink(request, digest);
      if (result) return { kind: result.link.kind, expiresInMinutes: Math.max(1, Math.ceil((result.link.expiresAt - clock()) / 60000)) };
      const deferredLink = await deferredProof(digest);
      if (deferredLink) return { kind: 'magic', expiresInMinutes: Math.max(1, Math.ceil((deferredLink.expiresAt - clock()) / 60000)) };
      const challenge = await store.stepUpPreview(digest, clock());
      return challenge ? { kind: 'step_up', expiresInMinutes: Math.max(1, Math.ceil((challenge.expiresAt - clock()) / 60000)) } : null;
    },
    async confirmLink(request, { token }) {
      requirePost(request, config);
      await limit(request, typeof token === 'string' ? token.slice(0, 128) : '', 'confirmation');
      if (!validToken(token)) deny('invalid_or_expired', 400);
      const digest = await hash('link', token);
      const approval = await store.authorizedLink(request, digest);
      const pending = !approval && await deferredProof(digest);
      if (!approval && !pending) {
        // A step-up link completes only in the session that asked for it.
        const actor = await authenticate(request);
        const proof = actor && await store.consumeStepUp(digest, actor, clock());
        if (!proof) deny('invalid_or_expired', 400);
        return { stepUp: proof.action, returnTo: safeReturnTo(proof.returnTo) };
      }
      const completed = pending ? await deferred.consume(digest, pending.email, clock())
        : await store.consumeLink({ request, digest, approval, now: clock() });
      if (!completed) deny('invalid_or_expired', 400);
      const result = await complete(request, { ...completed, returnTo: safeReturnTo(completed.returnTo) }, 'email');
      return { ...result, returnTo: safeReturnTo(result.returnTo) };
    },
    /** Ask for a step-up proof: an email link to the signed-in operator's own address. */
    async requestStepUp(request, { action, returnTo } = {}) {
      requirePost(request, config);
      if (!STEP_UP_ACTIONS.includes(action)) throw new AuthError('invalid_action');
      const actor = await authenticate(request);
      if (!actor) deny('unauthenticated', 401);
      await limit(request, actor.operator.email, 'step-up');
      const token = await newToken('step_up', safeReturnTo(returnTo));
      if (!await store.stepUpChallenge({ id: token.id, hash: token.hash, action, returnTo: token.returnTo, now: clock(), expiresAt: token.expiresAt }, actor)) deny('authority_changed', 409);
      await sendLink(actor.operator.email, token, () => store.revokeStepUp(token.id, clock()));
      return { status: 'accepted' };
    },
    /** Server-side guard for a listed action: the session holds a fresh email-link proof. */
    async requireStepUp(request, action) {
      if (!STEP_UP_ACTIONS.includes(action)) throw new AuthError('invalid_action');
      const actor = await authenticate(request);
      if (!actor) deny('unauthenticated', 401);
      await requireFreshProof(actor);
      const { hash: _, ...session } = actor;
      return session;
    },
  };
}
