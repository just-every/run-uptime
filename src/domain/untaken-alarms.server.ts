import type {Bindings} from './control.server.ts'
import {sqlNow} from './incident-admission.server.ts'
import {mayHaveHeard,OUTAGE_OVER,remindersOf} from './alert-route-delivery.server.ts'
import {effectiveState,parentAccepted,standingOffer} from './incident-contacts.server.ts'
import {closedByPause} from './incidents.server.ts'

// An alarm its receiver did not take is noted in monitoring_watch, beside what the scheduled run records about itself, so that an
// ordinary minute reads nothing more. The scheduled run then tells the owner by another way (scheduled-run.server.ts).
//  run-untaken:DELIVERY        an alarm not taken since its first try `at`; outcome is `told` once the owner heard
export const UNTAKEN='run-untaken:'
const MINUTE=60000
// A receiver that restarts is not worth a message. An alarm refused for good, or still not taken two runs after its first try, is.
const TELL_AFTER=2*MINUTE-10000
/** At most one message in this time, however many alarms, receivers and outages it is about. */
export const UNTAKEN_PACE=5*MINUTE

/** Notes the alarms among the jobs `where` chooses that nobody took. `j` is the job, `d` its webhook or Slack delivery. */
export const noteUntaken=(env:Pick<Bindings,'DB'>,where:string,...values:unknown[])=>env.DB.prepare(`INSERT OR IGNORE INTO monitoring_watch(id,at,outcome)
 SELECT '${UNTAKEN}'||j.id,COALESCE((SELECT MIN(COALESCE(a.started_at,a.finished_at)) FROM notification_delivery_attempts a WHERE a.delivery_id=j.id),${sqlNow}),''
 FROM notification_jobs j LEFT JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id
 WHERE json_extract(j.event,'$.kind')='trigger' AND ${where} AND ${effectiveState('j','d')}<>'accepted'`).bind(...values)

/** `offered`: until taken or over, `limited` while tries of a limited retry are left, or no more. `mail`: offered with growing pauses.
 * `maybe`: that mail may have arrived. `reminded`: reminders of the outage still go. */
export type Untaken={destination:string;monitor:string;since:number;reason:string;maybe?:boolean;offered:boolean|'limited';mail?:boolean;reminded:boolean}
/** `reminded`: it took a later reminder of the same outage. `relieved`: a fallback contact that was not needed any more.
 * `maybe`: the Down mail may have arrived. `news`: one more mail tells this contact that the outage is over. */
export type UntakenEnd={destination:string;monitor:string;how:'taken'|'reminded'|'over'|'relieved'|'stopped';at:number;maybe:boolean;news:boolean}
type Row={id:string;at:number;outcome:string;job:string|null;destinationId:string;destination:string;kind:string;monitor:string;since:number;state:string;code:string;last:string|null;overAt:number|null;remindedAt:number|null;reminders:number;relieved:number;paused:number;offered:number;maybe:number;hearsEnd:number}

