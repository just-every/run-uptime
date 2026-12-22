import type {Bindings} from './control.server.ts'
import {HOSTED_RUNNER_ID,hostedInstallation} from './hosted-runner.ts'
import {cronErrorClass} from './cron-telemetry.server.ts'
import {ensureNotificationCustody} from './notification-credentials.server.ts'
import {ownerAccount} from './owner-account.server.ts'
import {mailSender} from './mail.server.ts'
import type {NotificationEvent} from './notification-content.ts'
// @ts-ignore Shared five-field cron calendar.
import {nextHeartbeatOccurrence} from './heartbeat-cron.mjs'

// What the scheduled run records about itself, in monitoring_watch:
//  run-complete, run-partial   the latest run in which everything worked, or something did not; outcome is its cron expression
//  run-failing:PART            a part that has not worked since `at`; outcome is the error class, after `told:WAY:` once the owner heard
//  run-notice:AT:KIND          a message still owed to the owner; `at` is when it may next be sent
//  run-quiet:PART              when the owner last heard that PART works again
// `monitoring_watch` never travels in an archive, so none of this binds another release.
const FAILING='run-failing:',NOTICE='run-notice:',QUIET='run-quiet:'
const COMPLETE='run-complete',PARTIAL='run-partial'
const between=(prefix:string,column='id')=>`${column}>='${prefix}' AND ${column}<'${prefix.slice(0,-1)};'`
const CHECK='check:'
/** One monitor's check that ended without a result because Uptime itself failed, not its target. */
export const checkPart=(monitorId:string)=>CHECK+monitorId
const PARTS:Record<string,string>={
 checks:'Starting the checks that are due',
 alerts:'Sending alerts',
 upkeep:'Reports, alert drills and watches',
 housekeeping:'Clearing out expired records',
}
export type RunFailure={part:string;errorClass:string}

const MINUTE=60000
// One bad minute is shown but not sent: the owner hears once the same part has failed for this long. A part that works and fails in
// turns is told of again only after an hour, however often it turns.
const TELL_AFTER=2*MINUTE,QUIET_FOR=60*MINUTE
/** When a run is overdue: two scheduled times have passed without one, and three minutes more. */
function overdueAt(at:number,cron:string){
 const fields=cron.trim().split(/\s+/)
 // Cloudflare numbers weekdays differently and takes names, so such a schedule is never judged.
 if(cron&&(fields.length!==5||fields[4]!=='*'))return null
 try{const settings={cron:cron||'* * * * *',timeZone:'UTC'};return nextHeartbeatOccurrence(settings,nextHeartbeatOccurrence(settings,at))+3*MINUTE as number}
 catch{return null}
}

type Row={id:string;at:number;outcome:string;name:string|null;interval:number|null;settled:number;gone:number}
// A check is over its failure once a later result was accepted, or nobody wants it any more.
const failingRows=`SELECT w.id,w.at,w.outcome,json_extract(m.definition,'$.name') AS name,json_extract(m.definition,'$.intervalMs') AS interval,
  w.id NOT GLOB '${FAILING}${CHECK}*' OR m.id IS NULL OR json_extract(m.definition,'$.enabled')=0
   OR COALESCE(json_extract(m.state,'$.evaluatedAt'),0)>w.at AS settled,
  w.id GLOB '${FAILING}${CHECK}*' AND (m.id IS NULL OR json_extract(m.definition,'$.enabled')=0) AS gone
 FROM monitoring_watch w LEFT JOIN monitors m ON m.id=substr(w.id,${(FAILING+CHECK).length+1}) WHERE ${between(FAILING,'w.id')} ORDER BY w.at,w.id`
// Everything the run recorded, in one short range: an ordinary minute reads nothing more.
const recorded=`SELECT id,at,outcome FROM monitoring_watch WHERE id>='run-' AND id<'run.'`
type Recorded={id:string;at:number;outcome:string}
const latestRuns=(rows:Recorded[])=>rows.filter(row=>row.id===COMPLETE||row.id===PARTIAL).sort((a,b)=>b.at-a.at)
/** Columns that change when what the owner sees of the schedule may have: a part fails or works again, or runs stop or resume. An
 * ordinary run changes neither. `?` is the time before which the latest run is an old one. */
export const scheduleVersion=`(SELECT group_concat(id||':'||at) FROM (SELECT id,at FROM monitoring_watch WHERE ${between(FAILING)} ORDER BY id)) AS failing,
    (SELECT MAX(at) FROM monitoring_watch WHERE id IN('${COMPLETE}','${PARTIAL}') HAVING MAX(at)<?) AS stopped`
/** Failures that keep the external heartbeat and the healthy digest silent. One monitor's own check does not, and neither does
 * clean-up, which stops neither checks nor alerts. */
