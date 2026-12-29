import type {Bindings} from '../control.server.ts'
import type {RouteSample} from '../alert-route-filters.ts'
import {alertRouteSampler} from '../alert-routes.server.ts'
import {mailSimulated} from '../mail.server.ts'
import {windowBuckets} from '../availability-buckets.server.ts'
import {summarizeAvailability} from '../availability-rollup.ts'
import {switchedOnDefinitions} from '../runner-registration.server.ts'
import {joinedReads} from '../joined-reads.ts'
import {incidentEnd,endingOf,overlapsFrom} from '../incidents.server.ts'
import {ReportInputError} from '../reports/period.ts'
import {sourceInstant} from '../source-history/model.ts'
import type {Span} from '../source-history/segments.server.ts'
import {PERIOD_DAYS,comparableMonitors,monitorAddress,oldHistory,type OldOutage,type Watched} from './history.server.ts'
import {failureWords,met,slowNotice,type Failed} from './failures.ts'
import {replay,timings,type Budget} from './replay.ts'
import {duration,people,report,type Case,type Outcome,type Told,type Untold} from './report.ts'
// @ts-ignore Shared maintenance calendar.
import {activeMaintenance,intervals} from '../planned-maintenance.mjs'

const DAY=86400000,MINUTE=60000,NATIVE_LIMIT=1000,REPLAY_CHECKS=60000
/** Outages without an incident are each looked up in the check record, a few days of checks at a time to fit in memory. */
const RECORD_LOOKUPS=120,LOOKUPS_TOGETHER=40
/** How often one run may ask D1, a batch counting once. The agent door asks up to 31 times around it, and a free Cloudflare
 * plan allows 50 for the whole request. */
const RUN_READS=17
/** Dry runs kept for the owner to open again. */
const KEPT=20

type Native={id:string;monitor_id:string;startedAt:number;endedAt:number|null;historyThrough?:number;alertAt:number|null;
 /** An alert was made for at least one contact. Without one, no contact was on when the incident opened. */
 told:boolean
 /** This copy only recorded an email about it and sent none. */
 onlyRecorded:boolean}
const SENDS_NONE='this copy runs on one computer and sends no email'
/** The incidents Uptime's own checks raised, with the first time a contact's provider accepted the alert. An email that a local
 * copy recorded and never sent told nobody. */
async function nativeIncidents(env:Bindings,from:number,to:number):Promise<Native[]>{
 const sent=mailSimulated(env)?"j.code IS NOT 'mail_development'":'1'
 const rows=(await env.DB.prepare(`SELECT * FROM (SELECT o.id,o.monitor_id,json_extract(o.event,'$.observedAt') AS started_at,${endingOf('o')} AS ending,
   (SELECT MIN(COALESCE((SELECT MIN(a.finished_at) FROM integration_attempts a WHERE a.namespace='uptime-notifications' AND a.delivery_id=j.id
     AND json_extract(a.outcome,'$.kind')='accepted'),CASE WHEN j.state='accepted' THEN j.finished_at END)) FROM notification_jobs j WHERE j.event_id=o.id AND ${sent}) AS alert_at,
   EXISTS(SELECT 1 FROM notification_jobs j WHERE j.event_id=o.id AND NOT (${sent})) AS recorded,
   EXISTS(SELECT 1 FROM notification_jobs j WHERE j.event_id=o.id) AS told
  FROM outbox o WHERE o.kind='trigger' AND json_extract(o.event,'$.observedAt')<?1)
  WHERE ${overlapsFrom('ending','started_at')} ORDER BY started_at,id LIMIT ?`).bind(to,from,from,NATIVE_LIMIT+1).all<any>()).results
 if(rows.length>NATIVE_LIMIT)throw new ReportInputError(`Uptime raised more than ${NATIVE_LIMIT} incidents in this period. Choose a shorter period.`,'period_too_long')
 return rows.map(row=>{
  const {end,historyThrough}=incidentEnd(row.ending)
  return {id:row.id,monitor_id:row.monitor_id,startedAt:row.started_at,endedAt:end?.observedAt??null,historyThrough,alertAt:row.alert_at,told:Boolean(row.told),onlyRecorded:row.alert_at===null&&Boolean(row.recorded)}
 })
}

