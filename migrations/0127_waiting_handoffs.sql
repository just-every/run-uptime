-- A handoff waits for a moment and is then kept, one for every check of an agent's monitor. The scheduled run looks for the
-- waiting one of a monitor several times a minute: this index holds only those, so it never reads the delivered ones.
CREATE INDEX IF NOT EXISTS uptime_agent_handoffs_waiting ON uptime_agent_handoffs(runner_id,monitor_id) WHERE delivered_at IS NULL;