export const openFailures=`SELECT id FROM monitoring_watch WHERE ${between(FAILING)} AND id NOT GLOB '${FAILING}${CHECK}*' AND id<>'${FAILING}housekeeping'`

const describe=(id:string,name:string|null)=>{
 const part=id.slice(FAILING.length)
 return part.startsWith(CHECK)?{part:'check',monitorId:part.slice(CHECK.length),name:`The check of ${name??'a monitor'}`}:{part,name:PARTS[part]??part}
}
const iso=(at:number)=>new Date(at).toISOString()
const plainClass=(outcome:string)=>outcome.replace(/^told:[a-z]+:/,'')

export function recordFailure(db:D1Database,{part,errorClass}:RunFailure,now:number){
 return db.prepare('INSERT OR IGNORE INTO monitoring_watch(id,at,outcome) VALUES(?,?,?)').bind(FAILING+part,now,errorClass)
}

type Item={name:string;since:number;errorClass:string}
type Notice={kind:'open'|'over'|'gap';way:string;parts:Item[];dropped?:string[];still?:string[];from?:number;to?:number;lastComplete?:number|null}

/** Ends a scheduled run: records whether everything worked, and tells the owner once when a failure lasts and once when it is over. */
export async function finishRun(env:Bindings,cron:string,failures:RunFailure[]){
 const db=env.DB,now=Date.now(),parts=new Map(failures.map(failure=>[failure.part,failure.errorClass]))
 const write=(id:string,at:number,outcome:string)=>db.prepare('INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,outcome=excluded.outcome').bind(id,at,outcome)
 // One statement however many monitors failed: a run has a bounded number of database calls.
 const [before]=await db.batch<Recorded>([
  db.prepare(recorded),
  write(parts.size?PARTIAL:COMPLETE,now,cron),
  ...(parts.size?[db.prepare(`INSERT OR IGNORE INTO monitoring_watch(id,at,outcome) SELECT '${FAILING}'||json_extract(value,'$.part'),?,json_extract(value,'$.errorClass') FROM json_each(?)`).bind(now,JSON.stringify(failures))]:[]),
 ])
 const previous=latestRuns(before.results),last=previous[0]
 const owed=before.results.filter(row=>row.id.startsWith(NOTICE)).sort((a,b)=>a.at-b.at).slice(0,5)
 const rows=parts.size||before.results.some(row=>row.id.startsWith(FAILING))?(await db.prepare(failingRows).all<Row>()).results:[]
 const lastComplete=previous.find(row=>row.id===COMPLETE)?.at??null
 const due=last?overdueAt(last.at,last.outcome):null
 const gap=due!==null&&now>due&&hostedInstallation(env)
 if(!rows.length&&!owed.length&&!gap)return

 const over=(row:Row)=>row.settled&&!parts.has(row.id.slice(FAILING.length))
 const open=rows.filter(row=>!over(row)),closed=rows.filter(over)
 const told=closed.filter(row=>row.outcome.startsWith('told:'))
 const item=(row:Row)=>({name:describe(row.id,row.name).name,since:row.at,errorClass:plainClass(row.outcome)})
 const notices:{id:string;notice:Notice}[]=owed.map(row=>({id:row.id,notice:JSON.parse(row.outcome)}))
 const statements:D1PreparedStatement[]=[]
 const each=(sql:string,values:string[],...first:unknown[])=>{if(values.length)statements.push(db.prepare(sql).bind(...first,JSON.stringify(values)))}
 const owe=(id:string,notice:Notice)=>{
  if(notices.some(row=>row.id===id))return
  statements.push(db.prepare('INSERT OR IGNORE INTO monitoring_watch(id,at,outcome) VALUES(?,?,?)').bind(id,now,JSON.stringify(notice)))
  notices.push({id,notice})
 }
 each('DELETE FROM monitoring_watch WHERE id IN(SELECT value FROM json_each(?))',closed.map(row=>row.id))
 if(told.length){
  owe(`${NOTICE}${told[0].at}:over`,{kind:'over',way:told[0].outcome.split(':')[1],parts:told.filter(row=>!row.gone).map(item),dropped:told.filter(row=>row.gone).map(row=>item(row).name),still:open.map(row=>item(row).name)})
  each(`INSERT INTO monitoring_watch(id,at,outcome) SELECT '${QUIET}'||value,?,'over' FROM json_each(?) WHERE 1 ON CONFLICT(id) DO UPDATE SET at=excluded.at`,told.map(row=>row.id.slice(FAILING.length)),now)
 }
 const way=await ownerWay(env,parts.has('alerts'))
 if(gap&&way)owe(`${NOTICE}${last.at}:gap`,{kind:'gap',way,parts:[],from:last.at,to:now})
 const heard=new Set(before.results.filter(row=>row.id.startsWith(QUIET)&&row.at>now-QUIET_FOR).map(row=>row.id.slice(QUIET.length)))
 const untold=open.filter(row=>!row.outcome.startsWith('told:')&&!heard.has(row.id.slice(FAILING.length)))
 // One monitor's check is told once its next one has not succeeded either.
 if(way&&untold.some(row=>now-row.at>=TELL_AFTER+(row.interval??0))){
  owe(`${NOTICE}${untold[0].at}:open`,{kind:'open',way,parts:untold.map(item),lastComplete})
  each("UPDATE monitoring_watch SET outcome='told:'||?||':'||outcome WHERE outcome NOT GLOB 'told:*' AND id IN(SELECT value FROM json_each(?))",untold.map(row=>row.id),way)
 }
 if(statements.length)await db.batch(statements)
 for(const {id,notice} of notices)await send(env,id,notice,now)
}