const overlaps=(a:{startedAt:number;endedAt:number|null;historyThrough?:number},from:number,to:number,slack=0)=>
 a.startedAt<=to+slack&&(a.historyThrough===undefined?(a.endedAt??Infinity)>=from-slack:a.historyThrough>from||a.startedAt===from)
/** The incident that answers for an outage: the first one it brought about, or else the one already open when it began. */
function answering<T extends {startedAt:number;endedAt:number|null}>(incidents:T[],from:number,to:number,slack:number){
 const near=incidents.filter(i=>overlaps(i,from,to,slack))
 return near.find(i=>i.startedAt>=from-slack)??near[0]
}

type Sampler=ReturnType<Awaited<ReturnType<typeof alertRouteSampler>>>
/** The replay asks about the same minutes again and again, and quiet hours are worked out minute by minute. */
function remembered(sampler:Sampler):Sampler{
 const known=new Map<string,ReturnType<Sampler>>()
 return sample=>{const key=JSON.stringify(sample);if(!known.has(key))known.set(key,sampler(sample));return known.get(key)!}
}
type Hearing={at:number|null;why:string;told:Told[];untold:Untold[]}
const fullMinute=(at:number)=>Math.ceil(at/MINUTE)*MINUTE
/** What the saved alert route would do with an incident, contact by contact. The scheduled run of the next full minute sends
 * an alert: the check that opens an incident is accepted after the run that asked for it. At that minute the contact's delay
 * must be over, and neither quiet hours nor planned maintenance may hold it. One held past the end of the incident is never
 * sent. After maintenance the alert also needs a check that still fails: `failing` says what the last check before a minute
 * found, or null when none has run since the maintenance stopped them. */
function hearing(sampler:Sampler,definition:any,incident:{startedAt:number;endedAt:number|null},to:number,failing:(at:number)=>boolean|null,kind:RouteSample['kind']='trigger'):Hearing{
 const sample:RouteSample={kind,regions:definition.probes,at:incident.startedAt},end=incident.endedAt??to
 const {recipients}=sampler(sample),chosen=recipients.filter((r:any)=>r.selected),contacts=chosen.filter((r:any)=>r.eligible)
 const told:Told[]=[],untold:Untold[]=chosen.filter((r:any)=>!r.eligible).map((r:any)=>({id:r.id,name:r.name,why:r.reason==='email_simulated'?SENDS_NONE:'not ready to be told'}))
 if(!contacts.length)return {at:null,why:chosen.some((r:any)=>r.reason==='email_simulated')?`nobody is told, because ${SENDS_NONE}`:'no contact on today\'s alert route is ready to be told',told,untold}
 for(const {id,name,contactSettings:{delayMinutes}} of contacts){
  let at=fullMinute(incident.startedAt+delayMinutes*MINUTE),why=delayMinutes?`due only after a delay of ${delayMinutes} min`:'due only in the next full minute, when alerts are sent'
  while(at<=end){
   const window=activeMaintenance(definition,at)
   if(window){at=fullMinute(window.endsAt);why='held by planned maintenance';continue}
   const quiet=sampler({...sample,at}).recipients.find((r:any)=>r.id===id)!.quietUntil
   if(quiet){at=fullMinute(quiet);why='in quiet hours';continue}
   if(!intervals(definition,incident.startedAt,at).length)break
   const found=failing(at)
   if(found)break
   why='held by planned maintenance'
   if(found===false){at=Infinity;break}
   at+=MINUTE
  }
  if(at<=end)told.push({id,name,at});else untold.push({id,name,why})
 }
 told.sort((a,b)=>a.at-b.at)
 return {at:told[0]?.at??null,why:told.length?'':`nobody could be told before ${incident.endedAt===null?'the end of the period':'it was over'}: ${people(untold)}`,told,untold}
}

