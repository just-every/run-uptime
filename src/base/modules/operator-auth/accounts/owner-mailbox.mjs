// Used inside the transaction that issues the session from a verified address.
// The bootstrap record, active role, operator revision and mailbox must all
// agree at the write, even if the account changed during provider verification.
export async function recordOwnerMailbox(store, sessionId, email) {
  if (!email || !await store.first("SELECT 1 FROM sqlite_master WHERE type='table' AND name='oa_owner_mailboxes'")) return [];
  return [[`INSERT INTO oa_owner_mailboxes(operator_id,operator_version,email)
    SELECT o.id,o.version,o.email FROM oa_sessions s
    JOIN oa_mail_proof_owner o ON o.id=s.operator_id AND o.version=s.operator_version
    WHERE s.id=? AND o.email=?
    ON CONFLICT(operator_id) DO UPDATE SET operator_version=excluded.operator_version,email=excluded.email`, [sessionId, email]]];
}
