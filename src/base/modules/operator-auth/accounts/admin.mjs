import { auditMutation, operatorWitness } from './audit.mjs';
import { auditInsert, removal, removedBy, writeOperatorStatus } from './status.mjs';
import { AuthError, deny } from '../errors.mjs';
import { normalizeEmail, safeReturnTo } from '../policy.mjs';
import { requirePost } from '../http.mjs';
import { devAdmitted } from '../dev-admission.mjs';
import { oneClickHref } from './one-click.mjs';
import { operatorColumns } from './store.mjs';
import { DEFAULT_ROLES, emailAllowed } from './roles.mjs';
import { linkUrl } from '../identity/email-link/message.mjs';
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
export function administration(context) {
  const { config, store, clock, authorize, authenticate, newToken, sendLink, limit, requireFreshProof, provesPerson, providers, audit } = context;
  async function actorFor(request, action, target, role, mutation = true) {
    if (mutation) requirePost(request, config);
    const actor = await authenticate(request);
    if (!actor) deny('unauthenticated', 401);
    if (!await authorize({ actor: actor.operator, action, target, role })) deny();
    // Every administrative owner-authority write passes this shared guard,
    // including pending grants and removal by invitation cancellation.
    const unchanged = (action === 'operators:role' && role === target?.role)
      || (action === 'operators:deactivate' && target?.status === 'inactive')
      || (action === 'operators:reactivate' && target?.status === 'active');
    if (mutation && action.startsWith('operators:')
      && !unchanged
      && (role === 'owner' || target?.role === 'owner')) await requireFreshProof(actor);
    return actor;
  }
  function providerAudit(actor) {
    if (!audit) return undefined;
    const now = clock();
    return { audit, actorId: actor.operator.id, fence: store.actorFence(actor, now), now };
  }
  async function targetFor(id) {
    const target = typeof id === 'string' ? await store.operator(id) : null;
    if (!target) deny('operator_not_found', 404);
    return target;
  }
  async function prepareInvitation(request, input, snapshot) {
      const role = input.role ?? 'member';
      if (!DEFAULT_ROLES.includes(role)) throw new AuthError('invalid_role');
      const actor = await actorFor(request, 'operators:invite', undefined, role);
      const email = normalizeEmail(input.email);
      // A trusted server batch supplies its read snapshot; browser requests
      // retain the per-IP and mailbox invitation limits.
      if (!snapshot) await limit(request, email, 'invite');
      if (!emailAllowed(email, config.allowList)) deny('email_not_allowed');
      const existing = snapshot ? snapshot.operator : await store.byEmail(email);
      const reinviting = existing?.status === 'inactive' && !!await store.cancellation(existing.id);
      if (existing && (existing.role !== role || (!reinviting && existing.status !== 'invited'))) deny('invitation_conflict', 409);
      if (reinviting && actor.operator.role !== 'owner' && await removedBy(store, existing.id) === 'owner') deny('owner_restores_access', 403);
      const now = clock();
      const operatorId = existing?.id ?? crypto.randomUUID();
      const token = await newToken('invite', safeReturnTo(input.returnTo), operatorId);
      const mutation = { operatorId, expectedVersion: existing?.version ?? 1, reinviting, email, displayName: displayName(input.displayName), role, token, now };
      return { mutation, actor, ...await store.prepareInvitation(mutation, actor, audit), async afterCommit(revoke) {
        const issued = await store.first('SELECT id FROM oa_tokens WHERE id=? AND revoked_at IS NULL AND consumed_at IS NULL', [token.id]);
        // Only a signed-in person's own press names them. A synchronised team or an agent acts under somebody's authority, not as them.
        if (issued) return sendLink(email, actor.id ? { ...token, inviter: actor.operator } : token, revoke);
      } };
  }
  return {
    prepareInvitation,
    async invite(request, input) {
      const plan = await prepareInvitation(request, input);
      const created = await store.invite(plan.mutation, plan.actor, plan);
      if (!created) deny('invitation_conflict', 409);
      // When the mail cannot reach the invitee (no provider, a refusal, or a relay that mails only the owner), an owner
      // who made the invitation keeps its link live and is handed it: the same single-use link, with the same expiry,
      // the mail would have carried. It is returned once, to this owner, and never logged. Anyone else's failed send
      // still revokes it and answers mail_unavailable.
      const owner = plan.actor.operator.role === 'owner';
      let delivered;
      try { delivered = await plan.afterCommit(owner ? async () => {} : undefined); }
      catch (error) {
        if (!owner || !(error instanceof AuthError) || error.code !== 'mail_unavailable') throw error;
        let { token } = plan.mutation;
        // An owner who shows they are there vouches for who gets the link. From any other owner session it signs the
        // person in and shows nothing more, so its token is changed for one that makes no such claim.
        if (!await provesPerson(request)) {
          token = { ...await newToken('invite', token.returnTo), id: token.id, expiresAt: token.expiresAt };
          await store.run('UPDATE oa_tokens SET token_hash=? WHERE id=? AND consumed_at IS NULL AND revoked_at IS NULL', [token.hash, token.id]);
        }
        return { status: 'accepted', delivery: 'failed', inviteUrl: linkUrl(config.origin, token), expiresAt: token.expiresAt };
      }
      if (delivered === 'accepted' || delivered === 'uncertain') return { status: 'accepted' };
      // A development provider takes the message and sends nothing. Say so; the
      // key-gated local owner who made the invitation also gets the way to open it.
      const link = config.local && plan.actor.operator.role === 'owner' && await devAdmitted(request);
      return { status: 'accepted', delivery: 'none', ...(link ? { signInUrl: oneClickHref(plan.mutation.email, plan.mutation.token.returnTo) } : {}) };
    },
    async listOperators(request) {
      const actor = await actorFor(request, 'operators:list', undefined, undefined, false);
      const fence = store.actorFence(actor, clock());
      // needsInvite: inactive behind an invitation-cancellation marker (a cancelled
      // invitation, or staff held by an archive restore). Reactivate refuses them;
      // only the normal invite, accepted, lets them sign in again.
      const rows = await store.statement(`SELECT ${operatorColumns}, status='inactive' AND EXISTS(SELECT 1 FROM oa_invitation_cancellations c WHERE c.operator_id=oa_operators.id) AS needsInvite
        FROM oa_operators WHERE ${fence.sql} ORDER BY created_at,id`, fence.args).all();
      return rows.results.map(row => ({ ...row, needsInvite: !!row.needsInvite }));
    },
    async cancelInvitation(request, operatorId) {
      const target = await targetFor(operatorId);
      const actor = await actorFor(request, 'operators:deactivate', target);
      if (target.status !== 'invited') deny('invitation_conflict', 409);
      const now = clock();
      const fence = store.actorFence(actor, now);
      // The guarded write and version trigger are one transaction: cancellation
      // invalidates every outstanding link and cannot deactivate a raced join.
      // Read the ledger to fail closed if its migration is missing. A previous
      // cancellation remains guarded throughout reinvitation; cancelling again
      // refreshes that marker through the existing database trigger.
      await store.cancellation(target.id);
      const [result] = await auditMutation(store, { audit,
        event: { action: 'operators.cancel-invite', actorId: actor.operator.id, subjectId: target.id, detail: 'inactive', now },
        before: { sql: `${fence.sql} AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='invited' AND version=?)`, args: [...fence.args, target.id, target.version] },
        after: operatorWitness(target, 'status', 'inactive'),
        statements: [[`UPDATE oa_operators SET status='inactive' WHERE id=? AND status='invited' AND version=? AND ${fence.sql}`, [target.id, target.version, ...fence.args]],
          auditInsert(removal(actor, target.id), now)],
      });
      if (result.meta.changes < 1) deny('authority_changed', 409);
      return store.operator(target.id);
    },
    async setOperatorStatus(request, operatorId, status) {
      if (status !== 'active' && status !== 'inactive') throw new AuthError('invalid_status');
      const target = await targetFor(operatorId);
      const actor = await actorFor(request, status === 'active' ? 'operators:reactivate' : 'operators:deactivate', target);
      if (target.status === 'invited') deny('invitation_required', 409);
      const owner = actor.operator.role === 'owner';
      if (status === 'active' && target.status === 'inactive' && !owner) {
        const by = await removedBy(store, target.id);
        // Without a record an account that waits for its invitation answers that instead.
        if (by === 'owner' || by === undefined && !await store.cancellation(target.id)) deny('owner_restores_access', 403);
      }
      // Repeating a removal changes who may undo it only when an owner repeats it.
      const record = status === 'inactive' && (owner || target.status !== status) ? removal(actor, target.id) : undefined;
      return writeOperatorStatus(store, actor, target, status, clock(), record, audit);
    },
    async setRole(request, operatorId, role) {
      if (!DEFAULT_ROLES.includes(role)) throw new AuthError('invalid_role');
      const target = await targetFor(operatorId);
      const actor = await actorFor(request, 'operators:role', target, role);
      const now = clock();
      const fence = store.actorFence(actor, now);
      try {
        const [result] = await auditMutation(store, { audit: target.role === role ? undefined : audit,
          event: { action: 'operators.role', actorId: actor.operator.id, subjectId: target.id, detail: role, now },
          before: { sql: `${fence.sql} AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND version=?)`, args: [...fence.args, target.id, target.version] },
          after: operatorWitness(target, 'role', role),
          statements: [[`UPDATE oa_operators SET role=? WHERE id=? AND version=? AND ${fence.sql}`, [role, target.id, target.version, ...fence.args]]],
        });
        if (result.meta.changes < 1) deny('authority_changed', 409);
      } catch (e) { if (String(e).includes('last_owner')) deny('last_owner', 409); throw e; }
      return store.operator(target.id);
    },
    async listSessions(request, operatorId) {
      const current = await authenticate(request);
      if (!current) deny('unauthenticated', 401);
      const target = await targetFor(operatorId ?? current.operator.id);
      const actor = await actorFor(request, 'sessions:list', target, undefined, false);
      const now = clock();
      const fence = store.actorFence(actor, now);
      const rows = await store.statement(`SELECT s.id,s.kind,s.created_at AS createdAt,s.expires_at AS expiresAt,
        CASE WHEN s.revoked_at IS NOT NULL OR s.operator_version!=o.version OR o.status!='active' OR s.expires_at<=? THEN 0 ELSE 1 END AS active
        FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id WHERE s.operator_id=? AND o.version=? AND ${fence.sql} ORDER BY s.created_at DESC,s.id`, [now, target.id, target.version, ...fence.args]).all();
      return rows.results.map((r) => ({ ...r, active: !!r.active }));
    },
    async revokeSession(request, sessionId) {
      const row = await store.first('SELECT operator_id AS operatorId,revoked_at AS revokedAt FROM oa_sessions WHERE id=?', [sessionId]);
      if (!row) deny('session_not_found', 404);
      const target = await targetFor(row.operatorId);
      const actor = await actorFor(request, 'sessions:revoke', target);
      const now = clock();
      const fence = store.actorFence(actor, now);
      const [result] = await auditMutation(store, { audit: row.revokedAt === null ? audit : undefined,
        event: { action: 'sessions.revoke', actorId: actor.operator.id, subjectId: target.id, detail: null, now },
        before: { sql: `${fence.sql} AND EXISTS(SELECT 1 FROM oa_sessions s JOIN oa_operators o ON o.id=s.operator_id WHERE s.id=? AND s.revoked_at IS NULL AND o.id=? AND o.version=?)`, args: [...fence.args, sessionId, target.id, target.version] },
        after: { sql: 'EXISTS(SELECT 1 FROM oa_sessions WHERE id=? AND revoked_at=?)', args: [sessionId, now] },
        statements: [[`UPDATE oa_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND version=?) AND ${fence.sql}${audit && row.revokedAt === null ? ' RETURNING id' : ''}`, [now, sessionId, target.id, target.version, ...fence.args]]],
      });
      if (result.meta.changes < 1) deny('authority_changed', 409);
    },
    async listDomainRules(request) {
      await actorFor(request, 'domains:manage', undefined, undefined, false);
      return store.domainRules();
    },
    // An owner requires a provider for an email domain, or lifts the rule (provider null).
    async setDomainRule(request, input) {
      const actor = await actorFor(request, 'domains:manage');
      const domain = typeof input?.domain === 'string' ? input.domain.trim().toLowerCase() : '';
      if (!DOMAIN.test(domain)) throw new AuthError('invalid_domain');
      const providerId = input.provider ?? null;
      if (providerId !== null && !providers?.ids.includes(providerId)) throw new AuthError('unknown_provider');
      await requireFreshProof(actor);
      await store.setDomainRule({ domain, providerId, now: clock() }, actor, audit);
      return store.domainRules();
    },
    async listProviders(request) {
      await actorFor(request, 'providers:manage', undefined, undefined, false);
      return providers ? providers.links() : [];
    },
    async unlinkProvider(request, input) {
      const actor = await actorFor(request, 'providers:manage');
      if (!providers?.ids.includes(input?.provider)) throw new AuthError('unknown_provider');
      await requireFreshProof(actor);
      await providers.unlink(input.provider, providerAudit(actor));
      // A rule naming a provider that is gone would lock its domain out.
      if (!audit) await store.liftDomainRules(input.provider);
      return providers.links();
    },
    async relinkProvider(request, input) {
      const actor = await actorFor(request, 'providers:manage');
      if (!providers?.ids.includes(input?.provider)) throw new AuthError('unknown_provider');
      await requireFreshProof(actor);
      await providers.relink(input.provider, providerAudit(actor));
      return providers.links();
    },
  };
}
export function displayName(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120 || /[\x00-\x1f]/.test(value)) throw new AuthError('invalid_display_name');
  return value.trim();
}