const silent=(basis:Outcome['basis'],seen:boolean,why:string,better:Outcome['better']='old'):Outcome=>({basis,seen,incidentAt:null,alertAt:null,endedAt:null,today:false,covered:false,why,better})

/** Whether and when contacts heard of an incident Uptime raised. An incident nobody was set up to hear of, as while Uptime
 * runs beside the old service with its contacts off, is answered by today's alert route. */
async function heard(sampler:()=>Promise<Sampler>,definition:any,incident:Native,to:number):Promise<Partial<Hearing>&{at:number|null;why:string;today:boolean}>{
 if(incident.told)return {at:incident.alertAt,why:incident.onlyRecorded?`nobody was told, because ${SENDS_NONE}`:incident.alertAt===null?'no contact\'s provider accepted it':'',today:false}
 const through=Math.min(incident.historyThrough??to,to)
 return {...hearing(await sampler(),definition,incident,through,at=>at<(incident.endedAt??incident.historyThrough??Infinity)),today:true}
}

/** An outage that began while Uptime was checking its address, and the incident Uptime raised for it. */
type Beside={monitor:Watched;outage:OldOutage;incident:Native|undefined}
const slackOf=({definition}:Watched)=>Math.max(5*MINUTE,definition.confirmSlots*definition.intervalMs)
function beside(monitor:Watched,native:Native[],outage:OldOutage,to:number,claimed:Set<string>):Beside{
 const end=outage.to??to
 // The two services never note the same second. An incident next to an outage is its answer unless another outage claims it.
 const incident=answering(native,outage.from,end,0)??answering(native.filter(i=>!claimed.has(i.id)),outage.from,end,slackOf(monitor))
 if(incident)claimed.add(incident.id)
 return {monitor,outage,incident}
}
async function answered({monitor,outage}:Beside,incident:Native,sampler:()=>Promise<Sampler>,to:number):Promise<Outcome>{
 const alert=await heard(sampler,monitor.definition,incident,to)
 return {basis:'side_by_side',seen:true,incidentAt:incident.startedAt,alertAt:alert.at,endedAt:incident.endedAt,today:alert.today,told:alert.told,untold:alert.untold,
  covered:incident.startedAt<outage.from-slackOf(monitor)&&alert.at!==null&&alert.at<=outage.from,why:alert.why,better:alert.at===null?'old':undefined}
}
/** What Uptime's own checks hold for an outage it raised no incident for, or null when the check was paused throughout. */
async function recorded(env:Bindings,{monitor,outage}:Beside,to:number):Promise<Outcome|null>{
 // A long outage is judged by its first day.
 const until=Math.max(outage.from+1,Math.min(outage.to??to,outage.from+DAY)),{totals:[seen]}=await summarizeAvailability(await windowBuckets(env.DB,monitor.id,outage.from,until),outage.from,until,'metrics')
 if(seen.notPassing>0)return silent('side_by_side',true,'its checks did not fail often enough, or from enough places, to open an incident')
 if(seen.up>0)return silent('side_by_side',false,'every check it holds for that time passed')
 if(seen.maintenance>0)return silent('side_by_side',false,'planned maintenance held its alerts',null)
 if(seen.paused>0)return null
 return silent('side_by_side',false,'it holds no check result for that time')
}

