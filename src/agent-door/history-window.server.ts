import {ToolRefusal} from './refusal.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {dayMs} from '../domain/availability-backfill.server.ts'
import {ReportInputError} from '../domain/reports/period.ts'
import {windowBuckets} from '../domain/availability-buckets.server.ts'
import {summarizeAvailability,type ScheduledCheck} from '../domain/availability-rollup.ts'
import {windowMetrics} from '../domain/availability.server.ts'
import {externalCheckResult} from '../domain/state-reason.ts'
import {quietAttempts} from '../domain/quiet-checks.ts'
import {authority,type Context} from './authority.server.ts'
import {incidentRange,invalidRange} from './incident-list.server.ts'

type Request={id:string;from:number;to:number;offset?:number;limit?:number}
type Attempt={slotId:string;probe:string;attempt:number;startedAt:number;completedAt:number;durationMs:number;outcome:string;status:number|null;timeout:number;external:string|null}

// Read only the selected page. A scheduled slot can have runner rows, inline
// Worker attempts, or just a quiet check on the tail or in a flushed bucket.
// Never return assertion text, request details, snapshots or raw events. The external check carries no assertion of the
// monitor's, so its own result is safe.
async function attempts(db:D1Database,id:string,checks:ScheduledCheck[],to:number){
  if(!checks.length)return []
  const keys=checks.map(c=>[c.slotId,c.dueAt,c.intervalMs])
  const rows=await db.prepare(`WITH selected AS (
    SELECT value->>0 AS slot,value->>1 AS due,value->>2 AS interval FROM json_each(?1)
  ), evidence AS (
    SELECT s.id AS slot,o.evidence AS e FROM selected k JOIN slots s ON s.id=k.slot AND s.monitor_id=?2
      JOIN observations o ON o.slot_id=s.id
    UNION ALL
    SELECT k.slot,o.value FROM selected k LEFT JOIN slots s ON s.id=k.slot AND s.monitor_id=?2
      CROSS JOIN json_each(CASE WHEN s.id IS NULL THEN ${quietAttempts('?2','k.slot','k.due','k.interval')}
        ELSE json_extract(s.hosted,'$.attempts') END) o
  )
  SELECT slot AS slotId,e->>'probe' AS probe,e->>'attempt' AS attempt,e->>'startedAt' AS startedAt,
    e->>'completedAt' AS completedAt,e->>'durationMs' AS durationMs,e->>'outcome' AS outcome,
    CASE WHEN json_type(e,'$.status')='integer' THEN e->>'status' END AS status,
    EXISTS(SELECT 1 FROM json_each(e,'$.checks') WHERE value->>'assertion'='timeout' AND value->>'pass'=0) AS timeout,
    e->'canary' AS external
    FROM evidence WHERE e->>'completedAt'<?3 ORDER BY slot,probe,attempt`)
    .bind(JSON.stringify(keys),id,to).all<Attempt>()
  return rows.results
}

type Span={startsAt:number;endsAt:number}
type Expiry={slotId:string;expiresAt:number}

// Excluded time never enters the denominator, even when a suppressed check
// completed during maintenance. Preserve the measurement itself for support.
function observedSpans(coverage:Span|null,maintenance:Span[]){
  if(!coverage)return []
  const spans:Span[]=[]
  let start=coverage.startsAt
  for(const {startsAt,endsAt} of maintenance){
    if(startsAt>=coverage.endsAt)break
    if(startsAt>start)spans.push({startsAt:start,endsAt:startsAt})
    start=Math.max(start,endsAt)
  }
  if(start<coverage.endsAt)spans.push({startsAt:start,endsAt:coverage.endsAt})
  return spans
}

async function windowReport(db:D1Database,id:string,from:number,to:number){
  const buckets=await windowBuckets(db,id,from,to)
  const exclusions=buckets.revisions.flatMap(r=>r.definition.enabled===false?
    [{kind:'paused',revision:r.revision,startsAt:Math.max(from,r.startsAt),endsAt:r.endsAt}]:
    r.maintenance.map(span=>({kind:'maintenance',revision:r.revision,...span})))
  const spans:(Span&{expired?:Expiry})[]=[...exclusions]
  const checks:ScheduledCheck[]=[]
  let previous:Expiry|undefined
  const {totals:[t]}=await summarizeAvailability(buckets,from,to,'day',undefined,check=>{
    const {coverage,expiresAt,slotId}=check
    if(coverage||check.dueAt>=from||(check.completedAt??-1)>=from)checks.push(check)
    if(coverage)spans.push({...coverage,...(coverage.endsAt===expiresAt?{expired:{slotId,expiresAt}}:{})})
    else if(expiresAt!==null&&expiresAt<=from&&!previous)previous={slotId,expiresAt}
  })
  const gaps=[]
  let start=from
  for(const span of spans.sort((a,b)=>a.startsAt-b.startsAt)){
    if(span.startsAt>start)gaps.push({startsAt:start,endsAt:span.startsAt,expired:previous??null})
    if(span.endsAt>start){start=span.endsAt;previous=span.expired}
  }
  if(start<to)gaps.push({startsAt:start,endsAt:to,expired:previous??null})
  return {availability:windowMetrics(t.up,t.notPassing,to-from,t.paused,t.maintenance),
    exclusions,gaps,checks:checks.reverse()}
}

export async function historyWindow(env:Bindings,ctx:Context,{id,from,to,offset=0,limit=50}:Request){
  const explain=(await authority(env,ctx,'read',[id])).kind==='agent',now=Date.now()
  if(from>=to||to>now)throw invalidRange(from,to,now)
  if(to-from>dayMs)throw new ToolRefusal('invalid_range',undefined,{reason:'A window covers at most 24 hours. Read a longer time in parts, or without from and to.'})
  const {availability,exclusions,gaps,checks}=await windowReport(env.DB,id,from,to).catch(error=>{
    if(error instanceof ReportInputError)throw new ToolRefusal(error.code)
    throw error
  })
  const page=checks.slice(offset,offset+limit)
  const evidence=await attempts(env.DB,id,page,to)
  const items=page.map(({coverage,...check})=>({...check,observed:observedSpans(coverage,exclusions),
    attempts:evidence.filter(a=>a.slotId===check.slotId).map(({slotId,timeout,external,...a})=>({...a,timeoutRecorded:!!timeout,...(explain?{externalCheck:external?externalCheckResult(JSON.parse(external)):null}:{})}))}))
  const {answer:incidents}=await incidentRange(env,ctx,{monitorId:id,from,to})
  return {id,from,to,timeZone:'UTC',availability,exclusions,items,totalChecks:checks.length,
    gaps:gaps.slice(offset,offset+limit),totalGaps:gaps.length,
    nextOffset:offset+limit<Math.max(checks.length,gaps.length)?offset+limit:null,
    incidents:{...incidents,items:incidents.items.map(i=>({...i,startedBeforeWindow:i.startedAt<from,
      overlapFrom:Math.max(from,i.startedAt),overlapTo:Math.min(to,i.endedAt??i.historyThrough??to)}))},
    limits:'Scheduled Uptime evidence only. Coverage excludes pauses and maintenance. Gaps and expired evidence are unknown. Incident times are confirmations. No conclusion about individual impact, subscriber delivery or health between observations.'}
}
