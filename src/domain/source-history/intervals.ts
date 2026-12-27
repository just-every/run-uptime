// Keep independent evidence for an open event in each retained capture.
// The key within a monitor/source must be unique. Qualify additional observations
// with their own batch, and escape literal source IDs in that namespace.
// Existing IDs stay readable. A 256-character ID plus a UUID fits the archive key.
const prefix='capture:'
export function storageKey(id:string,batchId:string,additional:boolean){
 return additional||id.startsWith(prefix)?prefix+batchId+':'+id:id
}
const qualifier=`'${prefix}'||r.batch_id||':'`
export const eventId=`CASE WHEN r.source='UptimeRobot' AND instr(r.source_row_id,${qualifier})=1
 THEN substr(r.source_row_id,length(${qualifier})+1) ELSE r.source_row_id END`
export const capturedRows=`source_history_rows r JOIN source_history_batches b
 ON b.id=r.batch_id AND b.monitor_id=r.monitor_id`
const observedEnd='COALESCE(r.ended_at,b.coverage_to)'

// Bind to, from, from. A terminal Down with no observed span remains a point.
// Rank only observations of the same event, before pagination or the row limit.
// Use the latest observed end, preserving the original recovery and first cursor.
export function periodRows(conditions:string,withMonitor=false){
 return `WITH captures AS (
  SELECT r.monitor_id,r.source,r.rowid AS sequence,${eventId} AS event_id,${observedEnd} AS observed_end
   ${withMonitor?",json_extract(m.definition,'$.name') AS monitor_name":''}
  FROM ${capturedRows} ${withMonitor?'JOIN monitors m ON m.id=r.monitor_id':''}
  WHERE ${conditions} AND r.started_at<? AND CASE
   WHEN r.kind='response' OR (r.ended_at IS NULL AND (r.kind='up' OR r.started_at=b.coverage_to))
   THEN r.started_at>=?
   ELSE ${observedEnd}>MAX(r.started_at,?) END
 ), ranked AS (
  SELECT *,MIN(sequence) OVER event AS position,
   ROW_NUMBER() OVER (event ORDER BY observed_end DESC,sequence) AS choice
  FROM captures WINDOW event AS (PARTITION BY monitor_id,source,event_id)
 ) SELECT r.*,ranked.event_id,ranked.observed_end,ranked.position${withMonitor?',ranked.monitor_name':''}
 FROM ranked JOIN source_history_rows r ON r.rowid=ranked.sequence WHERE ranked.choice=1`
}
