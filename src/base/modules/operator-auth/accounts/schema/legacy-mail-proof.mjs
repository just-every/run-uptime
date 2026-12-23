// Render an additive adoption migration. SQLite foreign keys and AFTER triggers
// require the real accounts table, even when oa_operators is a read-only view.
import { readFileSync } from 'node:fs';
const [accounts, ...extra] = process.argv.slice(2);
if (!accounts || extra.length || !/^[a-z][a-z0-9_]*$/.test(accounts)) {
 throw new Error('Usage: node legacy-mail-proof.mjs ACCOUNTS_TABLE');
}
// Use the same empty installation grant ledger as the signed IdP claim handler.
const grants = readFileSync(new URL('../../../owner-claim/schema/idp.sql', import.meta.url), 'utf8');
const authority = readFileSync(new URL('./local-mail-authority.sql', import.meta.url), 'utf8');
process.stdout.write(`-- Replay reservations shared with Base operator-auth.
CREATE TABLE IF NOT EXISTS oa_limits (
 key TEXT PRIMARY KEY, window INTEGER NOT NULL, count INTEGER NOT NULL
);
-- Written only when a verified sign-in commits for the claimed active owner.
CREATE TABLE IF NOT EXISTS oa_owner_mailboxes (
 operator_id TEXT PRIMARY KEY REFERENCES "${accounts}"(id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL, email TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS oa_owner_mailbox_address_changed AFTER UPDATE OF email ON "${accounts}"
 WHEN NEW.email IS NOT OLD.email
 BEGIN DELETE FROM oa_owner_mailboxes WHERE operator_id=NEW.id; END;
CREATE VIEW IF NOT EXISTS oa_mail_proof_owner AS
 SELECT o.id,o.version,o.email FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
 WHERE o.role='owner' AND o.status='active';
${grants}${authority}`);
