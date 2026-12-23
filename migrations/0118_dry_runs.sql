-- What Uptime would have done over an old monitoring service's outage history, kept so its owner can open every case.
-- No check, incident, notification or report reads this table.
CREATE TABLE dry_runs (
 id TEXT PRIMARY KEY, ran_at INTEGER NOT NULL,
 monitor_ids TEXT NOT NULL CHECK(json_valid(monitor_ids)), result TEXT NOT NULL CHECK(json_valid(result))
);
