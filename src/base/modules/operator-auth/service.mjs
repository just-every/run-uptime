// Composed identity over Base's OA accounts, or an explicitly paired native
// accounts/proof adapter. Native composition never constructs the OA store.
import { businessSettingsControls } from './business-settings.mjs';
import { businessTeam } from './accounts/business-team.mjs';
import { scheduledPolicies } from './scheduled/index.mjs';
import { fencedCredentials } from './accounts/credentials.mjs';
import { providerControl } from './accounts/provider-control.mjs';
import { linkedProviders } from '../dependencies/auth.mjs';
import { createEmailLinkLifecycle, STEP_UP_SECONDS } from './identity/email-link/index.mjs';
import { ownerKeyNotice } from './identity/email-link/message.mjs';
import { createNativeAuth } from './accounts/native.mjs';
import { AuthError, deny } from './errors.mjs';
import { configure } from './config.mjs';
import { constantEqual } from './crypto.mjs';
import { normalizeEmail } from './policy.mjs';
import { requirePost, requireLoopback, readCookie, sessionCookie, securityHeaders } from './http.mjs';
import { AuthStore } from './accounts/store.mjs';
import { administration, displayName } from './accounts/admin.mjs';
import { emailAllowed, isActiveOperator, defaultRolePolicy } from './accounts/roles.mjs';
import { oaSessions, createOaAccounts } from './accounts/oa.mjs';
import { createAdmission, legacyAdmission } from './identity/admission.mjs';
import { createOidcProviders } from './identity/oidc/index.mjs';
import { businessOpen } from './accounts/business-open.mjs';
import { personProof } from './accounts/person-proof.mjs';
import { clearedOpenCookie } from './accounts/open-cookie.mjs';
import { ownerSignIn } from './accounts/owner-signin.mjs';
import { createOwnerKeyHandler } from './owner-key.mjs';
import { emailChange } from './accounts/email-change.mjs';
import { displayNameChange } from './accounts/display-name.mjs';
import { isLocalCli } from './local-cli.mjs';
import { devAdmitted } from './dev-admission.mjs';
import { oneClickAccounts } from './accounts/one-click.mjs';
import { delegatedAdministration } from './accounts/delegated.mjs';
import { ownerMailProof } from './mail-proof.mjs';
import { verifiedLinkMailbox } from './accounts/owner-mailbox.mjs';
import { demoEffectsEnabled } from '../demo/effects.mjs';

