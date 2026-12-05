-- Local replay custody. Product archives keep the comment and its staff
-- timeline, while the credential and its replay key stay on this installation.
ALTER TABLE incident_comments ADD COLUMN agent_origin TEXT;

CREATE UNIQUE INDEX incident_comments_agent_key ON incident_comments (
 json_extract(agent_origin,'$.agentId'),json_extract(agent_origin,'$.idempotencyKey')
) WHERE agent_origin IS NOT NULL;

-- Check the machine and coordination states inside the comment insert, even
-- if recovery or manual resolution committed after the door classified it.
CREATE TRIGGER agent_note_requires_open_incident BEFORE INSERT ON incident_comments
WHEN NEW.agent_origin IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM outbox trigger_event
 WHERE trigger_event.id=NEW.incident_id AND trigger_event.monitor_id=NEW.monitor_id
 AND trigger_event.kind='trigger' AND trigger_event.status<>'imported-inactive'
 AND NOT EXISTS (SELECT 1 FROM outbox recovery
  WHERE recovery.monitor_id=trigger_event.monitor_id AND recovery.kind='recovery'
  AND json_extract(recovery.event,'$.incidentKey')=json_extract(trigger_event.event,'$.incidentKey'))
 AND NOT EXISTS (SELECT 1 FROM incident_work work
  WHERE work.incident_id=trigger_event.id AND work.status='resolved')
)
BEGIN
 SELECT RAISE(ABORT,'incident_not_open');
END;

-- Also applies when the previous Worker erases an author after put-back.
CREATE TRIGGER erase_agent_note_origin AFTER UPDATE OF author_id ON incident_comments
WHEN NEW.author_id IS NULL AND NEW.agent_origin IS NOT NULL
BEGIN
 UPDATE incident_comments SET agent_origin=NULL WHERE id=NEW.id;
END;
