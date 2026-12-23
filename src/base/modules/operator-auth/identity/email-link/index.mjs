import { configure } from '../../config.mjs';
import { AuthError, deny } from '../../errors.mjs';
import { markedFor, markedToken, opaqueToken, validToken } from '../../crypto.mjs';
import { safeReturnTo, normalizeEmail } from '../../policy.mjs';
import { requirePost, requireOrigin } from '../../http.mjs';
import { sourceNetwork } from '../../source-network.mjs';
import { emailAllowed, isActiveOperator } from '../../accounts/roles.mjs';
import { isLocalCli } from '../../local-cli.mjs';
import { linkMessage, linkUrl } from './message.mjs';
import { completionHook } from '../after-confirm.mjs';
import { demoEffectsEnabled } from '../../../demo/effects.mjs';
export const STEP_UP_ACTIONS = Object.freeze(['providers:unlink', 'providers:relink', 'domains:change', 'owner:transfer', 'export', 'delete', 'credentials:mint', 'email:change', 'business:stop', 'owner-key:replace']);
export const STEP_UP_SECONDS = 600;
const DAY_SECONDS = 86400;

// Persistence owns the atomic authority check, proof consumption and session
// issuance. It never receives a raw email token; only its keyed digest.
export function createEmailLinkLifecycle({ config: input, clock = Date.now, mailSender, clientIp, hash, persistence, hooks = {}, afterConfirm, deferred, waitUntil, companyName }) {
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
    const source = sourceNetwork(ip);
    const within = async (subject, max, seconds) => { if (await count(subject, seconds) > max) deny('rate_limited', 429); };
    // The source budget is charged and checked first: a refused source never
    // allocates a counter for the subject (an email or token) it submitted.
    await within(`${scope}:ip:${source}`, config.ipLimit);
    // Bootstrap's email is the configured owner, shared by every caller. An
    // unauthenticated caller must not spend another client's setup budget.
    if (scope === 'bootstrap') return;
    // Anybody can type an address to sign in with, so only the source that typed it runs out:
    // its holder still gets a link from where they are. mayMail() bounds what reaches the mailbox.
    if (scope === 'magic') {
      await within(`magic:email:${source}:${email}`, config.emailLimit);
      if (!config.local) await within(`magic:day:${source}:${email}`, config.emailLimit * 6, DAY_SECONDS);
    } else await within(`${scope}:email:${email}`, config.emailLimit);
  }
  // One counter over whole periods of `seconds`. It is stored in the ordinary limit window the period ends in, so the
  // same scheduled clean-up removes it, and never before its period is over.
  async function count(subject, seconds = config.limitWindowSeconds) {
    const window = config.limitWindowSeconds * 1000, length = seconds * 1000, now = clock(), period = Math.floor(now / length);
    const [key, at] = length === window ? [subject, now] : [`${subject}:${seconds}:${period}`, (period + 1) * length - 1];
    const counts = await store.limits([await hash('rate', key)], at, window);
    if (!Array.isArray(counts) || counts.length !== 1 || !Number.isSafeInteger(counts[0]) || counts[0] < 0) deny('invalid_proof_persistence', 503);
    return counts[0];
  }
  // How many sign-in mails one mailbox takes, whoever asks and from however many places: a day's ordinary number at once,
  // then one for every half life of a link. So while somebody keeps asking, the mailbox always holds a link that works.
  async function mayMail(email) {
    if (config.local || await count(`magic:mail:${email}`, DAY_SECONDS) <= config.emailLimit * 4) return true;
    if (await count(`magic:spaced:${email}`, Math.ceil(config.linkSeconds / 2)) === 1) return true;
    console.warn('Sign-in mail held back: this address was sent many links today. The latest one is recent; the next goes out within half a link lifetime.');
    return false;
  }
  // `person` is the id of the operator this link is mailed to. The token says so itself, so a link written into the
  // store by anyone else signs in and shows nothing more.
  async function newToken(kind, returnTo, person) {
    const token = person === undefined ? opaqueToken() : await markedToken(hash, 'link:' + person);
    const lifetime = kind === 'invite' ? config.invitationSeconds : config.linkSeconds;
    return { id: crypto.randomUUID(), token, hash: await hash('link', token), kind, returnTo, expiresAt: clock() + lifetime * 1000 };
  }
  // Every unsent link answers one uniform mail_unavailable. Its cause goes to the Worker log for whoever runs the
  // app: the reason, error class and code only, never the address, the link or a provider's words.
  function unsent(cause, deliveryId = null) {
    console.error('Sign-in mail not sent', JSON.stringify({ deliveryId, ...cause }));
  }
  const missing = () => ({ reason: mailSender ? 'mail_from_missing' : 'mail_sender_missing' });
  // `kind` says the person just asked for this mail. An app can pair this module with an older copy of modules/mail,
  // which refuses the field before it contacts a provider, so nothing was sent: that link goes without the label.
  async function sendAsked(message) {
    const older = answer => answer?.code === 'unsupported_provider_setting';
    try {
      const result = await mailSender.send({ ...message, kind: 'auth' });
      if (!(result?.status === 'rejected' && older(result))) return result;
    } catch (error) { if (!older(error)) throw error; }
    console.warn('Sign-in mail goes without its kind: refresh modules/mail, whose copy here refuses it', JSON.stringify({ deliveryId: message.deliveryId }));
    return mailSender.send(message);
  }
  // A company name that cannot be read leaves the mail without it, never unsent.
  async function company() {
    try { return await companyName?.(); }
    catch (error) { console.warn('Sign-in mail goes without the company name', JSON.stringify({ error: error instanceof Error ? error.name : typeof error })); }
  }
  // The email link: the app's own proof that a person holds an address.
  async function sendLink(email, token, revoke = () => store.revokeLink(token.id, clock())) {
    if (!mailSender || !config.MAIL_FROM) { unsent(missing(), token.id); await revoke(); deny('mail_unavailable', 503); }
    let result;
    try {
      const message = { deliveryId: token.id, from: config.MAIL_FROM, to: [email],
        ...linkMessage(config, token, linkUrl(config.origin, token), await company()),
        headers: { 'Auto-Submitted': 'auto-generated' } };
      result = await (token.kind === 'invite' ? mailSender.send(message) : sendAsked(message));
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

  // Tells a person about a change to their own sign-in. It carries no link that acts, and what it reports has already
  // happened, so a mail that cannot go is logged and never fails or delays the change.
  async function notify(email, id, content) {
    if (!mailSender || !config.MAIL_FROM) return;
    try {
      const result = await sendAsked({ deliveryId: id.replace(/[^\w-]/g, '-'), from: config.MAIL_FROM, to: [email], ...content, headers: { 'Auto-Submitted': 'auto-generated' } });
      if (!['accepted', 'development', 'uncertain'].includes(result?.status)) unsent({ reason: 'not_accepted', notice: true, status: typeof result?.status === 'string' ? result.status : null }, id);
    } catch (error) { unsent({ reason: 'send_threw', notice: true, error: error instanceof Error ? error.name : typeof error }, id); }
  }

  /** The one check behind every action that needs a fresh proof of the person: join it here, never beside it. */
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
  async function issueMagicLink(request, { email: raw, returnTo }, ownerOnly) {
    requirePost(request, config);
    const email = normalizeEmail(raw);
    await limit(request, email, 'magic');
    // Configuration failure is uniform for all addresses; unknown addresses
    // otherwise have the same successful public response as admitted ones.
    if (!mailSender || !config.MAIL_FROM) { unsent(missing()); deny('mail_unavailable', 503); }
    // The answer is the same for every address, and so is the time it takes: whether an account exists, and whether its
    // mail went, is found out after it was given. A mail that cannot go is in the Worker log. A Worker that passes no
    // waitUntil answers the same words but only after the send.
    const afterwards = async work => {
      const done = work().catch(error => { if (!(error instanceof AuthError)) unsent({ reason: 'delivery_failed', error: error instanceof Error ? error.name : typeof error }); });
      if (waitUntil) waitUntil(done); else await done;
    };
    if (ownerOnly) {
      if (!waitUntil || !store.ownerToken) deny('mail_unavailable', 503);
      await afterwards(async () => {
        const operator = await store.owner?.();
        if (operator?.email === email && (operator.owner || operator.role === 'owner')) await issueForOperator(request, operator, email, returnTo, undefined, true);
      });
      return { status: 'accepted' };
    }
    // A domain rule is said for the whole domain, whoever asks.
    const required = await store.requiredProvider(email);
    await afterwards(async () => {
      const operator = await store.byEmail(email);
      if (operator || !deferred || required || !emailAllowed(email, config.allowList)) return issueForOperator(request, operator, email, returnTo, required, false);
      if (!await mayMail(email)) return;
      const token = await newToken('magic', safeReturnTo(returnTo));
      if (await deferred.issue({ email, hash: token.hash, expiresAt: token.expiresAt, returnTo: token.returnTo, now: clock() })) {
        await sendLink(email, token, () => deferred.revoke(token.hash));
      }
    });
    return { status: 'accepted', ...(required ? { requiredProvider: required } : {}) };
  }
  async function issueForOperator(request, operator, email, returnTo, required, ownerOnly) {
    if (!isActiveOperator(operator, config.allowList)) return;
    if (required && !operator.owner && operator.role !== 'owner') return;
    if (hooks.beforeMagicLink && await hooks.beforeMagicLink({ request, email, operator }) === false) return;
    if (!await mayMail(operator.email)) return;
    const token = await newToken('magic', safeReturnTo(returnTo), operator.id);
    const { token: _secret, ...record } = token;
    const persist = ownerOnly ? store.ownerToken : store.token;
    if (await persist.call(store, { ...record, operatorId: operator.id, email: operator.email, expectedVersion: operator.version, now: clock() })) await sendLink(operator.email, token);
  }
  return {
    limit, newToken, sendLink, notify, requireFreshProof,
    requestMagicLink: (request, input) => issueMagicLink(request, input, false),
    requestOwnerMagicLink: (request, input) => issueMagicLink(request, input, true),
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
      return challenge ? { kind: challenge.action === 'email:confirm' ? 'email' : 'step_up', expiresInMinutes: Math.max(1, Math.ceil((challenge.expiresAt - clock()) / 60000)) } : null;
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
        // So does the link that confirms a new sign-in address, where the accounts have one.
        const confirmed = actor && await store.confirmEmail?.(digest, actor);
        if (confirmed) return confirmed;
        const proof = actor && await store.consumeStepUp(digest, actor, clock());
        if (!proof) deny('invalid_or_expired', 400);
        return { stepUp: proof.action, returnTo: safeReturnTo(proof.returnTo) };
      }
      const completed = pending ? await deferred.consume(digest, pending.email, clock())
        : await store.consumeLink({ request, digest, approval, now: clock(), mailed: await markedFor(hash, 'link:' + approval.link.operatorId, token) });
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
