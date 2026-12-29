import type {LatencySample} from '../availability-rollup.ts'
import {quietAttempts} from '../quiet-checks.ts'

type Result = {
  attempt: number | null
  outcome: 'pass' | 'target_failure' | null
  status: number | null
  timeoutRecorded: boolean | null
}
type Row = {i:number; attempt:number; completed:number; duration:number; outcome:string; status:number|null; timeout:number}

// Ties must be stable when the same checks move between storage formats.
function precedes(a:LatencySample,b:LatencySample) {
  if (a.duration !== b.duration) return a.duration > b.duration
  if (a.at !== b.at) return a.at < b.at
  return a.probe === b.probe ? a.slot < b.slot : a.probe < b.probe
}

// The compact record proves every final target passed when the slot passed.
// Otherwise a passing peer or retry can share a slot with a failure. Look up
// those final attempts, and the attempt/status of each requested raw point.
// Never infer a timeout from elapsed time, an HTTP status or a failed slot.
export async function latencyChecks(db:D1Database,id:string,samples:LatencySample[],raw:boolean) {
  const selected = raw ? samples : samples.filter(s => !s.slotPassed)
  const found = new Map<LatencySample,Result>()
  for (let start = 0; start < selected.length; start += 500) {
    const batch = selected.slice(start,start+500)
    const keys = batch.map(s => [s.slot,s.probe,s.dueAt,s.intervalMs])
    const {results} = await db.prepare(`WITH selected AS (
      SELECT key AS i,value->>0 AS slot,value->>1 AS probe,value->>2 AS due,value->>3 AS interval FROM json_each(?1)
    ), attempts AS (
      SELECT k.i,o.attempt,o.evidence AS e FROM selected k CROSS JOIN slots s ON s.id=k.slot AND s.monitor_id=?2
        CROSS JOIN observations o ON o.slot_id=s.id AND o.probe=k.probe
      UNION ALL
      SELECT k.i,o.value->>'attempt',o.value FROM selected k LEFT JOIN slots s ON s.id=k.slot AND s.monitor_id=?2
        CROSS JOIN json_each(CASE WHEN s.id IS NULL THEN ${quietAttempts('?2','k.slot','k.due','k.interval')}
          ELSE json_extract(s.hosted,'$.attempts') END) o WHERE o.value->>'probe'=k.probe
    ), ranked AS (
      SELECT *,ROW_NUMBER() OVER (PARTITION BY i ORDER BY attempt DESC) AS rank FROM attempts
    )
    SELECT i,attempt,e->>'completedAt' AS completed,e->>'durationMs' AS duration,e->>'outcome' AS outcome,
      CASE WHEN json_type(e,'$.status')='integer' THEN e->>'status' END AS status,
      EXISTS(SELECT 1 FROM json_each(e,'$.checks') WHERE value->>'assertion'='timeout' AND value->>'pass'=0) AS timeout
    FROM ranked WHERE rank=1`).bind(JSON.stringify(keys),id).all<Row>()
    for (const {i,attempt,completed,duration,outcome,status,timeout} of results) {
      const sample = batch[i]
      // A later retry may have landed since the period was read.
      if (sample.at === completed && sample.duration === duration && (outcome === 'pass' || outcome === 'target_failure')) {
        found.set(sample,{attempt,outcome,status,timeoutRecorded:outcome === 'target_failure' && !!timeout})
      }
    }
  }
  const result = (s:LatencySample):Result => found.get(s) ?? {
    attempt:null, outcome:s.slotPassed?'pass':null, status:null, timeoutRecorded:s.slotPassed?false:null,
  }
  function summary(group:LatencySample[]) {
    let passed=0,failed=0,timeouts=0,unknown=0
    let peak:LatencySample|undefined
    for (const sample of group) {
      const {outcome,timeoutRecorded} = result(sample)
      if (outcome === 'pass') {
        passed++
        if (!peak || precedes(sample,peak)) peak = sample
      } else if (outcome === 'target_failure') {
        failed++
        if (timeoutRecorded) timeouts++
      } else unknown++
    }
    return {passed,failed,timeouts,unknown,slowestPass:peak ? {
      slotId:peak.slot,revision:peak.revision,location:peak.probe,locationLabel:peak.locationLabel,at:peak.at,durationMs:peak.duration,
    } : null}
  }
  return {summary,check:(s:LatencySample)=>({slotId:s.slot,revision:s.revision,...result(s)})}
}
