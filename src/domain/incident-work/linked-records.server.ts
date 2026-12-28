import type {Bindings} from '../control.server.ts'
import {lampIntakeDestination} from '../lamp-destination.server.ts'
import {notificationDestinationHash,readCredential,type CredentialRow} from '../notification-credentials.server.ts'
import {accepted,type Attempt,type Job} from './transport.server.ts'

export type LinkedRecords={
 /** The notice Lamp opened or joined. null: Lamp took the alert and gave no notice ID. */
 lamp:{incidentId:string|null;acceptedAt:number}[]
 /** Oncall files these receipts under the alert `key`, and gives no ID of its own for the alert. */
 oncall:{receiptId:string;key:string;acceptedAt:number}[]
}
type Row=Pick<Job,'kind'|'state'|'code'|'mode'>&Attempt&{incident:string;monitorId:string}

/** The outage alerts of these incidents that Lamp answered and refused: the newest answer of each. */
export async function lampRefusals(env:Bindings,incidents:{id:string;monitorId:string}[]){
 const rows=(await env.DB.prepare(`SELECT j.event_id AS incident,j.destination_id AS destination,d.destination_hash AS endpoint,a.finished_at AS at,json_extract(a.outcome,'$.status') AS status
  FROM json_each(?) w JOIN notification_jobs j ON j.event_id=w.value AND j.kind='webhook' AND j.webhook_template IS NULL
  JOIN integration_deliveries d ON d.namespace='uptime-notifications' AND d.id=j.id
  JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=j.id AND json_extract(a.outcome,'$.code')='webhook_rejected'
  ORDER BY a.finished_at,a.id`).bind(JSON.stringify(incidents.map(row=>row.id))).all<{incident:string;destination:string;endpoint:string;at:number;status:number}>()).results
 // A destination can have a different address now. Match the delivery's saved endpoint
 // digest, so a later edit cannot turn a previous refusal into a Lamp refusal.
 const lamp=new Map<string,string>()
 if(rows.length&&env.LAMP_INTAKE_ORIGIN){
  const credentials=await env.DB.prepare(`SELECT c.* FROM notification_destinations d JOIN notification_credentials c
   ON c.id=d.credential_id AND c.destination_id=d.id WHERE d.id IN(SELECT value FROM json_each(?))`)
   .bind(JSON.stringify([...new Set(rows.map(row=>row.destination))])).all<CredentialRow>()
  await Promise.all(credentials.results.map(async row=>{
   const saved=await readCredential(env,row,{repairUnavailable:false}).catch(()=>null)
   if(saved&&lampIntakeDestination(env,{kind:'webhook',url:saved.endpoint}))
    lamp.set(row.destination_id,await notificationDestinationHash(env,saved.endpoint))
  }))
 }
 return new Map(rows.filter(row=>lamp.get(row.destination)===row.endpoint).map(({incident,status,at})=>[incident,{status,at}]))
}

/** What Lamp and Oncall answered when they took these incidents' alerts: one record for each destination. */
export async function linkedRecords(env:Pick<Bindings,'DB'>,incidents:{id:string;monitorId:string;key:string}[]){
 const linked=new Map<string,LinkedRecords>(incidents.map(row=>[row.id,{lamp:[],oncall:[]}]))
 if(!incidents.length)return linked
 // A reminder can be the first alert a destination takes, so every kind of event counts. A Lamp answer that names a
 // notice comes before one that does not.
 const rows=(await env.DB.prepare(`WITH wanted AS (
  SELECT value->>0 AS incident,value->>1 AS monitor_id,value->>2 AS incident_key FROM json_each(?)
 ), answers AS (
  SELECT w.incident,w.monitor_id AS monitorId,j.kind,j.state,j.code,json_extract(j.webhook_template,'$.mode') AS mode,
   a.id,a.number,a.delivery_id,a.finished_at,a.outcome,
   ROW_NUMBER() OVER (PARTITION BY w.incident,j.destination_id,json_extract(a.outcome,'$.code')
    ORDER BY json_extract(a.outcome,'$.responseExcerpt') LIKE 'lamp:%:-:_',a.finished_at,a.id) AS place
  FROM wanted w
  JOIN outbox o ON o.monitor_id=w.monitor_id AND o.kind IN ('trigger','reminder','recovery')
   AND json_extract(o.event,'$.incidentKey')=w.incident_key AND o.status<>'imported-inactive'
  JOIN notification_jobs j ON j.event_id=o.id
  JOIN integration_attempts a ON a.namespace='uptime-notifications' AND a.delivery_id=j.id
   AND json_extract(a.outcome,'$.code') IN ('lamp_intake_accepted','oncall_receipt_accepted')
 ) SELECT * FROM answers WHERE place=1 ORDER BY finished_at,id`)
  .bind(JSON.stringify(incidents.map(row=>[row.id,row.monitorId,row.key]))).all<Row>()).results
 for(const row of rows){
  const fact=accepted(row,[row]),records=linked.get(row.incident)!
  if(fact?.source!=='integration_attempt')continue
  if(fact.lamp&&!records.lamp.some(known=>known.incidentId===fact.lamp!.incidentId))records.lamp.push({incidentId:fact.lamp.incidentId,acceptedAt:fact.at})
  if(fact.receipt)records.oncall.push({receiptId:fact.receipt.id,key:'uptime:'+row.monitorId,acceptedAt:fact.at})
 }
 return linked
}
