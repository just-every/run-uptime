import {hydrateAvailabilityDays} from './availability-backfill.server.ts'
import {HOSTED_RUNNER_ID,HOSTED_TYPES} from './hosted-runner.ts'
import {IndependentSteps} from './independent-steps.ts'
import {QUIET_CONTENT_BYTES} from './quiet-checks.ts'
import {CRON_MINUTE} from './schedule.ts'

// Keeps the store of an installation that has run for months small without taking anything from its history. An agent's
// monitor leaves a slot, an assignment, an observation, a handoff and an audit row for each check. Here the finished part of
// that is stored the short way the Worker's own checks already are. The audit stays as it was written.
// Each step reads and writes a bounded number of rows and remembers how far it got, so an old store shrinks over days, in
// steps of a few milliseconds, after the checks and alerts of their minute. A step that fails is tried again at the next turn.
const DAY=86_400_000
export const STORED_ROWS={handoffs:500,checks:300}
// A repeated key is answered for 30 days (REPLAY_WINDOW_MS); the handoff that carried it stays a day longer.
const HANDOFF_DAYS=31
// A finished check stays a row of its own for two days, and each monitor's newest day always does.
const CHECK_DAYS=2,NEWEST_MS=DAY
// Work is left to gather for a day before a step takes it, so a turn with nothing to do reads one row for each part.
const WAIT_MS=DAY

// Positions are kept in monitoring_watch, which never travels in an archive and which an earlier version leaves alone.
const position=(part:string)=>`stored-history:${part}`
const moved=(db:D1Database,part:string,to:number,now:number)=>db.prepare(`INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,?)
 ON CONFLICT(id) DO UPDATE SET at=excluded.at,outcome=excluded.outcome`).bind(position(part),now,String(to))

type Position={id:string;at:number;outcome:string;newest:number|null}
export async function shrinkStoredHistory(db:D1Database,now:number){
 const steps=new IndependentSteps()
 // The rows above a position are always the newest ones. Without them (their monitor was erased) new rows get lower numbers
 // again, so the position begins again too: what it passes a second time is already stored, or keeps its rows.
 const found=await db.prepare(`SELECT id,at,outcome,CASE id WHEN ?2 THEN (SELECT MAX(rowid) FROM slots)
   WHEN ?1 THEN (SELECT MAX(rowid) FROM uptime_agent_handoffs) END AS newest FROM monitoring_watch WHERE id IN (?1,?2,?3)`)
  .bind(...['handoffs','checks','pages'].map(position)).all<Position>()
 const prior=(part:string)=>found.results.find(row=>row.id===position(part))
 const at=(part:string)=>{const row=prior(part);return row&&Number(row.outcome)<=(row.newest??0)?Number(row.outcome):0}
 await steps.run('stored_history.handoffs',()=>handoffs(db,now,at('handoffs')))
 await steps.run('stored_history.checks',()=>checks(db,now,at('checks')))
 await steps.run('stored_history.pages',()=>repack(db,now,prior('pages'),at('handoffs'),prior('handoffs')?.newest??0))
 steps.report()
}

// A delivered handoff proves that its check was handed over once: its keys do that. The principal and arguments it was
// admitted under stand in the audit row of the same call, so after a day they are not kept a second time.
async function handoffs(db:D1Database,now:number,from:number){
 const oldest=await db.prepare(`SELECT (SELECT delivered_at FROM uptime_agent_handoffs WHERE rowid>? AND delivered_at IS NOT NULL ORDER BY rowid LIMIT 1) AS full,
  (SELECT delivered_at FROM uptime_agent_handoffs WHERE delivered_at IS NOT NULL ORDER BY rowid LIMIT 1) AS kept`).bind(from).first<{full:number|null;kept:number|null}>()
 if(oldest?.full!=null&&oldest.full<=now-DAY-WAIT_MS)await empty(db,now,from)
 // Rows are in the order they were handed over, so the oldest stand first.
 if(oldest?.kept!=null&&oldest.kept<=now-HANDOFF_DAYS*DAY-WAIT_MS)await db.prepare(`DELETE FROM uptime_agent_handoffs WHERE rowid IN (SELECT rowid FROM (
   SELECT rowid,delivered_at FROM uptime_agent_handoffs WHERE delivered_at IS NOT NULL ORDER BY rowid LIMIT ?) WHERE delivered_at<=?)`)
  .bind(STORED_ROWS.handoffs,now-HANDOFF_DAYS*DAY).run()
}
async function empty(db:D1Database,now:number,from:number){
 const window='SELECT rowid AS seq,delivered_at FROM uptime_agent_handoffs WHERE rowid>?1 AND delivered_at IS NOT NULL ORDER BY rowid LIMIT ?2'
 const last=await db.prepare(`SELECT MAX(seq) AS seq FROM (${window}) WHERE delivered_at<=?3`)
  .bind(from,STORED_ROWS.handoffs,now-DAY).first<{seq:number|null}>()
 if(last?.seq)await db.batch([
  db.prepare(`UPDATE uptime_agent_handoffs SET args='{}',principal='{}' WHERE rowid>? AND rowid<=? AND delivered_at<=? AND principal<>'{}'`)
   .bind(from,last.seq,now-DAY),
  moved(db,'handoffs',last.seq,now),
 ])
}