// Only people are told: a webhook's receiver knows outages of monitors, not of Uptime.
const proven=`SELECT d.id FROM notification_destinations d WHERE d.enabled=1 AND d.deleted_at IS NULL AND d.kind IN('email','slack') AND EXISTS(SELECT 1 FROM alert_drills p
  WHERE p.destination_id=d.id AND p.credential_id=d.credential_id AND p.confirmed_at IS NOT NULL)`
/** An address or Slack channel whose recipient confirmed a drill, or else the owner's sign-in address. That address also stands in while alerts cannot leave. */
async function ownerWay(env:Bindings,alertsFail:boolean){
 let mail=false
 try{mail=Boolean(mailSender(env))}catch{}
 if(mail&&alertsFail)return 'mail'
 return await env.DB.prepare(proven+' LIMIT 1').first()?'alerts':mail?'mail':null
}

// A warning stays short however many monitors it is about: an archive takes no more than 4,096 characters.
const NAMED=10
const named=(names:string[])=>[...names.slice(0,NAMED),...(names.length>NAMED?[`and ${names.length-NAMED} more`]:[])].join('; ')
function wording(notice:Notice){
 const list=named(notice.parts.map(part=>`${part.name} (since ${iso(part.since)}, ${part.errorClass})`))
 if(notice.kind==='gap')return {title:'Uptime did not run for a while',explanation:`Uptime's schedule did not run between ${iso(notice.from!)} and ${iso(notice.to!)}. It is running again. Nothing was checked and no alert was sent in that time, so it counts as Unknown, not as up.`}
 if(notice.kind==='over'){
  const still=notice.still?.length?` Still failing: ${named(notice.still)}.`:''
  const dropped=notice.dropped?.length?` No longer checked because it was paused or removed, which is not a recovery: ${named(notice.dropped)}.`:''
  return {title:!notice.parts.length?'A failing check is no longer run':still?'Part of Uptime works again':'Uptime works again',explanation:`${list?`Working again: ${list}.`:''}${dropped}${still}`.trim()}
 }
 const effect=notice.parts.every(part=>part.name===PARTS.housekeeping)?'Checks and alerts go on as before.':'A monitor without a fresh result reads Unknown, not up.'
 return {title:'Part of Uptime has stopped working',explanation:`Failing: ${list}. The last run in which everything worked was ${notice.lastComplete?iso(notice.lastComplete):'not recorded'}. ${effect} This is about Uptime itself and says nothing about your sites. You get one more message when it works again.`}
}

/** Mails the owner's sign-in address. The message is taken off the list before it leaves, so it is handed over at most once, and put
 * back only when the provider refused it. */
async function mail(env:Bindings,noticeId:string,subject:string,text:string,now:number){
 const sender=mailSender(env),owner=sender&&await ownerAccount(env)
 if(!sender||!owner){await env.DB.prepare('DELETE FROM monitoring_watch WHERE id=?').bind(noticeId).run();return}
 const taken=await env.DB.prepare('DELETE FROM monitoring_watch WHERE id=? AND at<=? RETURNING outcome').bind(noticeId,now).first<{outcome:string}>()
 if(!taken)return
 let refused=false
 try{
  const result=await sender.send({deliveryId:`scheduled-run:${noticeId.slice(NOTICE.length)}`,from:env.MAIL_FROM,to:[owner.email],subject,text})
  refused=result.status==='rejected'||result.status==='rate_limited'
 }catch{/* What became of it is unknown: it is not sent again. */}
 if(refused)await env.DB.prepare('INSERT OR IGNORE INTO monitoring_watch(id,at,outcome) VALUES(?,?,?)').bind(noticeId,now+5*MINUTE,taken.outcome).run()
}

