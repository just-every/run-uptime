-- Keep the sender separate from all ordinary destinations and runner claims.
-- Losing the creator grant must stop dispatch without restoring ordinary routing.
CREATE TABLE uptime_monitor_drills (
 monitor_id TEXT PRIMARY KEY REFERENCES monitors(id) ON DELETE CASCADE,
 credential_sha256 TEXT NOT NULL UNIQUE,
 ciphertext TEXT NOT NULL,
 parent_credential_id TEXT NOT NULL,
 origin TEXT NOT NULL,
 service TEXT NOT NULL,
 environment TEXT NOT NULL,
 route_id TEXT UNIQUE,
 bind_decision_id TEXT,
 alert_id TEXT,
 opened_at INTEGER,
 recovered_at INTEGER
);

CREATE TABLE uptime_monitor_drill_jobs (
 id TEXT PRIMARY KEY,
 monitor_id TEXT NOT NULL REFERENCES uptime_monitor_drills(monitor_id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('trigger','recovery')),
 event TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','accepted','failed')),
 attempts INTEGER NOT NULL DEFAULT 0,
 next_at INTEGER NOT NULL DEFAULT 0,
 claim TEXT,
 claim_until INTEGER,
 code TEXT,
 UNIQUE(monitor_id,kind)
);
CREATE INDEX uptime_monitor_drill_due ON uptime_monitor_drill_jobs(state,next_at);

CREATE TRIGGER uptime_incomplete_drill BEFORE UPDATE OF definition ON monitors
 WHEN json_extract(NEW.definition,'$.enabled')=1 AND EXISTS(
  SELECT 1 FROM uptime_monitor_drills WHERE monitor_id=NEW.id AND route_id IS NULL)
 BEGIN SELECT RAISE(ABORT,'Bind the isolated Oncall route before resuming this monitor'); END;

-- This boundary covers all ordinary route selections, including default/all,
-- teams, delayed sends and fallback. It also protects a put-back Worker.
CREATE TRIGGER uptime_drill_excludes_ordinary BEFORE INSERT ON notification_jobs
 WHEN EXISTS(SELECT 1 FROM uptime_monitor_drills WHERE monitor_id=json_extract(NEW.event,'$.monitorId'))
 BEGIN SELECT RAISE(IGNORE); END;

-- A scheduled report promises delivery to an ordinary email or Slack destination.
-- Refuse its creation atomically instead of leaving a snapshot without a job.
CREATE TRIGGER uptime_drill_refuses_report BEFORE INSERT ON scheduled_reports
 WHEN EXISTS(SELECT 1 FROM uptime_monitor_drills WHERE monitor_id=NEW.monitor_id)
 BEGIN SELECT RAISE(ABORT,'An isolated drill cannot schedule ordinary delivery'); END;
CREATE TRIGGER uptime_drill_refuses_recurrence BEFORE INSERT ON report_recurrences
 WHEN EXISTS(SELECT 1 FROM uptime_monitor_drills WHERE monitor_id=NEW.monitor_id)
 BEGIN SELECT RAISE(ABORT,'An isolated drill cannot schedule ordinary delivery'); END;

-- One signed Oncall route tracks exactly one opening and its matching recovery.
-- Persist work in the same transaction as the accepted scheduled observation.
CREATE TRIGGER uptime_queue_drill AFTER INSERT ON outbox
 WHEN NEW.kind IN ('trigger','recovery') AND NEW.status<>'imported-inactive'
 AND EXISTS(SELECT 1 FROM uptime_monitor_drills d JOIN monitors m ON m.id=d.monitor_id
  JOIN uptime_agent_disposable_monitors g ON g.monitor_id=m.id
  WHERE m.id=NEW.monitor_id AND d.route_id IS NOT NULL AND json_extract(m.definition,'$.enabled')=1)
 AND (NEW.kind='trigger' OR EXISTS(SELECT 1 FROM uptime_monitor_drill_jobs t
  WHERE t.monitor_id=NEW.monitor_id AND t.kind='trigger'
  AND json_extract(t.event,'$.incidentKey')=json_extract(NEW.event,'$.incidentKey')))
 BEGIN
  INSERT INTO uptime_monitor_drill_jobs(id,monitor_id,kind,event)
  VALUES(NEW.id,NEW.monitor_id,NEW.kind,NEW.event) ON CONFLICT DO NOTHING;
 END;
