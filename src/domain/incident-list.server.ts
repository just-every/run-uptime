import {endingOf,incidentEnd,incidentTiming,overlapsFrom} from './incidents.server.ts'
import {readSource} from './source-history/read-selection.ts'
import {sourceIncidentList} from './source-history/incidents.server.ts'
import {accessFence,type AgentAccess} from './access.server.ts'
import {credentialMonitorFilter,memberMonitorScope,type CredentialAuthority} from './api-keys/model.server.ts'
import type {Bindings} from './control.server.ts'
import {ReportInputError} from './reports/period.ts'

const instant=(value:string|null,fallback:number)=>{if(value===null)return fallback;const at=/^\d+$/.test(value)?Number(value):Date.parse(value);if(!Number.isSafeInteger(at)||at<0)throw new ReportInputError('Incident dates must be ISO 8601 or epoch milliseconds');return at}
/** Stable keyset pagination over durable scheduled confirmations; never current health. */
export async function incidentList(env:Bindings,params:URLSearchParams,now=Date.now()){
 const selection=readSource(params,'incidents');if(selection==='UptimeRobot'||selection==='Pingdom')return sourceIncidentList(env,params,now)
 const {page,more,limit,from,to}=await nativeIncidentPage(env,params,now)
 return {items:page.map(row=>{const trigger=JSON.parse(row.event),boundary=incidentEnd(row.ending),{closure}=boundary;return {
  id:row.id,key:trigger.incidentKey,monitorId:row.monitor_id,monitorName:trigger.monitorName,...incidentTiming(trigger,boundary,now),...(closure?{closure}:{}),
  cause:trigger.explanation,failedLocations:trigger.incidentContext?.failedLocations??trigger.probes.filter((p:any)=>p.outcome!=='pass'),
  state:row.state,...(boundary.historyThrough===undefined?{}:{sourceState:row.response_state??'open'}),ownerId:row.owner_id??null,rootCause:{categoryId:row.root_category_id??null,categoryLabel:row.root_category_label??null,text:row.root_text??''},
  source:row.status==='imported-inactive'?'restored Uptime history':'Uptime',detailUrl:`/api/v1/incidents/${encodeURIComponent(row.id)}`}}),
  nextCursor:more?String(page.at(-1).position):null,limit,from,to};
}

// An agent's or key's access selects one authorized monitor, or with no monitor every one it can see. Of the incidents this
// installation confirmed itself, `open` keeps those it has not seen end, whatever a person has marked them, and `recovered`
// those that passing checks ended at or after `from`, latest recovery first and without a cursor.
export async function nativeIncidentPage(env:Bindings,params:URLSearchParams,now:number,access?:AgentAccess|CredentialAuthority,only?:'open'|'recovered'){
 const limit=params.has('limit')?Number(params.get('limit')):50,cursor=params.get('cursor');
 if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw new ReportInputError('Incident page size must be between 1 and 100')
 if(cursor!==null&&(!/^[1-9][0-9]*$/.test(cursor)||!Number.isSafeInteger(Number(cursor))))throw new ReportInputError('Invalid incident cursor')
 const from=instant(params.get('from'),0),to=instant(params.get('to'),now),state=params.get('state');
 if(from>=to||to>now)throw new ReportInputError('Incident range must satisfy 0 <= from < to <= now')
 if(state&&!['open','acknowledged','resolved','historical'].includes(state))throw new ReportInputError('Incident state must be open, acknowledged, resolved or historical')
 if(access&&(access.monitorIds.length>1||params.get('monitor')!==(access.monitorIds[0]??null)))throw new ReportInputError('Expected the authorized monitor')
 const filter=access?.kind==='agent'?accessFence(access):credentialMonitorFilter(access?{...env,readCredential:access}:env,'m')
 const where=[filter.sql,"opened.kind='trigger'","json_extract(opened.event,'$.observedAt')<?"],values:unknown[]=[...filter.params,to];
 if(access?.kind==='agent'&&!access.monitorIds.length){where.push(memberMonitorScope('m'));values.push(access.operatorId)}
 if(only)where.push("opened.status<>'imported-inactive'")
 if(cursor){where.push('opened.rowid<?');values.push(Number(cursor))}
 if(params.has('monitor')){where.push('opened.monitor_id=?');values.push(params.get('monitor'))}
 if(params.has('tag')){where.push("EXISTS(SELECT 1 FROM json_each(json_extract(m.definition,'$.tags')) WHERE value=?)");values.push(params.get('tag'))}
 if(params.has('rootCause')){where.push('w.root_category_id=?');values.push(params.get('rootCause'))}
 // Paired reads take only transition metadata out of D1. Keep exactly the
 // native overlap predicate, first recovery, keyset order and lookahead.
 const columns=access?`id,monitor_id AS monitorId,monitor_name AS name,status,state AS response,version,json_extract(event,'$.incidentKey') AS incidentKey,json_extract(event,'$.observedAt') AS startedAt,
 CASE json_extract(ending,'$.kind') WHEN 'recovery' THEN json_extract(ending,'$.id') END AS recoveryId,CASE WHEN json_extract(ending,'$.kind')<>'history' THEN json_extract(ending,'$.observedAt') END AS endedAt,
 CASE json_extract(ending,'$.kind') WHEN 'history' THEN json_extract(ending,'$.observedAt') END AS historyThrough,
 CASE json_extract(ending,'$.kind') WHEN 'closed' THEN 'monitor_paused' END AS closedReason`:'*'
 const rows=await env.DB.prepare(`WITH candidates AS (
 SELECT opened.rowid AS position,opened.id,opened.monitor_id,json_extract(m.definition,'$.name') AS monitor_name,coalesce(w.version,0) AS version,opened.event,opened.status,w.owner_id,w.status AS response_state,w.root_category_id,w.root_category_label,w.root_text,
 ${endingOf('opened')} AS ending
 FROM outbox opened JOIN monitors m ON m.id=opened.monitor_id LEFT JOIN incident_work w ON w.incident_id=opened.id WHERE ${where.join(' AND ')}),
 classified AS (SELECT *,CASE WHEN json_extract(ending,'$.kind')='history' THEN 'historical'
 WHEN ending IS NOT NULL THEN 'resolved' ELSE coalesce(response_state,'open') END AS state FROM candidates)
 SELECT ${columns} FROM classified WHERE ${only==='open'?'ending IS NULL AND ?>=0':only==='recovered'?"json_extract(ending,'$.kind')='recovery' AND json_extract(ending,'$.observedAt')>=?":overlapsFrom('ending',"json_extract(event,'$.observedAt')")}
 ${state?"AND state=?":''}
 ORDER BY ${only==='recovered'?"json_extract(ending,'$.observedAt') DESC,":''}position DESC LIMIT ?`).bind(...values,from,...(only?[]:[from]),...(state?[state]:[]),limit+1).all<any>();
 const page=rows.results.slice(0,limit);
 return {page,more:rows.results.length>limit,limit,from,to}
}
