import type {Bindings} from '../control.server.ts'
import {effectiveState} from '../incident-contacts.server.ts'
import {mayHaveHeard,OUTAGE_OVER,remindersOf} from '../alert-route-delivery.server.ts'
import {mayHaveArrived} from '../mail-offers.ts'
import {contactQuietReady} from '../contact-scheduler.server.ts'
import {mailReason,untakenReason} from '../untaken-alarms.server.ts'

/** A notice about an incident that has not left for good. `tries` is 0 while it waits for its contact's delay or quiet hours. */
export type Waiting={tells:'down'|'recovered';channel:string;destination?:string;since:number;tries:number;reason:string;mayHaveArrived:boolean;nextTryAt:number|null}
/** `reached`: whether any contact took a notice of the outage, `maybe` when only an answer is missing, `none` when no contact was to hear. */
export type Notices={reached:'yes'|'maybe'|'no'|'none';summary:string;waiting:Waiting[]}
type Row={incident:string;kind:string;channel:string;destination:string;created:number;state:string;code:string;taken:number;maybe:number;firstTry:number|null;tries:number;unknown:number;last:string|null;next:number|null;quiet:number|null;held:number;due:number|null}

/** Who heard of these incidents and what still waits, from the stored deliveries. `named` adds the destinations' names. */
export async function incidentNotices(env:Pick<Bindings,'DB'>,ids:string[],named:boolean,{agentProjection=false}={}):Promise<Map<string,Notices>>{
 const now=Date.now()
 const rows=ids.length?(await env.DB.prepare(`WITH openings AS (SELECT t.* FROM notification_jobs t WHERE t.event_id IN(SELECT value FROM json_each(?1)) AND t.state<>'imported-inactive'),
  notices AS (SELECT t.event_id AS incident,t.id AS opening,t.id AS id FROM openings t
   UNION ALL SELECT t.event_id,t.id,rm.recovery_job_id FROM openings t JOIN alert_recovery_matches rm ON rm.trigger_job_id=t.id)
  SELECT n.incident,json_extract(j.event,'$.kind') AS kind,j.kind AS channel,j.destination_name AS destination,j.created_at AS created,${effectiveState('j','d')} AS state,j.code,
   (${effectiveState('j','d')}='accepted' OR EXISTS(SELECT 1 FROM openings t JOIN notification_jobs rj ON ${remindersOf('t')} JOIN notification_delivery_attempts a ON a.delivery_id=rj.id WHERE t.id=n.opening AND a.outcome_category='accepted')
    OR (j.code='${OUTAGE_OVER}' AND EXISTS(SELECT 1 FROM alert_recovery_matches told JOIN notification_jobs late ON late.id=told.recovery_job_id WHERE told.trigger_job_id=j.id AND late.state='accepted'))) AS taken,
   (${mayHaveHeard('j')} OR (j.code='${OUTAGE_OVER}' AND EXISTS(SELECT 1 FROM alert_recovery_matches told JOIN notification_delivery_attempts a ON a.delivery_id=told.recovery_job_id WHERE told.trigger_job_id=j.id AND ${mayHaveArrived('a')}))) AS maybe,
   (SELECT MIN(a.started_at) FROM notification_delivery_attempts a WHERE a.delivery_id=j.id) AS firstTry,
   (SELECT count(*) FROM notification_delivery_attempts a WHERE a.delivery_id=j.id AND a.started_at IS NOT NULL) AS tries,
   EXISTS(SELECT 1 FROM notification_delivery_attempts a WHERE a.delivery_id=j.id AND ${mayHaveArrived('a')}) AS unknown,
   (SELECT json_object('code',a.code,'status',a.status) FROM notification_delivery_attempts a WHERE a.delivery_id=j.id AND a.finished_at IS NOT NULL ORDER BY a.number DESC LIMIT 1) AS last,
   CASE WHEN j.kind='email' THEN j.claim_until ELSE d.next_at END AS next,s.quiet_until AS quiet,NOT ${contactQuietReady('j',String(now))} AS held,s.due_at AS due
  FROM notices n JOIN notification_jobs j ON j.id=n.id LEFT JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id
   LEFT JOIN alert_contact_schedules s ON s.trigger_job_id=n.opening ORDER BY j.created_at,j.id`).bind(JSON.stringify(ids)).all<Row>()).results:[]
 return new Map(ids.map(id=>[id,judge(rows.filter(row=>row.incident===id),named,now,agentProjection)]))
}

function judge(rows:Row[],named:boolean,now:number,agentProjection:boolean):Notices{
 const down=rows.filter(row=>row.kind==='trigger'),taken=down.filter(row=>row.taken),maybe=down.filter(row=>!row.taken&&(row.maybe||row.state==='uncertain'))
 const waiting=rows.filter(row=>['queued','sending'].includes(row.state)&&(row.kind==='trigger'||row.tries)).map(row=>wait(row,named,now))
 const reached=!down.length?'none':taken.length?'yes':maybe.length?'maybe':'no'
 const several=(count:number,one:string,many:string)=>`${count} ${count===1?one:many}`
 const summary=agentProjection?{
  none:'No trigger delivery is on record for this outage.',
  yes:`${taken.length} of ${several(down.length,'contact','contacts')} marked accepted.${maybe.length?` ${several(maybe.length,'other','others')} uncertain.`:''} Human receipt is unknown.`,
  maybe:`Delivery is uncertain for ${several(maybe.length,'contact','contacts')}. Human receipt is unknown.`,
  no:'No acceptance is on record for this outage.'
 }[reached]:{none:'No contact was set to hear of this outage.',
  yes:`${taken.length} of ${several(down.length,'contact','contacts')} took a notice of this outage.${maybe.length?` ${several(maybe.length,'other','others')} may have got one.`:''}`,
  maybe:`Nobody is known to have been told of this outage. ${several(maybe.length,'contact','contacts')} may have got a notice: no clear answer came.`,
  no:'Nobody has been told of this outage.'}[reached]
 return {reached,summary,waiting}
}
function wait(row:Row,named:boolean,now:number):Waiting{
 const last=row.last?JSON.parse(row.last) as {code:string|null;status:number|null}:null
 const later=[row.next,row.held?row.quiet:null,row.tries?null:row.due].filter((at):at is number=>at!==null&&at>now)
 const reason=row.tries&&last?row.channel==='email'?mailReason(last,row.code):untakenReason(last,row.code):row.held?'the quiet hours set for this contact':row.due!==null&&row.due>now?'the delay set for this contact':'it is about to leave'
 return {tells:row.kind==='recovery'?'recovered':'down',channel:row.channel,...(named?{destination:row.destination}:{}),since:row.firstTry??row.created,tries:row.tries,reason,mayHaveArrived:Boolean(row.unknown),nextTryAt:later.length?Math.max(...later):null}
}
