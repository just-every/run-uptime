-- A refusal leaves the choice open. Erasing a monitor removes its ID from
-- this installation-local record and preserves the one-time decision.
CREATE TABLE uptime_first_website (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  added INTEGER CHECK (added IN (0, 1)),
  monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL,
  problem TEXT,
  attempt_hash TEXT,
  decided_at INTEGER,
  CHECK ((added IS NULL) = (decided_at IS NULL))
);
INSERT INTO uptime_first_website (id, added, decided_at)
SELECT 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE EXISTS (SELECT 1 FROM uptime_first_run) OR EXISTS (SELECT 1 FROM monitors);