// Emptying a handoff leaves most of its SQLite page unused. Updating the rowid in place lets SQLite
// rebalance that page with its neighbours, keeping the very same row number, fields and unique keys.
// Only visit already emptied rows, behind the ordinary cleanup cursor. A separate position includes rows
// emptied by earlier versions without delaying either cleanup. Skip holes left by expiry or erasure.
const PAGE_INTERVAL=5*CRON_MINUTE
const PAGE_STRIDE=5,MAX_TOUCHES=30
async function repack(db:D1Database,now:number,prior:Position|undefined,through:number,newest:number){
 const turn=Math.floor(now/PAGE_INTERVAL)*PAGE_INTERVAL
 if(!through||prior&&prior.at>=turn)return
 // Save both the position reached and the tail seen then. A busy month followed by a quiet one
 // should not spend a busy month's writes again. Allow three positions per new handoff, one
 // touch even at rest, and at most 30 touches. On upgrade count only positions beyond cleanup.
 const [last=0,tail=through]=prior?prior.outcome.split(':').map(Number):[]
 const from=last<=newest?last:0
 if(from>=through)return
 const touches=Math.min(MAX_TOUCHES,Math.max(1,Math.ceil(3*(newest-tail)/PAGE_STRIDE)))
 const start=await db.prepare('SELECT rowid AS seq FROM uptime_agent_handoffs WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT 1')
  .bind(from,through).first<number>('seq')
 const end=start===null?through:Math.min(through,start+touches*PAGE_STRIDE-1)
 const keys:number[]=[]
 if(start!==null)for(let seq=start;seq<=end;seq+=PAGE_STRIDE)keys.push(seq)
 // Test the same prior turn in both statements of the transaction. Another invocation may have
 // spent this turn or advanced past us since the read. Neither repeat its writes nor move back.
 const id=position('pages'),expected=prior?.at??-1
 await db.batch([
  db.prepare(`UPDATE uptime_agent_handoffs SET rowid=rowid WHERE rowid IN (SELECT value FROM json_each(?)
    WHERE COALESCE((SELECT at FROM monitoring_watch WHERE id=?),-1)=?)
   AND delivered_at>? AND principal='{}' AND args='{}'`).bind(JSON.stringify(keys),id,expected,now-HANDOFF_DAYS*DAY),
  db.prepare(`INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE
   SET at=excluded.at,outcome=excluded.outcome WHERE monitoring_watch.at=?`).bind(id,turn,`${end}:${newest}`,expected),
 ])
}

// A check that passed with nothing to report, stored as a quiet check (quiet-checks.ts) is: its record and its content in its
// availability bucket, one row for many checks, read back as the slot row it was. Only checks the Worker itself made, with one
// passing attempt at each location, that nothing else names: an alert, a failure page, unfinished clean-up. Every other check
// keeps its rows. A monitor's checkpoint must already cover the check, and its newest day stays rows for the readers of the
// newest check. ?1 is where the window begins, ?2 its rows, ?3 the newest due time it may take.
const attempts='(SELECT json_group_array(json(o.evidence)) FROM observations o WHERE o.slot_id=s.id)'
const hosted="json_remove(s.hosted,'$.availability')"
const received=`CAST(json_extract(a.received_times,'$."0"') AS INTEGER)`
// Apply the same size limit to the complete claim before sharing any fields with its immutable revision.
const fullClaim=`CASE WHEN s.hosted IS NULL THEN json_object('runnerId','${HOSTED_RUNNER_ID}',
  'deliveredAt',(SELECT MAX(a.delivered_at) FROM runner_assignments a WHERE a.slot_id=s.id),
  'assignments',(SELECT json_group_object(a.probe,json_set(json_extract(s.definition,'$.assignments.'||json_quote(a.probe)),'$.canaryUrl',a.external_check_url))
   FROM runner_assignments a WHERE a.slot_id=s.id),
  'cronNextDueAt',NULL,'attempts',${attempts},
  'receivedTimes',(SELECT json_group_object(a.probe,json_object('0',${received})) FROM runner_assignments a WHERE a.slot_id=s.id))
 ELSE ${hosted} END`