async function send(env:Bindings,noticeId:string,notice:Notice,now:number){
 const {title,explanation}=wording(notice)
 if(notice.way==='mail'){
  await mail(env,noticeId,title,explanation+(env.UPTIME_ORIGIN?`\n\n${env.UPTIME_ORIGIN}/app`:''),now)
  return
 }
 // The form of a stopped checker's warning, also for the message that it is over: releases before this one refuse to export any other.
 const id=`checker-stopped:schedule:${noticeId.slice(NOTICE.length)}`
 const event:NotificationEvent={schemaVersion:2,id,kind:'checker_stopped',eventType:'uptime.location.stopped',incidentKey:null,state:'warning',
  title,monitorId:null,monitorRevision:null,monitorName:'Uptime',url:'',slotId:null,observedAt:now,visibility:'private',evidenceRef:'/health',explanation,probes:[],consoleUrl:env.UPTIME_ORIGIN??''}
 await ensureNotificationCustody(env)
 await env.DB.batch([
  env.DB.prepare(`INSERT OR IGNORE INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at)
   SELECT ?||':'||id,?,id,name,kind,credential_id,?,? FROM notification_destinations WHERE id IN(${proven})`).bind(id,id,JSON.stringify(event),now),
  env.DB.prepare('DELETE FROM monitoring_watch WHERE id=?').bind(noticeId),
 ])
}

export type ScheduleStatus={
 /** `stopped`: no run when two were due. `failing`: runs happen but `failing` names what does not work. `unknown`: none recorded yet. */
 state:'running'|'failing'|'stopped'|'unknown';lastRunAt:number|null;lastCompleteRunAt:number|null
 failing:{part:string;monitorId?:string;name:string;since:number;errorClass:string}[];explanation:string|null
}
export type Schedule=ScheduleStatus&{staleAt:number|null;checksStopped:boolean}

/** What the scheduled run last recorded about itself, judged now. */
export async function readSchedule(env:Pick<Bindings,'DB'|'RER_DEMO'>,now:number):Promise<Schedule>{
 const saved=(await env.DB.prepare(recorded).all<Recorded>()).results,rows=latestRuns(saved),last=rows[0]
 const failed=saved.some(row=>row.id.startsWith(FAILING))?(await env.DB.prepare(failingRows).all<Row>()).results:[]
 const failing=failed.filter(row=>!row.settled||!row.id.startsWith(FAILING+CHECK)).map(row=>({...describe(row.id,row.name),since:row.at,errorClass:plainClass(row.outcome)}))
 const staleAt=last&&env.RER_DEMO!=='1'?overdueAt(last.at,last.outcome):null
 return judged({failing,staleAt,lastRunAt:last?.at??null,lastCompleteRunAt:rows.find(row=>row.id===COMPLETE)?.at??null},now)
}
function judged(facts:Pick<Schedule,'failing'|'staleAt'|'lastRunAt'|'lastCompleteRunAt'>,now:number):Schedule{
 const {failing,lastRunAt,staleAt}=facts,stopped=staleAt!==null&&now>staleAt
 const state=lastRunAt===null?'unknown':stopped?'stopped':failing.length?'failing':'running'
 const explanation=state==='stopped'?`Uptime's schedule has not run since ${iso(lastRunAt!)}. Nothing is checked and no alert is sent until it runs again.`:
  state==='failing'?`Not working: ${failing.map(row=>`${row.name} (since ${iso(row.since)})`).join('; ')}.`:null
 return {...facts,state,explanation,checksStopped:stopped||failing.some(row=>row.part==='checks')}
}
/** The answer for one reader: checks of monitors they cannot see are left out. */
export function scheduleFor(schedule:Schedule,now:number,visible:(monitorId:string)=>boolean=()=>true):ScheduleStatus{
 const {staleAt:_edge,checksStopped:_flag,...status}=judged({...schedule,failing:schedule.failing.filter(row=>row.monitorId===undefined||visible(row.monitorId))},now)
 return status
}
/** While a monitor's checks do not run, its last result counts for one interval only: after that nobody knows. */
export function currentDefinition<T>(definition:T,schedule:Schedule,id:string):T{
 const d=definition as any
 if(!schedule.checksStopped&&!schedule.failing.some(row=>row.monitorId===id)||d.freshnessMs<=d.intervalMs||!Object.values(d.assignments??{}).some((a:any)=>a?.runnerId===HOSTED_RUNNER_ID))return definition
 return {...d,freshnessMs:d.intervalMs}
}
export const runFailure=(part:string,error:unknown):RunFailure=>({part,errorClass:cronErrorClass(error)})
