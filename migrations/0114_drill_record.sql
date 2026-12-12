-- Private, creator-bound history. The portable erasure receipt stays count-only.
-- Removing the sponsor cascades to the local receipt and this record.
ALTER TABLE uptime_agent_disposable_receipts ADD COLUMN drill_record TEXT;
