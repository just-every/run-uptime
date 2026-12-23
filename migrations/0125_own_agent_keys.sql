-- An owner's own agent key is a grant without a native credential. Only a signed installer grant binds an incident-note
-- credential to its one monitor, and still fails as a whole when it cannot. Everything else in this trigger is unchanged.
DROP TRIGGER uptime_bind_installer_note;
CREATE TRIGGER uptime_bind_installer_note AFTER INSERT ON agent_door_installer_grants WHEN NEW.agent NOT GLOB 'own:*' BEGIN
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