// A native slot here has one Worker delivery and exactly attempt zero at every probe. Only the actual
// external check URL can differ from the assignment in the revision. Keep that URL even when null,
// and the time this probe's result arrived. Existing readers use the same probe keys, canaryUrl,
// deliveredAt and complete attempts. Already hosted claims keep their own shape and grid information.
const packed=`CASE WHEN s.hosted IS NULL THEN
 (SELECT json_object('deliveredAt',MAX(a.delivered_at),
   'assignments',json_group_object(a.probe,json_object('canaryUrl',a.external_check_url,'receivedAt',${received})),
   'attempts',${attempts}) FROM runner_assignments a WHERE a.slot_id=s.id)
 ELSE ${hosted} END`
const types=HOSTED_TYPES.filter(type=>type!=='heartbeat').map(type=>`'${type}'`).join(',')
const passed=(value:string)=>`json_extract(${value},'$.outcome')='pass' AND json_type(${value},'$.failureSnapshot') IS NULL
 AND COALESCE(json_extract(${value},'$.canary.outcome'),'pass')='pass'`
const settled=`WITH page AS MATERIALIZED (SELECT rowid AS seq,id,monitor_id FROM slots WHERE rowid>?1 ORDER BY rowid LIMIT ?2),
 mine AS MATERIALIZED (SELECT monitor_id AS id,
   (SELECT n.due_at FROM slots n INDEXED BY slots_monitor WHERE n.monitor_id=page_monitors.monitor_id AND n.manual=0 ORDER BY n.due_at DESC LIMIT 1) AS newest,
   (SELECT n.revision FROM slots n INDEXED BY slots_monitor WHERE n.monitor_id=page_monitors.monitor_id AND n.manual=0 ORDER BY n.due_at DESC LIMIT 1) AS revision
  FROM (SELECT DISTINCT monitor_id FROM page) page_monitors
  WHERE NOT EXISTS(SELECT 1 FROM followed_services f WHERE f.monitor_id=page_monitors.monitor_id)),
 named AS MATERIALIZED (SELECT slot_id FROM outbox WHERE monitor_id IN (SELECT id FROM mine)
  UNION SELECT slot_id FROM failure_snapshots WHERE monitor_id IN (SELECT id FROM mine)
  UNION SELECT slot_id FROM cleanup_debt WHERE monitor_id IN (SELECT id FROM mine))
 SELECT page.seq,s.id,s.monitor_id,s.due_at,
  s.manual=0 AND s.status='complete' AND s.lease_owner='' AND s.due_at<mine.newest-${NEWEST_MS} AND m.id IS NOT NULL
  AND s.id=s.monitor_id||':'||s.revision||':'||s.due_at
  AND COALESCE(json_extract(s.definition,'$.type'),'http') IN (${types}) AND json_type(s.definition,'$.catalog') IS NULL
  AND s.definition=(SELECT r.definition FROM revisions r WHERE r.monitor_id=s.monitor_id AND r.revision=s.revision)
  AND (s.revision<mine.revision OR EXISTS(SELECT 1 FROM attempt_checkpoints k WHERE k.monitor_id=s.monitor_id AND k.revision=s.revision AND k.due_at>=s.due_at)
   OR (json_extract(m.hosted_checkpoint,'$.revision')=s.revision AND json_extract(m.hosted_checkpoint,'$.dueAt')>=s.due_at))
  AND s.id NOT IN (SELECT slot_id FROM named)
  AND CASE WHEN s.hosted IS NULL THEN
    (SELECT COUNT(*)=json_array_length(s.definition,'$.probes') AND MIN(a.runner_id='${HOSTED_RUNNER_ID}')=1 AND MIN(a.delivered_at)=MAX(a.delivered_at)
      AND MIN(a.runner_id IS json_extract(s.definition,'$.assignments.'||json_quote(a.probe)||'.runnerId'))=1
      AND COUNT(json_extract(a.received_times,'$."0"'))=COUNT(*) FROM runner_assignments a WHERE a.slot_id=s.id)
    AND (SELECT COUNT(*)=json_array_length(s.definition,'$.probes') AND MIN(o.attempt=0 AND ${passed('o.evidence')})=1 FROM observations o WHERE o.slot_id=s.id)
   ELSE json_extract(s.hosted,'$.runnerId')='${HOSTED_RUNNER_ID}' AND json_array_length(s.hosted,'$.attempts')=json_array_length(s.definition,'$.probes')
    AND (SELECT MIN(json_extract(o.value,'$.attempt')=0 AND ${passed('o.value')})=1 FROM json_each(s.hosted,'$.attempts') o)
    AND NOT EXISTS(SELECT 1 FROM observations o WHERE o.slot_id=s.id) AND m.hosted_slot IS NOT s.id
    AND json_type(m.hosted_availability_tail,'$.'||json_quote(s.id)) IS NULL END
  AND length(CAST(${fullClaim} AS BLOB))<=${QUIET_CONTENT_BYTES} AS quiet
 FROM page CROSS JOIN slots s ON s.id=page.id LEFT JOIN mine ON mine.id=s.monitor_id LEFT JOIN monitors m ON m.id=s.monitor_id ORDER BY page.seq`