/** What became of the noted alarms: which to tell the owner of, which told ones ended, and which notes are done with. */
export async function judgeUntaken(env:Pick<Bindings,'DB'>,now:number){
 const rows=(await env.DB.prepare(`SELECT w.id,w.at,w.outcome,j.id AS job,j.destination_id AS destinationId,j.destination_name AS destination,j.kind,
   json_extract(j.event,'$.monitorName') AS monitor,json_extract(j.event,'$.observedAt') AS since,${effectiveState('j','d')} AS state,j.code,
   (SELECT json_object('code',a.code,'status',a.status,'at',a.finished_at) FROM notification_delivery_attempts a
     WHERE a.delivery_id=j.id AND a.finished_at IS NOT NULL ORDER BY a.number DESC LIMIT 1) AS last,
   (SELECT json_extract(r.event,'$.observedAt') FROM outbox r WHERE r.monitor_id=o.monitor_id AND r.kind='recovery'
     AND json_extract(r.event,'$.incidentKey')=json_extract(o.event,'$.incidentKey') LIMIT 1) AS overAt,
   (SELECT MIN(a.finished_at) FROM notification_jobs rj JOIN notification_delivery_attempts a ON a.delivery_id=rj.id WHERE ${remindersOf('j')} AND a.outcome_category='accepted') AS remindedAt,
   EXISTS(SELECT 1 FROM alert_contact_schedules s WHERE s.trigger_job_id=j.id AND s.next_at IS NOT NULL) AS reminders,
   (json_extract(j.event,'$.fallbackContext') IS NOT NULL AND ${parentAccepted('j')}) AS relieved,
   ${closedByPause('o')} AS paused,(j.kind='email' OR ${standingOffer('d','j')}) AS offered,
   ${mayHaveHeard('j')} AS maybe,EXISTS(SELECT 1 FROM alert_contact_schedules s JOIN alert_recovery_matches rm ON rm.trigger_job_id=s.trigger_job_id WHERE s.trigger_job_id=j.id AND s.recovery=1) AS hearsEnd
  FROM monitoring_watch w LEFT JOIN notification_jobs j ON j.id=substr(w.id,${UNTAKEN.length+1})
   LEFT JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id LEFT JOIN outbox o ON o.id=j.event_id
  WHERE w.id>='${UNTAKEN}' AND w.id<'${UNTAKEN.slice(0,-1)};' ORDER BY w.at,w.id LIMIT 100`).all<Row>()).results
 const tell:{id:string;alarm:Untaken}[]=[],ended:{id:string;destinationId:string;end:UntakenEnd}[]=[],done:string[]=[],receivers=new Set<string>()
 let mailStalls=false
 for(const row of rows){
  const mail=row.kind==='email',open=['queued','sending'].includes(row.state)
  const last=row.last?JSON.parse(row.last) as {code:string|null;status:number|null;at:number}:null
  const how=row.state==='accepted'?'taken':row.remindedAt!==null?'reminded':row.overAt!==null?'over':row.relieved&&row.code==='contact_schedule_stopped'?'relieved':
   row.paused||row.code==='contact_schedule_stopped'?'stopped':null
  if(!row.job||how&&row.outcome!=='told'){done.push(row.id);continue}
  if(how){
   ended.push({id:row.id,destinationId:row.destinationId,end:{destination:row.destination,monitor:row.monitor,how,at:how==='taken'?last?.at??now:how==='reminded'?row.remindedAt!:row.overAt??now,
    maybe:mail&&Boolean(row.maybe),news:how==='over'&&mail&&Boolean(row.maybe?row.hearsEnd:last&&(open||row.code===OUTAGE_OVER))}})
   continue
  }
  // While it takes no alarms, it is no way to say so either.
  receivers.add(row.destinationId)
  if(mail&&(open||row.state==='uncertain'))mailStalls=true
  if(row.outcome==='told')continue
  if(!open||now-row.at>=TELL_AFTER)tell.push({id:row.id,alarm:{destination:row.destination,monitor:row.monitor,since:row.since,reason:(open?undefined:SWITCHED[row.code])??(mail?mailReason(last,row.code):untakenReason(last,row.code)),maybe:mail&&Boolean(row.maybe),offered:open&&(row.offered?true:'limited'),...(mail?{mail}:{}),reminded:Boolean(row.reminders)}})
 }
 return {tell,ended,done,receivers:[...receivers],mailStalls}
}

/** An alarm stopped by a change to its contact while it was still offered. */
const SWITCHED:Record<string,string>={destination_disabled:'this contact was switched off',destination_deleted:'this contact was deleted',credential_rotated:'the address of this contact was changed'}
/** Why a mail is not known to have arrived. The provider answers for the address, so it is the one named. */
export function mailReason(last:{code:string|null;status:number|null}|null,code:string){
 const known=last?.code??code
 if(last?.status&&last.status>=400)return `the mail provider answered HTTP ${last.status}`
 return ({mail_input_invalid:'the address or the message is not valid',mail_not_configured:'email is not set up',mail_unavailable:'email is not set up',credential_unavailable:'its saved address cannot be read',
  provider_rejected:'the mail provider refused it',cloudflare_provider_error:'the mail provider refused it',cloudflare_recipients_rejected:'the mail provider refused the address',provider_rate_limited:'the mail provider takes no more mail for now',rate_limited:'the mail provider takes no more mail for now',mail_rate_limited:'the mail provider takes no more mail for now'} as Record<string,string>)[known]??
  'the mail provider gave no clear answer'
}
export function untakenReason(last:{code:string|null;status:number|null}|null,code:string){
 if(last?.status)return `it answered HTTP ${last.status}`
 const known=last?.code??code
 return ({lookup_unavailable:'its address could not be looked up',credential_unavailable:'its saved credentials cannot be read',preparation_failed:'the message for it could not be prepared',
  oncall_receipt_missing:'its answer did not say that it took it'} as Record<string,string>)[known]??'no answer came that it took it'
}

