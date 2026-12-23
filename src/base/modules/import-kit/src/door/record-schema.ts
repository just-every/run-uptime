// Install on existing doors after their snapshot and namespace tables. All
// record bodies are private snapshot custody and go with the original chunks.
export const importDoorRecordSchema = [
  'ALTER TABLE ik_door_namespaces ADD COLUMN record_head TEXT',
  'ALTER TABLE ik_door_plans ADD COLUMN record_delta INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE ik_door_plans ADD COLUMN record_count INTEGER',
  'ALTER TABLE ik_door_plans ADD COLUMN record_order INTEGER',
  'ALTER TABLE ik_door_plans ADD COLUMN record_source_count INTEGER',
  'ALTER TABLE ik_door_plans ADD COLUMN record_mapping TEXT',
  `CREATE TABLE ik_door_records (
    plan_id TEXT NOT NULL REFERENCES ik_door_plans(id) ON DELETE CASCADE,
    record_key TEXT NOT NULL, ordinal INTEGER NOT NULL, body TEXT NOT NULL,
    prior_plan TEXT, prior_order INTEGER, prior_ordinal INTEGER,
    PRIMARY KEY(plan_id,record_key), UNIQUE(plan_id,ordinal)
  )`,
  `CREATE TABLE ik_door_live_records (
    installation_id TEXT NOT NULL, namespace TEXT NOT NULL, record_key TEXT NOT NULL,
    plan_id TEXT NOT NULL, plan_order INTEGER NOT NULL, ordinal INTEGER NOT NULL,
    PRIMARY KEY(installation_id,namespace,record_key),
    FOREIGN KEY(plan_id,record_key) REFERENCES ik_door_records(plan_id,record_key) ON DELETE CASCADE
  )`,
  'CREATE INDEX ik_door_live_record_order ON ik_door_live_records(installation_id,namespace,plan_order DESC,ordinal)',
  'CREATE INDEX ik_door_live_record_plan ON ik_door_live_records(plan_id,record_key)',
  `CREATE TRIGGER ik_door_withdraw_records AFTER DELETE ON ik_door_plan_chunks
   WHEN NOT EXISTS(SELECT 1 FROM ik_door_plan_chunks c WHERE c.plan_id=OLD.plan_id)
   BEGIN DELETE FROM ik_door_records WHERE plan_id=OLD.plan_id; END`,
] as const;
