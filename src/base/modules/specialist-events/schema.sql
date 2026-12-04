-- Installation-local custody. Never export this key or replay this queue on restore.
CREATE TABLE rer_specialist_event_key (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), sealed_key TEXT NOT NULL
);
CREATE TABLE rer_specialist_events (
  issuer TEXT NOT NULL, app_origin TEXT NOT NULL, installation TEXT NOT NULL, business TEXT NOT NULL,
  event_id TEXT NOT NULL, resource_id TEXT NOT NULL, body TEXT NOT NULL,
  retry_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
  PRIMARY KEY(issuer, app_origin, installation, business, event_id)
);
CREATE INDEX rer_specialist_due ON rer_specialist_events(issuer, app_origin, installation, business, retry_at);
