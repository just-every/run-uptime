import type {DisposableCleanup} from './disposable-cleanup.server.ts'

// Only the bound opening and its suppressed recovery belong to this drill.
// Machine recovery closes the incident independently of human coordination.
const recoveredDrill=`SELECT t.id FROM uptime_monitor_drills d
 JOIN uptime_monitor_drill_jobs t ON t.monitor_id=d.monitor_id AND t.kind='trigger'
 JOIN uptime_monitor_drill_jobs r ON r.monitor_id=d.monitor_id AND r.kind='recovery'
 JOIN outbox opening ON opening.monitor_id=d.monitor_id AND opening.id=t.id AND opening.kind=t.kind
 JOIN outbox recovery ON recovery.monitor_id=d.monitor_id AND recovery.id=r.id AND recovery.kind=r.kind
 WHERE d.monitor_id=?1 AND d.route_id IS NOT NULL AND d.alert_id IS NOT NULL AND d.recovered_at>=d.opened_at
 AND (t.state='accepted' AND t.code='suppressed_receipt' AND r.state='accepted' AND r.code='suppressed_receipt')
 AND opening.event=t.event AND recovery.event=r.event
 AND json_extract(t.event,'$.incidentKey')=json_extract(r.event,'$.incidentKey')
 AND NOT EXISTS(SELECT 1 FROM outbox WHERE monitor_id=?1 AND kind IN ('trigger','recovery') AND id NOT IN(t.id,r.id))`

// The native timeline names agent and sponsor. Recover client and consent from
// the admitted write, including for installations upgraded after the drill.
// Each returned object owns its own version sequence (notes never bump work).
const writes=`SELECT c.decision_id,c.key,json_extract(c.outcome,'$.result.id') AS object_id,
 json_extract(c.outcome,'$.result.version') AS version,json_extract(c.outcome,'$.result.incidentId') AS parent,
 json_extract(a.row,'$.tool') AS tool
 FROM agent_door_calls c JOIN agent_door_audit a ON a.id=c.decision_id AND a.agent=c.agent
 JOIN agent_door_relay relay ON relay.decision_id=a.id JOIN bs_settings b ON b.singleton=1
 WHERE c.agent=?3 AND c.state='done' AND relay.business=json_extract(b.document,'$.business')
 AND json_extract(a.row,'$.door')='mcp' AND json_extract(a.row,'$.outcome')='done'
 AND json_extract(a.row,'$.resource.kind')='incident' AND json_extract(a.row,'$.resource.id')=(SELECT id FROM drill)
 AND json_extract(a.row,'$.sponsor.id')=?2 AND json_extract(a.row,'$.client_id')=?4 AND json_extract(a.row,'$.consent')=?5
 AND json_type(c.outcome,'$.result.version')='integer' AND json_extract(c.outcome,'$.result.version')>0`

// Revision activity is independently fenced by disposableGuard. Every other
// entry must be direct work of this creator on this opening. A reassignment
// to another responder shares custody even if later undone.
const timeline=`SELECT rowid AS sequence,* FROM incident_timeline WHERE monitor_id=?1 AND
 (actor_id IS NOT NULL OR kind NOT IN ('pause_applied','maintenance_applied'))`
const ownedTimeline=`NOT EXISTS(SELECT 1 FROM activity h WHERE
 h.incident_id IS NOT (SELECT id FROM drill) OR h.actor_id IS NOT ?2
 OR json_extract(h.data,'$.preparedBy.for.id') IS NOT ?2 OR json_extract(h.data,'$.preparedBy.agent.id') IS NOT ?3
 OR json_extract(h.data,'$.approvers') IS NOT '[]' OR json_extract(h.data,'$.channel')='group'
 OR coalesce(json_extract(h.data,'$.ownerId'),?2)<>?2
 OR (json_extract(h.data,'$.commentId') IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM notes n WHERE n.id=json_extract(h.data,'$.commentId')
   AND json_extract(h.data,'$.version') BETWEEN 1 AND n.version)))`

