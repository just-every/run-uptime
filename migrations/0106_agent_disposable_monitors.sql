-- Only an explicit disposable creation inserts a row. Ordinary monitors, including
-- monitors already present on upgrade or restored from an archive, have no grant.
CREATE TABLE uptime_agent_disposable_monitors (
 monitor_id TEXT PRIMARY KEY REFERENCES monitors(id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL REFERENCES oa_operators(id) ON DELETE CASCADE,
 creator_binding TEXT NOT NULL
);

-- Once the monitor is gone, the original creator can still read the receipt
-- under current policy. This witness cannot authorize a monitor mutation.
CREATE TABLE uptime_agent_disposable_receipts (
 receipt_id TEXT PRIMARY KEY REFERENCES uptime_erasure_receipts(id) ON DELETE CASCADE,
 operator_id TEXT NOT NULL REFERENCES oa_operators(id) ON DELETE CASCADE,
 replay_binding TEXT NOT NULL UNIQUE
);
