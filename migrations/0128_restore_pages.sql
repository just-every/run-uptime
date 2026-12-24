-- A restore from a backup in pages (archive-pages-restore.server.ts) takes many requests. While one is under way, the single
-- row of uptime_restores says so: nothing that a restore needs empty can be created, and no monitor exists to show, check or
-- alert on what has arrived. The last request adds the monitors and removes these rows in one transaction.
CREATE TABLE uptime_restores (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 id TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 header TEXT NOT NULL,
 later TEXT,
 source_identity TEXT,
 epoch INTEGER
);
-- One row for each piece received, so an interrupted restore goes on after the last one. The audit rows a piece added are the
-- ones after audit_after up to audit_through: an abandoned restore removes those and no other.
CREATE TABLE uptime_restore_pages (
 number INTEGER PRIMARY KEY,
 part TEXT NOT NULL,
 next INTEGER,
 chain TEXT NOT NULL,
 audit_after INTEGER,
 audit_through INTEGER
);
-- The settings, incidents and alerts wait here as text until the last request.
CREATE TABLE uptime_restore_records (
 position INTEGER PRIMARY KEY,
 body TEXT NOT NULL
);
CREATE TRIGGER uptime_restore_holds_monitors BEFORE INSERT ON monitors WHEN EXISTS(SELECT 1 FROM uptime_restores)
BEGIN SELECT RAISE(ABORT,'restore_under_way'); END;
CREATE TRIGGER uptime_restore_holds_destinations BEFORE INSERT ON notification_destinations WHEN EXISTS(SELECT 1 FROM uptime_restores)
BEGIN SELECT RAISE(ABORT,'restore_under_way'); END;
CREATE TRIGGER uptime_restore_holds_definitions BEFORE INSERT ON definition_batches WHEN EXISTS(SELECT 1 FROM uptime_restores)
BEGIN SELECT RAISE(ABORT,'restore_under_way'); END;
CREATE TRIGGER uptime_restore_holds_discovery BEFORE INSERT ON discovery_sources WHEN EXISTS(SELECT 1 FROM uptime_restores)
BEGIN SELECT RAISE(ABORT,'restore_under_way'); END;