type Settled={seq:number;id:string;monitor_id:string;due_at:number;quiet:number|null}
async function checks(db:D1Database,now:number,from:number){
 const cutoff=now-CHECK_DAYS*DAY
 // The Worker stores an owner's passing checks this way at once. Only an agent's checks add rows each day: a store without them
 // has nothing that grows here, and is left as it is.
 const oldest=await db.prepare('SELECT due_at FROM slots WHERE rowid>? AND EXISTS(SELECT 1 FROM uptime_agent_handoffs) ORDER BY rowid LIMIT 1').bind(from).first<number>('due_at')
 if(oldest===null||oldest>cutoff-WAIT_MS)return
 const {results}=await db.prepare(settled).bind(from,STORED_ROWS.checks).all<Settled>()
 const open=results.findIndex(row=>row.due_at>cutoff),page=open<0?results:results.slice(0,open)
 if(!page.length)return
 const quiet=page.filter(row=>row.quiet===1)
 // A day from before the availability buckets is rebuilt from its slots once, when it is first read: do that first.
 const days=new Map<string,[number,number]>()
 for(const row of quiet){const known=days.get(row.monitor_id);days.set(row.monitor_id,[Math.min(known?.[0]??row.due_at,row.due_at),Math.max(known?.[1]??row.due_at,row.due_at)])}
 for(const [monitor,[first,last]] of days)await hydrateAvailabilityDays(db,monitor,first,last,[])
 const ids=JSON.stringify(quiet.map(row=>row.id)),chosen='SELECT value FROM json_each(?)'
 await db.batch([
  ...(quiet.length?[
   db.prepare(`INSERT INTO availability_buckets(monitor_id,starts_at,slots,checks)
    SELECT b.monitor_id,b.starts_at,jsonb_group_object(b.slot_key,b.record),
     jsonb_group_object(b.slot_key,jsonb(json_array(s.lease_until,s.missed_count,json(${packed}))))
    FROM json_each(?) chosen CROSS JOIN slots s ON s.id=chosen.value CROSS JOIN availability_bucket_slots b ON b.slot_key=s.id
    GROUP BY b.monitor_id,b.starts_at
    ON CONFLICT(monitor_id,starts_at) DO UPDATE SET slots=jsonb_patch(slots,excluded.slots),
     checks=CASE WHEN checks IS NULL THEN excluded.checks ELSE jsonb_patch(checks,excluded.checks) END,version=excluded.version`).bind(ids),
   db.prepare(`DELETE FROM observations WHERE slot_id IN (${chosen})`).bind(ids),
   db.prepare(`DELETE FROM runner_assignments WHERE slot_id IN (${chosen})`).bind(ids),
   db.prepare(`DELETE FROM slots WHERE id IN (${chosen})`).bind(ids),
  ]:[]),
  moved(db,'checks',page[page.length-1].seq,now),
 ])
}
