-- Installer-issued agent grants: the installing agent's own scoped, revocable grant, minted under install
-- authority (a key ring only the deployer can set). Installation authority: never archived, exported or restored.
CREATE TABLE IF NOT EXISTS agent_door_installer_grants (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, request_jti TEXT NOT NULL UNIQUE, kid TEXT NOT NULL,
  agent TEXT NOT NULL, agent_name TEXT NOT NULL, job TEXT NOT NULL, scopes TEXT NOT NULL, sponsor TEXT NOT NULL,
  issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, revoked_by TEXT, revoked_person TEXT
);
CREATE INDEX IF NOT EXISTS agent_door_installer_grants_agent ON agent_door_installer_grants(agent,job);

-- This row exists only inside the signed issuer's D1 batch. The trigger binds
-- its deployment-selected monitor to exactly the grant being inserted.
CREATE TABLE uptime_installer_issue_target (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1), monitor_id TEXT NOT NULL, installation TEXT NOT NULL, issuer TEXT NOT NULL
);
ALTER TABLE uptime_credential_grants ADD COLUMN installer_id TEXT;
ALTER TABLE uptime_credential_grants ADD COLUMN installer_installation TEXT;
ALTER TABLE uptime_credential_grants ADD COLUMN installer_issuer TEXT;
CREATE UNIQUE INDEX uptime_credential_installer ON uptime_credential_grants(installer_id) WHERE installer_id IS NOT NULL;

CREATE TRIGGER uptime_bind_installer_note AFTER INSERT ON agent_door_installer_grants BEGIN
 INSERT INTO uptime_credential_grants(id,namespace,workspace_id,issuer_id,issuer_version,issuer_role,role_revision,resources,created_at,installer_id,installer_installation,installer_issuer)
 SELECT NEW.id,'uptime-api:'||w.id||':'||NEW.id,w.id,o.id,o.version,r.role,r.revision,
   json_object('mode','selection','monitorIds',json_array(m.id),'tags',json_array()),NEW.issued_at,NEW.id,target.installation,target.issuer
 FROM uptime_credential_workspace w JOIN uptime_installer_issue_target target ON target.singleton=1
 JOIN monitors m ON m.id=target.monitor_id JOIN oa_bootstrap b ON b.claim_id=NEW.sponsor AND b.singleton=1
 JOIN oa_operators o ON o.id=b.claim_id AND o.role='owner' AND o.status='active'
 JOIN uptime_member_roles r ON r.operator_id=o.id AND r.role='owner' AND r.base_role=o.role AND r.base_version=o.version
 WHERE w.singleton=1 AND NEW.job='incident-note' AND NEW.scopes=json_array('incidents:note')
 AND NOT EXISTS(SELECT 1 FROM uptime_member_scopes WHERE operator_id=o.id);
 SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'installer_target_unavailable') END;

 INSERT INTO integration_tokens(namespace,id,token_hash,name,scopes,created_at,expires_at)
 SELECT namespace,id,NEW.token_hash,NEW.agent_name,NEW.scopes,NEW.issued_at,NEW.expires_at
 FROM uptime_credential_grants WHERE installer_id=NEW.id;
 INSERT INTO agent_door_agents(id,name,sponsor,sponsor_name)
 SELECT NEW.agent,NEW.agent_name,id,display_name FROM oa_operators WHERE id=NEW.sponsor
 ON CONFLICT(id) DO NOTHING;
END;

CREATE TRIGGER uptime_installer_grant_ended AFTER UPDATE OF revoked_at ON agent_door_installer_grants
 WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
 UPDATE integration_tokens SET revoked_at=NEW.revoked_at WHERE revoked_at IS NULL AND namespace IN
 (SELECT namespace FROM uptime_credential_grants WHERE installer_id=NEW.id);
END;
CREATE TRIGGER uptime_installer_credential_ended AFTER UPDATE OF revoked_at ON integration_tokens
 WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL BEGIN
 UPDATE agent_door_installer_grants SET revoked_at=NEW.revoked_at,revoked_by='owner'
 WHERE revoked_at IS NULL AND id IN (SELECT installer_id FROM uptime_credential_grants WHERE namespace=NEW.namespace);
END;
CREATE TRIGGER uptime_installer_agent_ended AFTER UPDATE OF revoked ON agent_door_agents WHEN NEW.revoked=1 BEGIN
 UPDATE agent_door_installer_grants SET revoked_at=unixepoch()*1000,revoked_by='owner'
 WHERE revoked_at IS NULL AND (agent=NEW.id OR 'uptime-key:'||id=NEW.id);
END;

CREATE TRIGGER uptime_installer_monitor_removed AFTER DELETE ON monitors BEGIN
 UPDATE agent_door_installer_grants SET revoked_at=unixepoch()*1000,revoked_by='target_removed'
 WHERE revoked_at IS NULL AND id IN (SELECT installer_id FROM uptime_credential_grants
 WHERE installer_id IS NOT NULL AND json_extract(resources,'$.monitorIds[0]')=OLD.id);
END;
