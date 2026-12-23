-- Existing marks are the baseline. No rewrite of saved decisions, markers or relay entries.
ALTER TABLE agent_door_reviews ADD COLUMN version INTEGER NOT NULL DEFAULT 0
  CHECK(typeof(version)='integer' AND version BETWEEN 0 AND 9007199254740991);
