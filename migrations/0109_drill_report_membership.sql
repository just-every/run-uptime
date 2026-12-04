-- Ordinary service snapshots are assembled across reads, then persisted with
-- their notification. Preparation or erasure can commit between those steps.
CREATE TRIGGER uptime_drill_fences_report_members BEFORE INSERT ON scheduled_reports
 WHEN EXISTS (
  SELECT 1 FROM (
   SELECT json_extract(NEW.report,'$.monitor.id') AS id
   UNION ALL SELECT json_extract(value,'$.id') FROM json_each(NEW.report,'$.service.monitors')
   UNION ALL SELECT json_extract(value,'$.monitor.id') FROM json_each(NEW.report,'$.members')
  ) member
  WHERE member.id IS NOT NULL AND (
   NOT EXISTS (SELECT 1 FROM monitors m WHERE m.id=member.id)
   OR EXISTS (SELECT 1 FROM uptime_monitor_drills d WHERE d.monitor_id=member.id))
 )
 BEGIN SELECT RAISE(ABORT,'Ordinary report membership changed'); END;
