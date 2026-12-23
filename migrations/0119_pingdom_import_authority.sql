-- A check runs under the recorded company authority of the call that created it. Base records that authority for calls
-- through /mcp only. A Pingdom move enters through its own route, so its checks were switched on and never ran.
-- Record it for the applied move alone: one row for each move, none for a scheduled check.
-- An approved execution takes the company of the call that was held, and none when that call has none.
CREATE TRIGGER uptime_pingdom_import_authority AFTER INSERT ON agent_door_audit
WHEN json_extract(NEW.row,'$.door')='embedded' AND json_extract(NEW.row,'$.tool')='uptime.pingdom.apply'
 AND json_extract(NEW.row,'$.consent') IS NOT NULL
BEGIN
 INSERT INTO agent_door_relay(decision_id,business)
  SELECT NEW.id,business FROM (SELECT CASE WHEN json_extract(NEW.row,'$.decision_id') IS NOT NULL THEN
   (SELECT business FROM agent_door_relay WHERE decision_id=json_extract(NEW.row,'$.decision_id') ORDER BY sequence DESC LIMIT 1)
  ELSE (SELECT json_extract(envelope,'$.business') FROM agent_door_state WHERE id=1) END AS business)
  WHERE business IS NOT NULL;
END;

-- Once: moves applied before this release. An installation belongs to one company for good (bs_settings), so that company
-- applied them. Nothing is recorded where the policy or any earlier record names another one. This restores no authority:
-- every check still needs its sponsor, agent, consent and the current policy, and stays stopped when one was withdrawn.
INSERT INTO agent_door_relay(decision_id,business)
 SELECT a.id,json_extract(b.document,'$.business') FROM agent_door_audit a
  JOIN bs_settings b ON b.singleton=1 JOIN agent_door_state s ON s.id=1
 WHERE json_extract(a.row,'$.door')='embedded' AND json_extract(a.row,'$.tool')='uptime.pingdom.apply'
  AND json_extract(a.row,'$.consent') IS NOT NULL
  AND json_extract(b.document,'$.business')=json_extract(s.envelope,'$.business')
  AND NOT EXISTS(SELECT 1 FROM agent_door_relay r WHERE r.decision_id=a.id OR r.business<>json_extract(b.document,'$.business'))
 ORDER BY a.sequence;
