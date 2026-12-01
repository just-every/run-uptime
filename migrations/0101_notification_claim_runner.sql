-- A private runner's notification claim is bound to the runner that took it:
-- only that runner reads the claim's lease and drill content or records its
-- outcome. Hosted claims and existing rows keep NULL. No row is rewritten.
ALTER TABLE notification_claim_custody ADD COLUMN runner_id TEXT;
