-- A signed Business roster assigns read-only access while an invitation is
-- pending. Base advances the account version when the invitee accepts. Match
-- that single transition to its native receipt before carrying access forward.
CREATE VIEW uptime_accepted_business_members AS
 SELECT o.id AS operator_id, r.base_version AS invited_version, o.version AS active_version, t.id AS invitation_id
 FROM uptime_member_roles r
 JOIN oa_operators o ON o.id=r.operator_id AND o.role='member' AND o.status='active' AND o.version=r.base_version+1
 JOIN bs_team b ON b.operator_id=o.id AND b.email=o.email AND b.business_role='member' AND b.state IN ('invited','active')
 JOIN oa_tokens t ON t.operator_id=o.id AND t.kind='invite' AND t.operator_version=r.base_version AND t.consumed_at IS NOT NULL
 JOIN oa_sessions s ON s.source_token_id=t.id AND s.operator_id=o.id AND s.operator_version=o.version
 WHERE r.role='read-only' AND r.base_role='member';

-- Repair an already accepted invitation only while the same assignment and
-- receipt still match. Deactivation or a subsequent role change fences it out.
UPDATE uptime_member_roles SET base_version=base_version+1, revision=revision+1, updated_at=unixepoch()*1000
 WHERE operator_id IN (SELECT operator_id FROM uptime_accepted_business_members);

CREATE TRIGGER uptime_accept_business_member AFTER UPDATE OF consumed_at ON oa_tokens
 WHEN NEW.kind='invite' AND OLD.consumed_at IS NULL AND NEW.consumed_at IS NOT NULL
 BEGIN
 UPDATE uptime_member_roles SET base_version=base_version+1, revision=revision+1, updated_at=NEW.consumed_at
 WHERE operator_id=NEW.operator_id AND base_version=NEW.operator_version
 AND EXISTS (SELECT 1 FROM uptime_accepted_business_members WHERE invitation_id=NEW.id);
 END;