const NAMED=10
const listed=(items:string[])=>[...items.slice(0,NAMED),...(items.length>NAMED?[`and ${items.length-NAMED} more`]:[])].join('; ')
const names=(items:{destination:string}[])=>{const all=[...new Set(items.map(item=>item.destination))];return all.length===1?all[0]:`${all.length} contacts`}
/** `local` writes a time in the installation's own zone. */
export function untakenWording(alarms:Untaken[],local:(at:number)=>string){
 const line=(alarm:Untaken)=>`${alarm.monitor}, down since ${local(alarm.since)}: ${alarm.maybe?`it is not known whether the alarm reached ${alarm.destination}`:`${alarm.destination} did not take the alarm`} (${alarm.reason})`
 const mails=alarms.filter(alarm=>alarm.offered===true&&alarm.mail),again=alarms.filter(alarm=>alarm.offered===true&&!alarm.mail),limited=alarms.filter(alarm=>alarm.offered==='limited'),later=alarms.filter(alarm=>!alarm.offered&&alarm.reminded),last=alarms.filter(alarm=>!alarm.offered&&!alarm.reminded)
 return {title:`${names(alarms)} ${alarms.every(alarm=>alarm.maybe)?'may not have got':'did not take'} ${alarms.length===1?'an alarm':`${alarms.length} alarms`}`,explanation:[
  again.length?`${listed(again.map(line))}. Uptime keeps offering ${again.length===1?'it':'them'} every few minutes until taken or the outage is over.`:'',
  mails.length?`${listed(mails.map(line))}. Uptime tries ${mails.length===1?'this mail':'these mails'} again, with growing pauses, until taken or the outage is over.`:'',
  limited.length?`${listed(limited.map(line))}. Uptime tries ${limited.length===1?'this one':'these'} again only until the retry limit saved with ${limited.length===1?'it':'them'} is used up.`:'',
  later.length?`${listed(later.map(line))}. Uptime does not send ${later.length===1?'this one':'these'} again; the reminders set for the outage still go.`:'',
  last.length?`${listed(last.map(line))}. Uptime does not send ${last.length===1?'this one':'these'} again.`:'',
  `Do not count on ${new Set(alarms.map(alarm=>alarm.destination)).size===1?'that contact':'those contacts'} to have told anybody. You get one more message when ${again.length||mails.length||limited.length?'the alarm is taken or ':later.length?'a reminder is taken or ':''}the outage is over.`].filter(Boolean).join(' ')}
}
export function untakenEndWording(ends:UntakenEnd[],local:(at:number)=>string){
 const line=(end:UntakenEnd)=>end.how==='taken'?`${end.destination} took the alarm for ${end.monitor} at ${local(end.at)}`:
  end.how==='reminded'?`${end.destination} heard of ${end.monitor} by a reminder at ${local(end.at)}`:
  end.how==='relieved'?`The contact before ${end.destination} took the alarm for ${end.monitor}, so ${end.destination} is not sent it any more`:
  end.how==='over'?`${end.monitor} recovered at ${local(end.at)}; ${end.maybe?`the alarm may or may not have reached ${end.destination}${end.news?', who is sent the news that it is over':''}`:
   `${end.destination} never took the alarm and is not sent it any more${end.news?', but one mail that says from when to when it was down':''}`}`:
  `The alarm for ${end.monitor} was ended by a pause or by a person, not by passing checks; ${end.maybe?`it may or may not have reached ${end.destination}`:`${end.destination} never took it and is not sent it any more`}`
 const taken=ends.every(end=>end.how==='taken'),heard=ends.every(end=>end.how==='taken'||end.how==='reminded')
 return {title:taken?`${names(ends)} took ${ends.length===1?'the alarm':'the alarms'}`:heard?`${names(ends)} heard of ${ends.length===1?'the outage':'the outages'}`:ends.length===1?`${ends[0].monitor}: the alarm ${ends[0].how==='over'?'is over':'was ended'}`:'Alarms that were not taken have ended',explanation:listed(ends.map(line))+'.'}
}
