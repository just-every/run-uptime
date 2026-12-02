-- The company's website becomes an installation's first monitor once
-- (src/domain/first-website.server.ts). This row is that decision: added = 1
-- when the monitor was created in the same batch, 0 when the installation
-- already had monitors and nothing was added. Once it exists no deploy, health
-- check or setup adds the website again, even after the owner deletes it.
CREATE TABLE uptime_first_website (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  added INTEGER NOT NULL CHECK (added IN (0, 1)),
  decided_at INTEGER NOT NULL
);
-- An installation that has finished first-run setup is never given a monitor
-- it did not ask for. No existing row is rewritten.
INSERT INTO uptime_first_website (id, added, decided_at)
SELECT 1, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE EXISTS (SELECT 1 FROM uptime_first_run);