async function replayed(switchedOn:()=>ReturnType<typeof switchedOnDefinitions>,monitor:Watched,sampler:()=>Promise<Sampler>,outages:OldOutage[],to:number,budget:Budget):Promise<Map<OldOutage,Outcome>>{
 let {definition}=monitor
 if(definition.type==='heartbeat')return new Map(outages.map(outage=>[outage,silent('replay',false,'a heartbeat waits for the job\'s own signal, which an outage list does not hold',null)]))
 const switchOn=monitor.enabled?null:await switchedOn()
 if(switchOn)try{definition=switchOn(definition)}catch(error){
  return new Map(outages.map(outage=>[outage,silent('replay',false,`Uptime cannot switch this check on as it is saved: ${(error as Error).message}`)]))
 }
 const route=await sampler(),places=timings(definition,monitor.nextDue)
 /** What `at` says of each outage, at every time the check could have run. */
 const everyTime=(some:OldOutage[],at:(timing:number,outages:OldOutage[])=>Outcome[])=>{
  if(!some.length)return new Map<OldOutage,Outcome>()
  const tried=(changed:OldOutage[])=>{const runs=places.map(timing=>at(timing,changed));return some.map((_,i)=>runs.map(run=>run[i]))},runs=tried(some)
  // The old service's times come from checks of its own, so an alert that needed the outage's last minute is not a certain one.
  const close=some.some((o,i)=>o.to!==null&&runs[i].every(run=>run.alertAt!==null)&&runs[i].some(run=>run.told!.some(t=>t.at>o.to!-MINUTE)))
  const shorter=close?tried(some.map(o=>o.to===null?o:{...o,to:Math.max(o.from+1,o.to-MINUTE)})):[]
  // A service that looks seldom, or waits for several bad results, notes the start of an outage late.
  const older=some.some(o=>o.startLagMs>MINUTE)?tried(some.map(o=>o.startLagMs>MINUTE?{...o,from:Math.max(o.from-o.startLagMs,...some.map(p=>p.to!==null&&p.to<=o.from?p.to:-Infinity))}:o)):[]
  return new Map(some.map((outage,i)=>[outage,agreed(definition,runs[i],shorter[i]??[],outage.startLagMs>MINUTE?older[i]:[],outage.startLagMs)]))
 }
 const all=outages.map(outage=>({outage,ways:(outage.failed??NO_ANSWER).failures.map(failure=>({failure,to:met(definition,failure,outage.failed??NO_ANSWER)}))}))
 const having=(kind:'outage'|'slow')=>all.filter(({ways})=>ways.some(way=>way.to===kind)).map(({outage})=>outage),down=having('outage'),slow=having('slow')
 const outage=everyTime(down,(timing,some)=>replayedAt(definition,timing,route,some,to,budget))
 const notice=everyTime(slow,(timing,some)=>some.map(o=>slowAt(definition,timing,route,o,to,budget)))
 return new Map(all.map(({outage:o,ways})=>[o,either(ways.map(way=>({when:failureWords[way.failure],outcome:way.to==='outage'?outage.get(o)!:way.to==='slow'?notice.get(o)!:way.to})))]))
}
const NO_ANSWER:Failed={failures:['no_answer'],slowerThanMs:null,expected:null}

/** One answer where the old check may have found one of several things wrong. Where only some of them alert, nobody can tell. */
function either(ways:NonNullable<Outcome['either']>):Outcome{
 const {outcome}=ways[0],alerted=ways.filter(w=>w.outcome.alertAt!==null)
 if(ways.length===1)return outcome
 if(alerted.length===ways.length)return {...outcome,either:ways}
 const none=!alerted.length&&!ways.some(w=>w.outcome.unsure),seen=ways.every(w=>w.outcome.seen)
 return {...silent('replay',seen,'it depends on what the old check found wrong',none?outcome.better:null),...(none?{}:{unsure:true}),either:ways}
}

/** An address that answers, but slowly: what the check's own slow rule would have told whom. It opens no incident. */
function slowAt(definition:any,timing:number,route:Sampler,outage:OldOutage,to:number,budget:Budget):Outcome{
 const notice=slowNotice(definition,timing,outage.from,outage.to??to,budget)
 if(!notice)return silent('replay',true,'the address is not slow for enough checks to bring a slow notice')
 const alert=hearing(route,definition,notice,to,()=>true,'slow')
 return {basis:'replay',seen:true,slow:true,incidentAt:null,alertAt:alert.at,endedAt:outage.to===null?null:notice.endedAt,today:true,covered:false,told:alert.told,untold:alert.untold,
  why:alert.at===null?`it would have opened a slow notice, but ${alert.why}`:'',better:alert.at===null?'old':undefined}
}

