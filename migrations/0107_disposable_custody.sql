-- Local-only. A prior witness without a call binding cannot reconcile an unfinished claim.
ALTER TABLE uptime_agent_disposable_receipts ADD COLUMN decision_id TEXT;
ALTER TABLE uptime_agent_disposable_receipts ADD COLUMN argument_digest TEXT;
CREATE UNIQUE INDEX uptime_disposable_decision ON uptime_agent_disposable_receipts(decision_id);

CREATE TABLE uptime_agent_disposable_activity (
 monitor_id TEXT NOT NULL REFERENCES uptime_agent_disposable_monitors(monitor_id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('route','manual')),
 activity_id TEXT NOT NULL,
 PRIMARY KEY(kind,activity_id)
);

CREATE TABLE uptime_disposable_custody_epoch (
 id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, disposals INTEGER NOT NULL
);
INSERT INTO uptime_disposable_custody_epoch VALUES(1,0,0);
CREATE TRIGGER uptime_custody_disposed AFTER INSERT ON uptime_agent_disposable_receipts
 BEGIN UPDATE uptime_disposable_custody_epoch SET disposals=disposals+1 WHERE id=1; END;
-- Fence discovery even if a chunk is replaced without changing the row count.
CREATE TRIGGER uptime_custody_rer_portability_jobs_insert AFTER INSERT ON rer_portability_jobs
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_jobs_update AFTER UPDATE ON rer_portability_jobs
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_jobs_delete AFTER DELETE ON rer_portability_jobs
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_parts_insert AFTER INSERT ON rer_portability_parts
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_parts_update AFTER UPDATE ON rer_portability_parts
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_parts_delete AFTER DELETE ON rer_portability_parts
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_segments_insert AFTER INSERT ON rer_portability_segments
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_segments_update AFTER UPDATE ON rer_portability_segments
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_rer_portability_segments_delete AFTER DELETE ON rer_portability_segments
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plans_insert AFTER INSERT ON ik_door_plans
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plans_update AFTER UPDATE ON ik_door_plans
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plans_delete AFTER DELETE ON ik_door_plans
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plan_chunks_insert AFTER INSERT ON ik_door_plan_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plan_chunks_update AFTER UPDATE ON ik_door_plan_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_plan_chunks_delete AFTER DELETE ON ik_door_plan_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_uploads_insert AFTER INSERT ON ik_door_uploads
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_uploads_update AFTER UPDATE ON ik_door_uploads
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_uploads_delete AFTER DELETE ON ik_door_uploads
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_chunks_insert AFTER INSERT ON ik_door_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_chunks_update AFTER UPDATE ON ik_door_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_chunks_delete AFTER DELETE ON ik_door_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archives_insert AFTER INSERT ON ik_door_archives
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archives_update AFTER UPDATE ON ik_door_archives
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archives_delete AFTER DELETE ON ik_door_archives
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archive_chunks_insert AFTER INSERT ON ik_door_archive_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archive_chunks_update AFTER UPDATE ON ik_door_archive_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_door_archive_chunks_delete AFTER DELETE ON ik_door_archive_chunks
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_d1_retirements_insert AFTER INSERT ON ik_d1_retirements
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_d1_retirements_update AFTER UPDATE ON ik_d1_retirements
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_ik_d1_retirements_delete AFTER DELETE ON ik_d1_retirements
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_pingdom_move_stage_insert AFTER INSERT ON pingdom_move_stage
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_pingdom_move_stage_update AFTER UPDATE ON pingdom_move_stage
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
CREATE TRIGGER uptime_custody_pingdom_move_stage_delete AFTER DELETE ON pingdom_move_stage
 WHEN EXISTS(SELECT 1 FROM uptime_agent_disposable_monitors)
 BEGIN UPDATE uptime_disposable_custody_epoch SET version=version+1 WHERE id=1; END;
