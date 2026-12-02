-- An owner can have claimed an older installation without completing /setup
-- or keeping any monitors. Preserve that installation's empty monitor list.
INSERT INTO uptime_first_website(id,added,decided_at)
SELECT 1,0,CAST(strftime('%s','now') AS INTEGER)*1000
WHERE EXISTS(SELECT 1 FROM oa_bootstrap)
ON CONFLICT(id) DO NOTHING;