/** One answer from every time the check could have run. Where they differ, or a minute less or a start as much older as the
 * old service can have missed would change it, nobody can tell. */
function agreed(definition:any,runs:Outcome[],shorter:Outcome[],older:Outcome[],lag:number):Outcome{
 const [own]=runs,alerted=runs.filter(o=>o.alertAt!==null),seen=runs.every(o=>o.seen)
 const unsure=(why:string):Outcome=>({...silent('replay',seen,why,null),unsure:true})
 if(!alerted.length)return older.some(o=>o.alertAt!==null)?unsure(`the outage can have begun up to ${duration(lag)} before its recorded start, and then it may have lasted long enough to alert`)
  :{...(runs.find(o=>o.incidentAt!==null)??runs.find(o=>o.seen)??own),seen}
 if(alerted.length<runs.length)return unsure(`it runs every ${duration(definition.intervalMs)}, and only in ${alerted.length} of the ${runs.length} places that schedule can fall would it have alerted`)
 if(shorter.some(o=>o.alertAt===null))return unsure('the outage lasts only just long enough, and the recorded times are not exact to the minute')
 if(older.some(o=>o.alertAt===null))return unsure(`the outage can have begun up to ${duration(lag)} before its recorded start, and then there may have been no alert`)
 const times=[...alerted,...older].map(o=>o.alertAt!),between:[number,number]=[Math.min(...times),Math.max(...times)]
 // A contact counts as told only where every one of those times would have told them.
 const every=[...runs,...shorter,...older],reached=(id:string)=>every.every(o=>o.told!.some(t=>t.id===id))
 const never=own.untold!.filter(u=>!every.some(o=>o.told!.some(t=>t.id===u.id))),named=new Map(every.flatMap(o=>o.told!).map(t=>[t.id,t.name]))
 const perhaps=[...named].filter(([id])=>!reached(id)).map(([id,name])=>({id,name,why:'only if the minutes fall right'}))
 return {...own,told:own.told!.filter(t=>reached(t.id)),untold:[...never,...perhaps],...(between[0]<between[1]&&!own.covered?{between,...(older.length?{older:true}:{})}:{})}
}

/** Every outage replayed with the check running at one place in its interval. */
function replayedAt(definition:any,timing:number,route:Sampler,outages:OldOutage[],to:number,budget:Budget):Outcome[]{
 const endOf=(o:OldOutage)=>o.to===null?to:Math.max(o.from+1,o.to)
 const result=replay(definition,timing,outages.map((o):Span=>[o.from,endOf(o)]),budget)
 for(const incident of result.incidents)if(outages.some(o=>o.to===null)&&(incident.endedAt??0)>=to)incident.endedAt=null
 const alerts=new Map(result.incidents.map(incident=>[incident,hearing(route,definition,incident,to,result.lastFailed)]))
 const slack=definition.timeoutMs*(definition.retries+1)
 return outages.map((outage):Outcome=>{
  const end=endOf(outage),during=result.decisions.filter(d=>d.at>=outage.from&&d.at<end)
  // A check can be passed over while an incident is open, so the schedule says whether one was due.
  const seen=during.some(d=>d.candidate!=='Healthy')||(!during.length&&result.firstCheck(outage.from)<end)
  const incident=seen?result.incidents.find(i=>i.startedAt>=outage.from&&i.startedAt<=end+slack)??answering(result.incidents,outage.from,end,0):undefined
  if(incident){
   const alert=alerts.get(incident)!
   return {basis:'replay',seen:true,incidentAt:incident.startedAt,alertAt:alert.at,endedAt:incident.endedAt,today:true,told:alert.told,untold:alert.untold,covered:incident.startedAt<outage.from&&alert.at!==null&&alert.at<=outage.from,why:alert.why,better:alert.at===null?'old':undefined}
  }
  const every=duration(definition.intervalMs)
  if(!seen&&!during.length&&activeMaintenance(definition,outage.from)?.mode==='pause')return silent('replay',false,'planned maintenance would have paused its checks',null)
  if(!seen)return during.length?silent('replay',false,'a second attempt passes before the check gives up'):silent('replay',false,`it runs every ${every} and no check was due in that time`)
  // The checks it passed over would have answered as the one before them did.
  const decided=during.length?during:[result.decisions.findLast(d=>d.at<outage.from)!]
  if(decided.some(d=>d.maintenance))return silent('replay',true,'planned maintenance would hold its alerts',null)
  const next=decided.at(-1)!.at+definition.intervalMs
  if(next<end&&activeMaintenance(definition,next)?.mode==='pause')return silent('replay',true,'planned maintenance paused its checks before enough of them had failed')
  if(decided.every(d=>d.candidate!=='Failing'))return silent('replay',true,'one location without a passing external check cannot confirm an outage')
  return silent('replay',true,definition.alarm?'too few checks fail to meet its alarm':`the outage ends before ${definition.confirmSlots} checks in a row fail`)
 })
}

