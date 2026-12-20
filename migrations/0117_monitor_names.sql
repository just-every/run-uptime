-- A delegated name edit is an immutable revision with its own preparer.
-- Its check still belongs to the last operational revision and its preparer.
-- Store that revision directly, even after consecutive renames.
ALTER TABLE uptime_agent_revisions ADD COLUMN check_revision INTEGER
 CHECK(check_revision IS NULL OR (check_revision>0 AND check_revision<revision));

-- Keep the slot definition byte-for-byte tied to its revision. An ordinary
-- save has no link, so immediately starts a new check and evidence boundary.
CREATE VIEW checking_monitors AS
 SELECT m.id,COALESCE(a.check_revision,m.revision) AS revision,
  CASE WHEN a.check_revision IS NULL THEN m.definition ELSE
   (SELECT definition FROM revisions WHERE monitor_id=m.id AND revision=a.check_revision) END AS definition,
  m.next_due,m.state,m.hosted_slot,m.hosted_claim,m.hosted_generation,
  m.revision AS edit_revision,m.definition AS edit_definition,m.rowid AS position
 FROM monitors m LEFT JOIN uptime_agent_revisions a ON a.monitor_id=m.id AND a.revision=m.revision;

-- Names appear in edit history, but do not end a coverage interval.
CREATE VIEW check_revisions AS
 SELECT r.*,COALESCE((SELECT a.check_revision FROM uptime_agent_revisions a
  WHERE a.monitor_id=r.monitor_id AND a.revision=r.revision-1),r.revision-1) AS previous_revision
 FROM revisions r WHERE NOT EXISTS(
  SELECT 1 FROM uptime_agent_revisions a WHERE a.monitor_id=r.monitor_id
   AND a.revision=r.revision AND a.check_revision IS NOT NULL);
