-- Installation-local, short-lived authorizations, never owner sign-in links.
-- Older erasure plans reject new FK dependents even when empty. Check the
-- owner in the redemption transaction and forget grants on owner deletion.
CREATE TABLE IF NOT EXISTS oa_business_opens (
 id TEXT PRIMARY KEY NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 operator_id TEXT NOT NULL, operator_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER,
 issuer_origin TEXT NOT NULL, tool_origin TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oa_business_opens_operator ON oa_business_opens(operator_id);
CREATE TRIGGER IF NOT EXISTS oa_forget_business_opens AFTER DELETE ON oa_operators
 BEGIN DELETE FROM oa_business_opens WHERE operator_id=OLD.id; END;
