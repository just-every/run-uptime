import type {DisposableCleanup} from './disposable-cleanup.server.ts'

// A drill has one bound opening and one matching suppressed recovery. Its
// acknowledgement seeds work with the default owner, even when that owner
// isn't the sponsor. No assignment, resolution or root-cause work may follow.
const recoveredDrill=`FROM incident_work w
 JOIN uptime_monitor_drills d ON d.monitor_id=w.monitor_id
 JOIN uptime_monitor_drill_jobs t ON t.monitor_id=d.monitor_id AND t.kind='trigger' AND t.id=w.incident_id
 JOIN uptime_monitor_drill_jobs r ON r.monitor_id=d.monitor_id AND r.kind='recovery'
 JOIN outbox opening ON opening.monitor_id=d.monitor_id AND opening.id=t.id AND opening.kind=t.kind
 JOIN outbox recovery ON recovery.monitor_id=d.monitor_id AND recovery.id=r.id AND recovery.kind=r.kind
 WHERE w.monitor_id=?1 AND d.route_id IS NOT NULL AND d.alert_id IS NOT NULL AND d.recovered_at>=d.opened_at
 AND (t.state='accepted' AND t.code='suppressed_receipt' AND r.state='accepted' AND r.code='suppressed_receipt')
 AND opening.event=t.event AND recovery.event=r.event
 AND json_extract(t.event,'$.incidentKey')=json_extract(r.event,'$.incidentKey')
 AND NOT EXISTS(SELECT 1 FROM outbox WHERE monitor_id=?1 AND kind='trigger' AND id<>t.id)
 AND (SELECT count(*) FROM incident_work WHERE monitor_id=?1)=1
 AND w.owner_id=(SELECT id FROM oa_operators WHERE role='owner' AND status='active' ORDER BY created_at,id LIMIT 1)
 AND (w.status='acknowledged' AND w.version>0 AND w.stop_reason IS NULL AND w.resolved_at IS NULL)
 AND (w.root_version=0 AND w.root_text='' AND w.root_category_id IS NULL AND w.root_category_label IS NULL
  AND w.root_updated_at IS NULL AND w.root_editor_id IS NULL)`

// The timeline identifies the agent and sponsor, but does not record the
// client or consent. Require a completed decision and its exact native result
// for every version, including on drills created before this cleanup existed.
const acknowledgements=`(SELECT count(*)=w.version AND max(h.occurred_at)=w.acknowledged_at
 AND count(*) FILTER (WHERE h.incident_id=w.incident_id AND h.kind='acknowledged' AND h.actor_id=?2
  AND json_extract(h.data,'$.channel')='console' AND json_extract(h.data,'$.preparedBy.for.id')=?2
  AND json_extract(h.data,'$.preparedBy.agent.id')=?3 AND json_extract(h.data,'$.approvers')='[]')=w.version
 FROM incident_timeline h WHERE h.monitor_id=?1)
 AND (SELECT count(*)=w.version AND count(DISTINCT json_extract(c.outcome,'$.result.version'))=w.version
  FROM agent_door_calls c JOIN agent_door_audit a ON a.id=c.decision_id AND a.agent=c.agent
  JOIN agent_door_relay relay ON relay.decision_id=a.id JOIN bs_settings b ON b.singleton=1
  WHERE c.agent=?3 AND c.state='done' AND relay.business=json_extract(b.document,'$.business')
   AND (json_extract(a.row,'$.tool')='uptime.incidents.acknowledge' AND json_extract(a.row,'$.door')='mcp'
    AND json_extract(a.row,'$.resource.id')=w.incident_id AND json_extract(a.row,'$.outcome')='done')
   AND (json_extract(a.row,'$.sponsor.id')=?2 AND json_extract(a.row,'$.client_id')=?4 AND json_extract(a.row,'$.consent')=?5)
   AND json_extract(c.outcome,'$.result.id')=w.incident_id AND json_type(c.outcome,'$.result.version')='integer'
   AND json_extract(c.outcome,'$.result.version') BETWEEN 1 AND w.version)`

export function disposableIncidentFence(id:string,cleanup:DisposableCleanup){
 return {sql:`(NOT EXISTS(SELECT 1 FROM incident_work WHERE monitor_id=?1)
  AND NOT EXISTS(SELECT 1 FROM incident_timeline WHERE monitor_id=?1 AND (actor_id IS NOT NULL OR kind='acknowledged')))
  OR EXISTS(SELECT 1 ${recoveredDrill} AND ${acknowledgements})`,
  params:[id,cleanup.operatorId,cleanup.agentId,cleanup.clientId,cleanup.consent]}
}
