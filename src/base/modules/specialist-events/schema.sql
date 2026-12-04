-- Installation-local custody. An existing preview singleton keeps its sealed signer.
CREATE TABLE IF NOT EXISTS rer_specialist_event_key (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), sealed_key TEXT NOT NULL
);
CREATE TABLE rer_specialist_event_generations (
  generation TEXT PRIMARY KEY NOT NULL, sealed_key TEXT NOT NULL
);
INSERT INTO rer_specialist_event_generations(generation,sealed_key)
  SELECT 'legacy',sealed_key FROM rer_specialist_event_key;
DROP TABLE rer_specialist_event_key;
ALTER TABLE rer_specialist_event_generations RENAME TO rer_specialist_event_key;
CREATE TABLE IF NOT EXISTS rer_specialist_events (
  issuer TEXT NOT NULL, app_origin TEXT NOT NULL, installation TEXT NOT NULL, business TEXT NOT NULL,
  event_id TEXT NOT NULL, resource_id TEXT NOT NULL, body TEXT NOT NULL,
  retry_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  PRIMARY KEY(issuer, app_origin, installation, business, event_id)
);
CREATE INDEX IF NOT EXISTS rer_specialist_due ON rer_specialist_events(issuer, app_origin, installation, business, retry_at);