/** Compares an old monitoring service's outages with Uptime, case by case, and keeps the answer on one page. It reads
 * definitions, evidence and routes and writes only its own record: no slot, incident, notification or state. */
export async function dryRun(env:Bindings,store:D1Database,input:any){
 const now=Date.now(),from=sourceInstant(input.from,'from'),to=sourceInstant(input.to,'to')
 if(from>=to||to>now)throw new ReportInputError('The period must start before it ends, and end no later than now')
 if(to-from>PERIOD_DAYS*DAY)throw new ReportInputError(`A dry run covers at most ${PERIOD_DAYS} days`,'period_too_long')
 env={...env,DB:joinedReads(env.DB,RUN_READS,()=>new ReportInputError('This dry run needs more of the check record than one call can read. Choose a shorter period.','period_too_long'))}
 const monitors=await comparableMonitors(env),byId=new Map(monitors.map(m=>[m.id,m]))
 const old=await oldHistory(env,input,monitors,from,to),native=(await nativeIncidents(env,from,to)).filter(i=>byId.has(i.monitor_id))
 const claimed=new Set<string>(),outcomes=new Map<OldOutage,[Watched,Outcome][]>(old.outages.map(o=>[o,[]])),budget:Budget={checks:REPLAY_CHECKS}
 // Every route, and what switching a check on needs, is read once and only when a case asks for it.
 let routes:ReturnType<typeof alertRouteSampler>|undefined,switching:ReturnType<typeof switchedOnDefinitions>|undefined
 const samplers=new Map<string,Sampler>(),switchedOn=()=>switching??=switchedOnDefinitions(env)
 const samplerOf=(id:string)=>async()=>{const of=await (routes??=alertRouteSampler(env));if(!samplers.has(id))samplers.set(id,remembered(of(id)));return samplers.get(id)!}
 const watched=monitors.map(monitor=>{
  const own=native.filter(i=>i.monitor_id===monitor.id),outages=old.outages.filter(o=>o.monitorIds.includes(monitor.id))
  for(const i of own)if(outages.some(o=>overlaps(i,o.from,o.to??to)))claimed.add(i.id)
  return {monitor,outages,running:outages.filter(o=>monitor.firstCheckAt!==null&&monitor.firstCheckAt<=o.from).map(outage=>beside(monitor,own,outage,to,claimed))}
 })
 const unanswered=watched.flatMap(w=>w.running.filter(b=>!b.incident)),records=new Map<Beside,Outcome|null>()
 if(unanswered.length>RECORD_LOOKUPS)throw new ReportInputError(`Uptime raised no incident for more than ${RECORD_LOOKUPS} of these outages, which is more than one dry run can look up. Choose a shorter period.`,'period_too_long')
 for(let at=0;at<unanswered.length;at+=LOOKUPS_TOGETHER)await Promise.all(unanswered.slice(at,at+LOOKUPS_TOGETHER).map(async b=>records.set(b,await recorded(env,b,to))))
 for(const {monitor,outages,running} of watched){
  const pending=new Set(outages),sampler=samplerOf(monitor.id)
  for(const b of running){
   const outcome=b.incident?await answered(b,b.incident,sampler,to):records.get(b)
   if(outcome){outcomes.get(b.outage)!.push([monitor,outcome]);pending.delete(b.outage)}
  }
  if(pending.size)for(const [outage,outcome] of await replayed(switchedOn,monitor,sampler,[...pending],to,budget))outcomes.get(outage)!.push([monitor,outcome])
 }
 const cases:Omit<Case,'n'>[]=old.outages.map(outage=>{
  // Two checks can watch one address: the first to alert answers for it, or else the one that saw most. One that is off today answers last.
  const off=([monitor,outcome]:[Watched,Outcome])=>Number(!monitor.enabled&&outcome.basis==='replay')
  const best=outcomes.get(outage)!.sort((x,y)=>off(x)-off(y)||(x[1].alertAt??Infinity)-(y[1].alertAt??Infinity)||Number(y[1].unsure??false)-Number(x[1].unsure??false)||Number(y[1].seen)-Number(x[1].seen))[0]
  return {kind:'outage',title:best?.[0].name??outage.address.replace(/[?#].*/,''),address:outage.address,monitorId:best?.[0].id??null,paused:best?!best[0].enabled:false,
   old:{from:outage.from,to:outage.to,alertedAt:outage.alertedAt,toldNobody:outage.toldNobody},note:outage.note,listed:outage.listed,failureGiven:outage.failed!==null,outcome:best?.[1]??silent('replay',false,'no check in Uptime watches this address')}
 })
 for(const i of native)if(!claimed.has(i.id)){
  // An alert is only Uptime's alone where the imported history shows the old service was watching.
  const monitor=byId.get(i.monitor_id)!,span=old.covered?.get(i.monitor_id)
  if(old.covered&&(!span||i.startedAt<span.from||i.startedAt>span.to))continue
  const alert=await heard(samplerOf(monitor.id),monitor.definition,i,to)
  cases.push({kind:'extra',title:monitor.name,address:monitorAddress(monitor.definition),monitorId:monitor.id,paused:!monitor.enabled,old:null,note:'',listed:1,failureGiven:true,
   outcome:{basis:'side_by_side',seen:true,incidentAt:i.startedAt,alertAt:alert.at,endedAt:i.endedAt,today:alert.today,told:alert.told,untold:alert.untold,covered:false,why:alert.why,better:null}})
 }
 const id=crypto.randomUUID(),url=`${env.UPTIME_ORIGIN}/app/dry-runs/${id}`
 const ranBeside=monitors.some(m=>m.firstCheckAt!==null&&m.firstCheckAt<=from&&(!old.covered||old.covered.has(m.id)))
 const spans=old.covered&&[...old.covered.values()],covered=spans&&{from:Math.min(...spans.map(s=>s.from)),to:Math.max(...spans.map(s=>s.to))}
 const result=report({url,service:old.service,from,to,now,cases,outside:old.outside,covered,ranBeside})
 const {all,service,contacts,...answer}=result
 await store.batch([
  store.prepare('INSERT INTO dry_runs(id,ran_at,monitor_ids,result) VALUES(?,?,?,?)').bind(id,now,JSON.stringify([...new Set([...cases.flatMap(c=>c.monitorId?[c.monitorId]:[]),...old.outages.flatMap(o=>o.monitorIds)])]),JSON.stringify(result)),
  store.prepare('DELETE FROM dry_runs WHERE id NOT IN(SELECT id FROM dry_runs ORDER BY ran_at DESC,id LIMIT ?)').bind(KEPT),
 ])
 return answer
}
