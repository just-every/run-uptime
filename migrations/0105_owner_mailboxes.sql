-- A verified mailbox belongs to this installation's original active owner.
-- Existing installations record proof on the next verified sign-in.
CREATE TABLE oa_owner_mailboxes (
 operator_id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
 operator_version INTEGER NOT NULL,
 email TEXT NOT NULL
);
CREATE TRIGGER oa_owner_mailbox_address_changed AFTER UPDATE OF email ON oa_operators
 WHEN NEW.email<>OLD.email
 BEGIN DELETE FROM oa_owner_mailboxes WHERE operator_id=NEW.id; END;
CREATE VIEW oa_mail_proof_owner AS
 SELECT o.id,o.version,o.email FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
 WHERE o.role='owner' AND o.status='active';
