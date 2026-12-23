// Sign-in leaves a row behind for every session, link and provider round trip. A scheduled caller removes those that
// ended long ago. What is never touched: people, bootstrap, invitation cancellations, the owner's own key, the audit
// record, the ledger of provider sign-outs, and the invitation of somebody who has not joined yet.
const KEPT = 30 * 86400000;
const AT_ONCE = 5000;

// Sessions name the link that made them, so they go first and take the provider rows about them along.
const ended = (now, before) => [
  ['oa_oidc_transactions', `expires_at<${now}`],
  ['oa_oidc_limits', `expires_at<${now}`],
  ['oa_sessions', `MIN(expires_at,COALESCE(revoked_at,expires_at))<${before}`],
  ['oa_provider_sessions', 'NOT EXISTS(SELECT 1 FROM oa_sessions s WHERE s.id=session_id)'],
  ['oa_provider_session_pins', 'NOT EXISTS(SELECT 1 FROM oa_sessions s WHERE s.id=session_id)'],
  ['oa_step_up_challenges', `expires_at<${before}`],
  ['oa_tokens', `expires_at<${before} AND NOT EXISTS(SELECT 1 FROM oa_sessions s WHERE s.source_token_id=oa_tokens.id)
    AND NOT (kind='invite' AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=operator_id AND o.status='invited'))`],
  ['oa_owner_signins', `expires_at<${before} AND id NOT LIKE 'owner-key:%'`],
  ['oa_business_opens', `expires_at<${before}`],
  ['oa_credentials', `expires_at<${before}`],
];

/** Removes sign-in rows that ended over 30 days ago, and provider round trips once they expire. Safe to repeat. */
export async function expireSignInRows(db, clock = Date.now) {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,3)='oa_'").all();
  const tables = new Set(results.map(row => row.name)), now = Math.trunc(clock());
  if (!Number.isSafeInteger(now)) throw new TypeError('expireSignInRows needs a clock');
  const statements = ended(now, now - KEPT).filter(([table]) => tables.has(table))
    .map(([table, condition]) => db.prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${condition} LIMIT ${AT_ONCE})`));
  if (statements.length) await db.batch(statements);
}
