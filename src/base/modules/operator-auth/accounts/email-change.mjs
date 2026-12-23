// A signed-in operator changes their own sign-in email. It needs a fresh proof of
// the person (a step-up, the email-link sign-in that opened this session, or a
// `rer signin` owner link) and a proof of the new address: it counts only once the
// link sent to it is opened in the session that asked. Until then nothing changes,
// and the answer is the same whether or not another operator holds the address.
//
// Where no mail reaches the new address, an owner decides it: their own at once,
// another person's through decideEmail. Every change is fenced to the session and
// the operator version it was asked at. Links already sent to the old address stop
// working; sessions and bindings stay.
import { AuthError, deny } from '../errors.mjs';
import { requirePost } from '../http.mjs';
import { normalizeEmail } from '../policy.mjs';
import { emailAllowed } from './roles.mjs';
import { EMAIL_CONFIRM } from './store.mjs';
import { emailNotice } from '../identity/email-link/message.mjs';

export function emailChange({ config, store, clock, authenticate, requireFreshProof, limit, newToken, sendLink, notify, waitUntil, mailReaches }) {
  // One transaction: the address, the links to the old one, the audit entry and the end of every pending change.
  async function write(actor, target, email, { action, pending = { sql: '1', args: [] } }) {
    const now = clock(), fence = store.actorFence(actor, now);
    const holds = 'EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND email=?)';
    let changed;
    try {
      [changed] = await store.batch([
        [`UPDATE oa_operators SET email=? WHERE id=? AND version=? AND email=? AND ${fence.sql} AND ${pending.sql} RETURNING id`,
          [email, target.id, target.version, target.email, ...fence.args, ...pending.args]],
        [`INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) SELECT ?,?,?,?,? WHERE changes()>0`,
          [crypto.randomUUID(), actor.operator.id, action, JSON.stringify({ operatorId: target.id }), now]],
        [`UPDATE oa_tokens SET revoked_at=? WHERE operator_id=? AND consumed_at IS NULL AND revoked_at IS NULL AND ${holds}`, [now, target.id, target.id, email]],
        [`DELETE FROM oa_step_up_challenges WHERE operator_id=? AND action='${EMAIL_CONFIRM}' AND ${holds}`, [target.id, target.id, email]],
      ]);
    } catch (error) { if (/UNIQUE/.test(String(error))) deny('email_in_use', 409); throw error; }
    if (!changed.results.some(row => row.id === target.id)) deny('authority_changed', 409);
    if (await mailReaches(target.email)) {
      const told = notify(target.email, crypto.randomUUID(), emailNotice(config, now));
      if (waitUntil) waitUntil(told); else await told;
    }
    return store.operator(target.id);
  }
  return {
    async changeEmail(request, input) {
      requirePost(request, config);
      const actor = await authenticate(request);
      if (!actor) deny('unauthenticated', 401);
      const email = normalizeEmail(input?.email), owner = actor.operator.role === 'owner';
      if (!emailAllowed(email, config.allowList)) deny('email_not_allowed');
      const reaches = await mailReaches(email);
      // Said before a proof is asked for: a person no mail reaches has no way to give one.
      if (!reaches && !owner) deny('owner_decides_email');
      await requireFreshProof(actor);
      if (email === actor.operator.email) return store.operator(actor.operator.id);
      if (reaches) {
        await limit(request, actor.operator.id, 'email-change');
        const token = await newToken('email', '/app');
        if (!await store.stepUpChallenge({ id: token.id, hash: token.hash, action: EMAIL_CONFIRM, returnTo: email, now: clock(), expiresAt: token.expiresAt }, actor)) deny('authority_changed', 409);
        try {
          await sendLink(email, token, () => store.run('DELETE FROM oa_step_up_challenges WHERE id=?', [token.id]));
          return { status: 'confirm_sent' };
        } catch (error) {
          // An owner corrects their own address while the mail itself does not work yet.
          if (!owner || !(error instanceof AuthError) || error.code !== 'mail_unavailable') throw error;
        }
      }
      return write(actor, actor.operator, email, { action: 'operators:email-decided' });
    },
    /** The mailed link, confirmed in the session that asked: { returnTo }, or null when it is no pending change of this session. */
    async confirmEmail(digest, actor) {
      const pending = `token_hash=? AND action='${EMAIL_CONFIRM}' AND session_id=? AND operator_id=? AND operator_version=? AND expires_at>?`;
      const args = [digest, actor.id, actor.operator.id, actor.operator.version, clock()];
      const row = await store.first(`SELECT return_to AS email FROM oa_step_up_challenges WHERE ${pending}`, args);
      if (!row) return null;
      if (!emailAllowed(row.email, config.allowList)) deny('email_not_allowed');
      await write(actor, actor.operator, row.email, { action: 'operators:email-confirmed',
        pending: { sql: `EXISTS(SELECT 1 FROM oa_step_up_challenges WHERE ${pending})`, args } });
      return { returnTo: '/app' };
    },
    /** Where no mail reaches the address, an owner decides another person's sign-in address after a fresh proof. */
    async decideEmail(request, input) {
      requirePost(request, config);
      const actor = await authenticate(request);
      if (!actor) deny('unauthenticated', 401);
      if (actor.operator.role !== 'owner') deny('owner_required');
      const email = normalizeEmail(input?.email);
      if (!emailAllowed(email, config.allowList)) deny('email_not_allowed');
      const target = typeof input?.operatorId === 'string' ? await store.operator(input.operatorId) : null;
      if (!target) deny('operator_not_found', 404);
      // An owner's address is only ever their own to change; someone not yet in is invited at the right address instead.
      if (target.role === 'owner' || target.status !== 'active') deny('own_email_only', 409);
      if (await mailReaches(email)) deny('confirm_by_mail', 409);
      await requireFreshProof(actor);
      return email === target.email ? target : write(actor, target, email, { action: 'operators:email-decided' });
    },
  };
}