export { STEP_UP_ACTIONS, STEP_UP_SECONDS } from './identity/email-link/index.mjs';
export function createOperatorAuth(options) {
  const { db, config: input, mailSender, clientIp, rolePolicy = defaultRolePolicy, clock = Date.now, hooks = {}, fetch, waitUntil, accounts: nativeAccounts, proofs, deferredEmailSignIn } = options;
  const config = configure(input);
  if (typeof clientIp !== 'function') throw new AuthError('client_ip_required', 503);
  if (!hooks || typeof hooks !== 'object' || ['beforeMagicLink', 'afterConfirm', 'audit', 'mailReaches'].some(name => hooks[name] !== undefined && typeof hooks[name] !== 'function')) throw new AuthError('invalid_configuration', 503);
  if (options.companyName !== undefined && typeof options.companyName !== 'function') throw new AuthError('invalid_configuration', 503);
  const companyName = options.companyName ?? (options.businessSettings && (async () => (await options.businessSettings.publicBrand()).displayName));
  if (Object.hasOwn(options, 'accounts') || Object.hasOwn(options, 'proofs')) return createNativeAuth({ db, companyName, config, accounts: nativeAccounts, proofs, mailSender, clientIp, clock, hooks, fetch, waitUntil, businessSettings: options.businessSettings });
  const store = new AuthStore(db, config.ownerMailRestoreGenerationSql);
  const sessions = oaSessions({ config, store, clock, recordUse: options.scheduledPolicies !== undefined });
  const { hash, newSession, completed, authenticate } = sessions;
  const accounts = createOaAccounts({ config, store, clock, sessions, rolePolicy });
  const admission = createAdmission({ accounts, config, clock, hooks });
  const policyVersion = async () => (await store.first('SELECT generation FROM oa_auth_settings WHERE singleton=1'))?.generation ?? -1;
  const staticProviders = config.providers.length ? createOidcProviders({ admission, db, clientIp, clock, waitUntil, policyVersion, enabled: () => accounts.identityEnabled(), ...(fetch ? { fetch } : {}),
    config: { origin: config.origin, local: config.local, transactionSecret: config.OIDC_TRANSACTION_SECRET, providers: config.providers, signInPath: config.branding.signInPath,
      timeoutMs: config.identityTimeoutMs, startLimit: config.identityStartLimit } }) : null;
  const providers = linkedProviders({ db, config, admission, clientIp, clock, waitUntil, fetch, staticProviders, policyVersion, enabled: () => accounts.identityEnabled() });
  // A domain's required provider refuses the email link and every other
  // non-provider route; owners are exempt.
  async function requireRoute(operator) {
    if (operator.role === 'owner' && operator.status === 'active') return;
    if (await accounts.requiredProvider(operator.email)) deny('provider_required');
  }
  async function authorizedLink(request, digest) {
    const link = await store.preview(digest, clock());
    if (!link || !emailAllowed(link.email, config.allowList)) return null;
    if (link.dev && !await devAdmitted(request)) return null;
    if (link.kind !== 'invite') return { link };
    const issuer = await store.operator(link.issuerId);
    if (!isActiveOperator(issuer, config.allowList) || issuer.version !== link.issuerVersion
      || !await rolePolicy({ actor: issuer, action: 'operators:invite', role: link.role })) return null;
    return { link, issuer };
  }
  const email = createEmailLinkLifecycle({ config, companyName, clock, waitUntil, mailSender, clientIp, hash, hooks: { beforeMagicLink: hooks.beforeMagicLink }, afterConfirm: admission.afterConfirm,
    deferred: deferredEmailSignIn && {
      issue: input => deferredEmailSignIn.issue(input),
      revoke: digest => deferredEmailSignIn.revoke(digest),
      preview: (digest, now) => deferredEmailSignIn.preview(digest, now),
      async consume(digest, email, now) {
        const { token, ...record } = await newSession();
        const proof = await deferredEmailSignIn.consume(digest, email, now, record);
        return proof && completed({ token }, await store.session(record.hash, now), proof.returnTo);
      },
    },
    persistence: {
      authenticate, requiredProvider: value => accounts.requiredProvider(value),
      limits: (...args) => store.limits(...args), owner: () => accounts.owner(), byEmail: value => store.byEmail(value), token: value => store.token(value), ownerToken: value => store.token(value, undefined, true),
      authorizedLink, stepUpPreview: (...args) => store.stepUpPreview(...args), consumeStepUp: (...args) => store.consumeStepUp(...args),
      confirmEmail: (...args) => addresses.confirmEmail(...args),
      stepUpChallenge: (...args) => store.stepUpChallenge(...args), steppedUp: (...args) => store.steppedUp(...args),
      revokeLink: (id, now) => store.run('UPDATE oa_tokens SET revoked_at=? WHERE id=?', [now, id]),
      revokeStepUp: id => store.run('UPDATE oa_step_up_challenges SET expires_at=0 WHERE id=?', [id]),
      async consumeLink({ digest, approval, now, mailed }) {
        const { link } = approval;
        await requireRoute({ email: link.email, role: link.role, status: link.kind === 'invite' ? 'invited' : 'active' });
        const session = await newSession('native', mailed ? link.operatorId : undefined);
        const verifiedOwnerEmail = verifiedLinkMailbox(config, link, link.role === 'owner');
        const record = await store.consume(digest, now, session, config.allowList, approval.issuer, null, verifiedOwnerEmail);
        return completed(session, record, record?.returnTo);
      },
    } });
  const { limit, newToken, sendLink, notify, requireFreshProof } = email;
  // Development mail is recorded and reaches no one; a seed says through its hook where its own mail stops.
  const mailReaches = async address => Boolean(mailSender && config.MAIL_FROM) && !config.local && !demoEffectsEnabled()
    && await hooks.mailReaches?.({ email: address }) !== false;
  const addresses = emailChange({ config, store, clock, authenticate, requireFreshProof, limit, newToken, sendLink, notify, waitUntil, mailReaches });
  const provesPerson = personProof({ store, sessions, businessOpenProof: options.businessOpenProof });
  async function freshProof(request) {
    const actor = await authenticate(request);
    if (!actor) return false;
    try { await requireFreshProof(actor); return true; }
    catch (error) { if (error instanceof AuthError && error.code === 'step_up_required') return false; throw error; }
  }
  const adminContext = { config, store, clock, authorize: rolePolicy, authenticate, newToken, sendLink, limit, requireFreshProof, provesPerson, providers, accounts, audit: hooks.audit };
  const { prepareInvitation: _prepareInvitation, ...admin } = administration(adminContext);
  const external = legacyAdmission({ admission, config });
  const owners = ownerSignIn({ config, store, clock, sessions, limit });
  // The owner key mints the same one-time grant and completes it here in one step.
  const ownerKey = createOwnerKeyHandler({ db, config, clock,
    async owner(request) { const actor = await authenticate(request); return actor?.operator.role === 'owner' && actor.operator.status === 'active' ? actor.operator.id : null; },
    freshProof,
    mailedProof: Boolean(mailSender && config.MAIL_FROM),
    record: ({ id, action, now }) => store.statement('INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) SELECT ?,operator_id,?,id,? FROM oa_owner_signins WHERE id=?', [crypto.randomUUID(), action, now, id]),
    async made({ operatorId, id, replaced, at }) {
      const operator = await store.operator(operatorId);
      const sent = operator && notify(operator.email, id, ownerKeyNotice(config, { replaced, at }));
      if (sent && waitUntil) waitUntil(sent); else await sent;
    },
    async signIn(request, token) {
      const value = await owners.confirmOwnerSignIn(request, { token });
      return new Response(null, { status: 303, headers: { ...securityHeaders(), 'Set-Cookie': value.cookie, Location: value.returnTo } });
    } });
  return Object.freeze({
    ...admin,
    ownerMailProof: ownerMailProof({ config, store, clock, mailSender: options.mailProofSender ?? mailSender, deployment: options.mailProofDeployment }),
    delegatedAdministration: input => delegatedAdministration(adminContext, input),
    businessTeam: businessTeam(adminContext),
    ...businessSettingsControls({ businessSettings: options.businessSettings, config, accounts, authenticate, requireFreshProof, store, clock }),
    ...(options.scheduledPolicies ? { scheduledPolicies: scheduledPolicies({ definitions: options.scheduledPolicies, store, config, clock, authenticate, requireFreshProof, rolePolicy }) } : {}),
    ...providerControl({ store, accounts, authenticate, config, clock }),
    ...fencedCredentials({store,authenticate,requireFreshProof,config,clock,hash}),
    ...owners,
    businessOpen: businessOpen({ config, store, clock, sessions, limit, businessOpenProof: options.businessOpenProof }),
    provesPerson,
    /** The one question before a session takes the whole backup or makes something that outlives it: a fresh proof, or a
     * sign-in in the last ten minutes that showed the person, such as an Open their Business signed. A person no mail
     * reaches has no such proof to give and is not asked for one. */
    async provenWhereMailReaches(request) {
      const actor = await authenticate(request);
      if (!actor) return false;
      return await freshProof(request) || actor.createdAt >= clock() - STEP_UP_SECONDS * 1000 && await provesPerson(request)
        || !await mailReaches(actor.operator.email);
    },
    ownerKey,
    changeEmail: addresses.changeEmail, decideEmail: addresses.decideEmail,
    ...displayNameChange({ config, store, clock, authenticate }),
    presentation: config.branding,
    oneClick: oneClickAccounts({ config, store, clock, sessions, authorizedLink, requireRoute, afterConfirm: admission.afterConfirm }),
    emailSignInAvailable: Boolean(mailSender),
    /** Identity providers (null when none is configured): routes, the sign-in page's list and owner actions. */
    providers,
    /** The admission identity methods use: a verified principal in, a session out. */
    admission,
    /** Base's accounts adapter over the oa_ store. */
    accounts,
    async authorizeDependencySetup(request, { token }) {
      requirePost(request, config);
      if (!await isLocalCli(request, config) && (!config.SETUP_TOKEN || typeof token !== 'string' || token.length > 1024 || !constantEqual(await hash('setup', token), await hash('setup', config.SETUP_TOKEN)))) deny('invalid_setup_token',403);
      if (await accounts.owner()) deny('already_initialized',409);
      return true;
    },
    async completeLocalSetup(request) {
      requirePost(request, config);
      if (!await isLocalCli(request, config) || !await accounts.owner()) deny('owner_required',403);
      await store.run('UPDATE oa_auth_settings SET first_setup=0 WHERE singleton=1');
      return {complete:true};
    },
    async getSession(request) {
      const value = await authenticate(request);
      if (!value) return null;
      const { hash: _, ...session } = value;
      return session;
    },
    async bootstrap(request, { token, displayName: name, returnTo }) {
      requirePost(request, config);
      await limit(request, config.OWNER_EMAIL, 'bootstrap');
      if (!config.SETUP_TOKEN || typeof token !== 'string' || token.length > 1024 || !constantEqual(await hash('setup', token), await hash('setup', config.SETUP_TOKEN))) deny('invalid_setup_token', 403);
      if (!emailAllowed(config.OWNER_EMAIL, config.allowList)) deny('email_not_allowed');
      const session = await newSession();
      const record = await store.bootstrap({ id: crypto.randomUUID(), email: config.OWNER_EMAIL, displayName: displayName(name), now: clock(), session });
      if (!record) deny('already_initialized', 409);
      return completed(session, record, returnTo);
    },
    requestMagicLink: email.requestMagicLink, requestOwnerMagicLink: email.requestOwnerMagicLink,
    previewLink: email.previewLink,
    confirmLink: email.confirmLink,
    async expireLimits() {
      await store.expireLimits(clock(), config.limitWindowSeconds * 1000);
    },
    async signOut(request) {
      requirePost(request, config);
      const token = readCookie(request, config);
      if (token) await store.run('UPDATE oa_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE token_hash=?', [clock(), await hash('session', token)]);
      return { cookie: sessionCookie('', config, 0), ...(config.secure ? { proofCookie: clearedOpenCookie } : {}) };
    },
    async issueReviewSession(request, { returnTo } = {}) {
      // Evaluate Host before flags so every non-loopback attempt is 403.
      requireLoopback(request);
      requirePost(request, config);
      if (config.review?.enabled !== true) deny('review_disabled', 403);
      const email = normalizeEmail(config.review.operatorEmail);
      await limit(request, email, 'review');
      const operator = await store.byEmail(email);
      if (!isActiveOperator(operator, config.allowList)) deny();
      await requireRoute(operator);
      const session = await newSession('review');
      const record = await store.issue({ operatorId: operator.id, expectedVersion: operator.version, session, now: clock(), kind: 'review' });
      return completed(session, record, returnTo);
    },
    ...external,
    // Compatibility seam for an edition's real credential verifier. Never expose
    // this method as an HTTP endpoint accepting an unverified operator ID. A
    // provider binding revokes the operator's password: it no longer admits.
    async admitVerifiedPassword(request, operatorId, { returnTo } = {}) {
      requirePost(request, config);
      const operator = await store.operator(operatorId);
      if (!isActiveOperator(operator, config.allowList)) deny();
      await requireRoute(operator);
      if (await store.hasBinding(operator.id)) deny('password_revoked');
      const session = await newSession('password', operator.id);
      const record = await store.issue({ operatorId, expectedVersion: operator.version, session, now: clock(), kind: 'password' });
      return completed(session, record, returnTo);
    },
    requestStepUp: email.requestStepUp,
    requireStepUp: email.requireStepUp,
  });
}
