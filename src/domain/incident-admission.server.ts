import type {Bindings} from './control.server.ts'
import {attemptSnapshot} from './attempt-checkpoint.server.ts'
import {projectRecentAttempts} from './attempt-projection.ts'
import {overviewClock} from './overview-refresh.server.ts'
// @ts-ignore Shared calendar, including DST and quick edits.
import {activeMaintenance,intervals} from './planned-maintenance.mjs'

// SQLite's %f gives SS.SSS. Avoid truncating a floating Julian-day conversion.
export const sqlNow="(unixepoch('now')*1000+CAST(substr(strftime('%f','now'),4,3) AS INTEGER))"
export const incidentKind=(job='j')=>`json_extract(${job}.event,'$.kind') IN ('trigger','reminder','recovery')`
const monitor=(job:string)=>`json_extract(${job}.event,'$.monitorId')`
const key=(job:string)=>`json_extract(${job}.event,'$.incidentKey')`
type Proof={id:string,revision:number,generation:number,hosted:number,from:number,until:number,opening:string|null}
type Revision={revision:number,previous:number,created_at:number,definition:string}

// The last poll may predate an entire window, including its cancellation.
// Inspect only the open incident's revisions. A gap requires current evidence.
function crossed(history:Revision[],opening:any,now:number){
 if(!opening||history[0]?.revision!==opening.monitorRevision)return true
 return history.some((r,i)=>{
  const end=history[i+1]?.created_at??now+1
  // Check the predecessor explicitly. Name edits can separate adjacent
  // operational revisions, while a real gap still needs fresh evidence.
  if(end<=r.created_at||(i>0&&r.previous!==history[i-1].revision))return true
  return intervals(JSON.parse(r.definition),Math.max(opening.observedAt,r.created_at),end).length>0
 })
}

// An outage from before the work is not the work's: its later contacts and reminders go on during the window, while checks
// still see it. They wait when the window pauses the checks, for nothing says it goes on, and when the planned window
// began before the outage (saved after the work had started), for then the work may have caused it.
function heldByWork(definition:any,opening:any,now:number){
 const planned=activeMaintenance({...definition,maintenanceUntil:0},now)
 return planned?.mode==='pause'||planned?.startsAt<=opening?.observedAt
}

// Scope the snapshot to live work. Polling passes a relation of eligible monitors
// into SQL before LIMIT. Claims and grants rebuild it for just the named job.
export async function incidentProof(env:Bindings,id?:string){
 const scope=id===undefined?`SELECT ${monitor('j')} FROM notification_jobs j
   WHERE j.state IN ('queued','sending') AND ${incidentKind()}
    AND NOT EXISTS(SELECT 1 FROM integration_deliveries done
     WHERE done.namespace='uptime-notifications' AND done.id=j.id AND done.state NOT IN ('queued','sending'))
   UNION SELECT monitor_id FROM alert_contact_schedules WHERE next_at IS NOT NULL
   UNION SELECT monitor_id FROM alert_fallback_chains WHERE ended_at IS NULL`:
  `SELECT ${monitor('j')} FROM notification_jobs j WHERE j.id=? AND ${incidentKind()}`
 const rows=await env.DB.prepare(`SELECT m.id,m.revision,m.definition,m.state,g.generation,m.hosted_generation hosted,
   (SELECT event FROM outbox o WHERE o.monitor_id=m.id AND o.kind='trigger'
     AND json_extract(o.event,'$.incidentKey')=json_extract(m.state,'$.incidentKey') ORDER BY rowid DESC LIMIT 1) opening,
   (SELECT json_group_array(json_object('revision',revision,'previous',previous_revision,'created_at',created_at,'definition',definition))
    FROM (SELECT revision,previous_revision,created_at,definition FROM check_revisions WHERE monitor_id=m.id
     AND revision>=COALESCE(json_extract(m.state,'$.incidentRevision'),m.revision) ORDER BY revision DESC LIMIT 32)) history
   FROM checking_monitors m JOIN evidence_generation g ON g.monitor_id=m.id WHERE m.id IN (${scope})`)
   .bind(...(id===undefined?[]:[id])).all<any>()
 const now=Date.now(),proofs:Proof[]=[]
 for(const row of rows.results){
  const definition=JSON.parse(row.definition),state=JSON.parse(row.state)
  // The proof starts on the aligned minute but lasts until its next real edge.
  // A minute-aligned end would refuse a grant issued just before :00.
  const clock=overviewClock(now),ahead=overviewClock(now,true)
  clock.maintenance(definition);ahead.maintenance(definition)
  // Bound the history read even for long incidents. If it does not
  // reach the opening, crossed() requires fresh confirmation.
  const history:Revision[]=JSON.parse(row.history).reverse()
  const latest=history.at(-1)
  if(!latest||latest.revision!==row.revision||latest.definition!==row.definition)continue
  const opened=JSON.parse(row.opening)
  let opening=state.notificationOpen&&!heldByWork(definition,opened,now)?state.incidentKey:null
  if(opening&&crossed(history,opened,now)){
   const snapshot=await attemptSnapshot(env,row.id,row.revision,definition,now,undefined,true)
   const edges=[clock.attempts(definition,snapshot.slots),ahead.attempts(definition,snapshot.slots)]
   const projected=projectRecentAttempts(definition,snapshot.slots,snapshot.observations,now,snapshot.checkpoint,
    {at:t=>edges.forEach(e=>e.at(t)),evidence:visible=>edges.forEach(e=>e.evidence(visible))})
   if(!definition.enabled||snapshot.generation!==row.generation||snapshot.hostedGeneration!==row.hosted||
    projected.targetState!=='Failing'||projected.coverageState!=='Complete'||!projected.regions.every((r:any)=>r.terminal))opening=null
  }
  const {validFrom}=clock.interval(),{expiresAt}=ahead.interval()
  proofs.push({id:row.id,revision:row.revision,generation:row.generation,hosted:row.hosted,
   from:Math.max(validFrom,latest.created_at),until:expiresAt,opening})
 }
 return {json:JSON.stringify(proofs),until:proofs[0]?.until??0,now}
}

// The clock and both evidence generations are checked by the statement that
// spends the proof. A recovery is for the *previous* accepted opening.
export function incidentReady(job='j'){
 return `(NOT (${incidentKind(job)}) OR EXISTS(
  SELECT 1 FROM json_each(?) p JOIN checking_monitors m ON m.id=p.value->>'id'
   JOIN evidence_generation g ON g.monitor_id=m.id
  WHERE m.id=${monitor(job)} AND m.revision=p.value->>'revision'
   AND g.generation=p.value->>'generation' AND m.hosted_generation=p.value->>'hosted'
   AND ${sqlNow}>=p.value->>'from' AND ${sqlNow}<p.value->>'until'
   AND (json_extract(${job}.event,'$.kind')='recovery' OR
    (p.value->>'opening'=${key(job)} AND json_extract(m.state,'$.incidentKey')=${key(job)}
      AND json_extract(m.state,'$.notificationOpen')=1))))`
}
