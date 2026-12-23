-- Installation-local proof of the current owner mailbox. Never backfill
-- this table from a consumed claim or grant ledger. Apply after owner-mailboxes.
CREATE TABLE IF NOT EXISTS oa_local_mail_authority (
 operator_id TEXT PRIMARY KEY REFERENCES oa_owner_mailboxes(operator_id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL
);