// Require complete coverage in both directions. Work may be absent, for
// example when the creator wrote a note without taking any other action.
const ownedWork=`(SELECT count(*) FROM activity WHERE json_extract(data,'$.commentId') IS NULL)
 =coalesce((SELECT version FROM work),0)
 AND NOT EXISTS(SELECT 1 FROM work w WHERE w.incident_id IS NOT (SELECT id FROM drill)
  OR w.version<=0 OR w.owner_id IS NOT CASE WHEN EXISTS(SELECT 1 FROM activity WHERE kind='owner_assigned')
   THEN (SELECT json_extract(data,'$.ownerId') FROM activity WHERE kind='owner_assigned' ORDER BY sequence DESC LIMIT 1)
   ELSE (SELECT id FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at,id LIMIT 1) END
  OR w.root_version<>0 OR w.root_text<>'' OR w.root_category_id IS NOT NULL OR w.root_category_label IS NOT NULL
  OR w.root_updated_at IS NOT NULL OR w.root_editor_id IS NOT NULL
  OR w.version<>(SELECT count(DISTINCT version) FROM writes WHERE object_id=w.incident_id AND parent IS NULL
   AND tool GLOB 'uptime.incidents.*' AND tool NOT IN ('uptime.incidents.read','uptime.incidents.note') AND version<=w.version))`

const ownedNotes=`NOT EXISTS(SELECT 1 FROM notes n WHERE n.incident_id IS NOT (SELECT id FROM drill)
 OR n.author_id IS NOT ?2 OR n.version<1
 OR json_extract(n.agent_origin,'$.agentId') IS NOT ?3 OR json_extract(n.agent_origin,'$.principalId') IS NOT ?2
 OR json_extract(n.agent_origin,'$.clientId') IS NOT ?4
 OR n.version<>(SELECT count(DISTINCT version) FROM writes WHERE tool='uptime.incidents.note'
  AND object_id=n.id AND parent=n.incident_id AND version<=n.version
  AND (version>1 OR (decision_id=json_extract(n.agent_origin,'$.operationId') AND key=json_extract(n.agent_origin,'$.idempotencyKey'))))
 OR n.version<>(SELECT count(*) FROM activity WHERE json_extract(data,'$.commentId')=n.id)
 OR n.version<>(SELECT count(DISTINCT json_extract(data,'$.version')) FROM activity WHERE json_extract(data,'$.commentId')=n.id)
 OR (SELECT count(*) FROM incident_comment_history WHERE comment_id=n.id)<>CASE WHEN n.deleted_at IS NULL THEN n.version-1 ELSE 0 END)
 AND NOT EXISTS(SELECT 1 FROM incident_comment_history h LEFT JOIN notes n ON n.id=h.comment_id
  WHERE (h.monitor_id=?1 OR n.id IS NOT NULL) AND (n.id IS NULL OR h.monitor_id<>?1 OR h.editor_id IS NOT ?2
   OR h.incident_id<>n.incident_id OR h.version NOT BETWEEN 1 AND n.version-1))`

export function disposableIncidentFence(id:string,cleanup:DisposableCleanup){
 return {sql:`EXISTS(WITH drill AS (${recoveredDrill}), writes AS (${writes}), activity AS (${timeline}),
  work AS (SELECT * FROM incident_work WHERE monitor_id=?1), notes AS (SELECT * FROM incident_comments WHERE monitor_id=?1)
  SELECT 1 WHERE (NOT EXISTS(SELECT 1 FROM work) AND NOT EXISTS(SELECT 1 FROM activity)
   AND NOT EXISTS(SELECT 1 FROM notes) AND NOT EXISTS(SELECT 1 FROM incident_comment_history WHERE monitor_id=?1))
   OR (EXISTS(SELECT 1 FROM drill) AND ${ownedTimeline} AND ${ownedWork} AND ${ownedNotes}))`,
  params:[id,cleanup.operatorId,cleanup.agentId,cleanup.clientId,cleanup.consent]}
}
