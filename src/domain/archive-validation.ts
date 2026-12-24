import {TRANSFER_BYTES,TRANSFER_ROWS} from './archive-transfer-limits.ts'
import {validateArchiveSelection} from './archive-selection.server.ts'
import {validateSourceHistory} from './source-history/archive.ts'
// @ts-ignore Opaque second-factor audit vocabulary excludes factor material.
import {MFA_ACTIONS} from './mfa/actions.mjs'
// @ts-ignore Edition access audit vocabulary contains no request values.
import {ACCESS_ACTIONS} from './role-permissions.mjs'
import {validateAuxiliaryArchive} from './auxiliary-archive.ts'
import {validateSnapshotArchive} from './failure-snapshot-archive.ts'
import {validateHeartbeatRuns} from './heartbeat-archive.ts'
import {validateIncidentArchive} from './incident-work/portability.server.ts'
import {installationLocalTables} from './archive-inventory.ts'
import {validateJournal} from './archive-fence.server.ts'
import {ARCHIVE_VERSION,ARCHIVE_ROWS,EXTENSION_TABLES,LEGACY_TABLES,TABLES,columns,extensionTables,assertBytes,shape,object,clock,digest,identity,type Tables} from './archive-schema.ts'
import {validateMonitorTables} from './archive-monitor-validation.ts'
import {validateNotificationTables} from './archive-notification-validation.ts'
import {validateDefinitionBatches} from './archive-definition-validation.ts'
import {validateCleanupDebtArchive} from './cleanup-debt-archive.ts'
import {validateDependencyArchive} from './dependency-archive.ts'
import {validateDiscoveryArchive} from './discovery-sources-archive.ts'
import {agentRefPattern} from './agent-actor.ts'
// Business door writes name the imported monitor, whose id is not a UUID.
const BUSINESS_IMPORT_ACTIONS=['business_import_create','business_import_revision','business_import_undo'];
// A Pingdom move and its undo change the whole installation's checks: their subject is the import, not one monitor.
const PINGDOM_MOVE_ACTIONS=['pingdom_move_apply','pingdom_move_undo'];
const RUM_AUDIT_ACTIONS=['rum_site_register','rum_site_change','rum_site_disable','rum_site_erase'];
// Fixed native features, and an agent acting for a person under its own non-personal identifier (agent-actor.ts).
const FEATURE_ACTORS=['notification-dispatch','operator-auth-mail','cron-maintenance','archive-transfer','credential-maintenance','business-import','incident-mention'];
const monitorRef=(v:any)=>{try{identity(v,'audit monitor');return true}catch{return false}};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export async function validateArchive(input:any,options:{transfer?:boolean;bytes?:number}={}){
 const rowLimit=options.transfer?TRANSFER_ROWS:ARCHIVE_ROWS;
 try{assertBytes(input,0,options.bytes??(options.transfer?TRANSFER_BYTES:undefined))}catch(error){if(error instanceof Error)throw Error(`Invalid archive integrity/version: ${error.message}`);throw error}
 if(!object(input)||Object.keys(input).sort().join(',')!=='payload,sha256'||!object(input.payload)||![1,ARCHIVE_VERSION].includes(input.payload.schemaVersion)||input.payload.target!=='uptime-worker-d1'||typeof input.sha256!=='string'||input.sha256!==await digest(JSON.stringify(input.payload)))throw Error('Invalid archive integrity/version');
 const p=input.payload,extended=p.extensionVersion!==undefined;
 shape(p,extended?['schemaVersion','target','createdAt','tables','extensionVersion','productTables',...(p.erasureFence!==undefined?['erasureFence']:[]),...(p.selection!==undefined?['selection']:[])]:['schemaVersion','target','createdAt','tables'],'payload');clock(p.createdAt,'creation');
 if(extended&&(!Object.hasOwn(EXTENSION_TABLES,p.extensionVersion)||p.schemaVersion!==2))throw Error('Unsupported archive extension');
 if(!object(p.tables)||Object.keys(p.tables).sort().join(',')!==LEGACY_TABLES.slice().sort().join(','))throw Error('Invalid archive tables');
 if(p.erasureFence!==undefined)validateJournal(p.erasureFence);
 const extra=TABLES.filter(t=>!LEGACY_TABLES.includes(t)),expected=extended?extensionTables(p.extensionVersion):[];
 if(extended&&(!object(p.productTables)||Object.keys(p.productTables).sort().join(',')!==expected.slice().sort().join(',')))throw Error('Invalid archive product tables');
 const t:Tables={...structuredClone(p.tables),...Object.fromEntries(extra.map(name=>[name,extended?structuredClone(p.productTables[name]??[]):[]]))};
 for(const name of TABLES){if(!Array.isArray(t[name])||t[name].length>rowLimit)throw Error(`Archive row bound exceeded: ${name} (${rowLimit})`);for(const row of t[name]){if(p.schemaVersion===1&&name==='slots'&&!Object.hasOwn(row,'manual'))row.manual=row.id?.includes(':manual:')?1:0;if((p.extensionVersion??0)<6&&['notification_destinations','notification_jobs'].includes(name)&&!Object.hasOwn(row,'webhook_template'))row.webhook_template=null;shape(row,columns[name],name)}}
 if(p.selection!==undefined)validateArchiveSelection(p.selection,t);
 const receiptTables=new Set([...TABLES,...Object.keys(installationLocalTables)]);
 const scheduledIds=new Set(),scheduledDeliveries=new Set();for(const row of t.scheduled_reports){if(scheduledIds.has(row.id)||scheduledDeliveries.has(row.delivery_id))throw Error('Duplicate scheduled report');scheduledIds.add(row.id);scheduledDeliveries.add(row.delivery_id)}
 const receiptIds=new Set();
 for(const r of t.uptime_erasure_receipts){if(!uuid.test(r.id)||receiptIds.has(r.id)||!['monitor','destination','operator'].includes(r.entity_kind)||typeof r.counts!=='string')throw Error('Invalid archive erasure receipt');const counts=JSON.parse(r.counts);if(!object(counts)||Object.entries(counts).some(([name,n])=>!receiptTables.has(name)||!Number.isSafeInteger(n)||Number(n)<0))throw Error('Invalid archive erasure receipt counts');clock(r.completed_at,'receipt');receiptIds.add(r.id)}
 validateAudit(t.uptime_audit);
 return validateRecords(t);
}
/** Audit rows name no other record, so a page of them is checked as a whole archive's are. */
export function validateAudit(rows:any[]){
 // The monitor-bound credential records a narrower access receipt than a human responder.
 // Archive this history without adding the credential's action to the product role permissions.
 const accessAuditActions=ACCESS_ACTIONS.map((action:string)=>`access_${action}`);
 accessAuditActions.push('access_incident_note_add');
 const auditIds=new Set();
 for(const r of rows){if(!uuid.test(r.id)||auditIds.has(r.id)||(BUSINESS_IMPORT_ACTIONS.includes(r.action)?(r.subject_kind!=='monitor'||!monitorRef(r.subject_ref)):!uuid.test(r.subject_ref))||!['operator','feature','anonymized'].includes(r.actor_kind)||(r.actor_kind==='feature'?!(FEATURE_ACTORS.includes(r.actor_ref)||agentRefPattern.test(r.actor_ref)):!uuid.test(r.actor_ref))||!['erase','credential_rotate','credential_retire','archive_restore','session_revoke','notification_send','reminder_schedule','slow_policy_change','slow_acknowledge','snapshot_settings_change','snapshot_erase','evidence_access_grant','evidence_access_revoke','maintenance_apply','maintenance_cancel','incident_mention_send','incident_comment_add','incident_comment_edit','incident_comment_delete','incident_root_cause_change','incident_categories_change','incident_assign','incident_acknowledge','incident_stop','incident_resolve','alert_route_change','alert_route_name','catalog_route_apply','catalog_route_undo','alert_team_change','alert_recipient_consent','notification_time_zone_change','notification_retry_policy_change','cleanup_debt_resolve','effect_grant_change','effect_grant_revoke','discovery_source_authorize','discovery_source_revoke','drill_consent','drill_consent_revoke','drill_proposal_declined','step_up_exempt_oncall','step_up_exempt_lamp','step_up_exempt_heartbeat',...accessAuditActions,...MFA_ACTIONS.map((action:string)=>`mfa_${action}`),...BUSINESS_IMPORT_ACTIONS,...PINGDOM_MOVE_ACTIONS,...RUM_AUDIT_ACTIONS].includes(r.action)||!['monitor','destination','operator','credential','archive','session','notification','incident','alert_route','discovery_source','rum_site','import'].includes(r.subject_kind)||(PINGDOM_MOVE_ACTIONS.includes(r.action)!==(r.subject_kind==='import'))||(RUM_AUDIT_ACTIONS.includes(r.action)!==(r.subject_kind==='rum_site'))||(['maintenance_apply','maintenance_cancel'].includes(r.action)&&r.subject_kind!=='monitor')||(['alert_route_change','alert_route_name','catalog_route_apply','catalog_route_undo'].includes(r.action)&&r.subject_kind!=='alert_route')||(r.action.startsWith('incident_')&&r.subject_kind!=='incident')||(r.action==='access_incident_note_add'&&r.subject_kind!=='operator')||(r.action.startsWith('mfa_')&&r.subject_kind!=='operator')||(r.action.startsWith('drill_')&&r.subject_kind!=='destination'))throw Error('Invalid anonymized archive audit');clock(r.occurred_at,'audit');auditIds.add(r.id)}
}
async function validateRecords(t:Tables){
 for(const report of t.scheduled_reports){identity(report.id,'scheduled report');clock(report.due_at,'report due');clock(report.created_at,'report creation');if(!t.monitors.some(m=>m.id===report.monitor_id)||!t.notification_jobs.some(j=>j.id===report.delivery_id)||!t.notification_destinations.some(d=>d.id===report.destination_id)||!(report.actor_id===null||uuid.test(report.actor_id))||typeof report.report!=='string'||new TextEncoder().encode(report.report).byteLength>524288)throw Error('Invalid scheduled report');const snapshot=JSON.parse(report.report);if(!object(snapshot)||snapshot.monitor?.id!==report.monitor_id||snapshot.schemaVersion!==1||!object(snapshot.availability)||!object(snapshot.period))throw Error('Invalid report snapshot');if(snapshot.service!==undefined){const service=snapshot.service,members=snapshot.members;if(!object(service)||typeof service.name!=='string'||!service.name||service.name.length>100||!Array.isArray(service.monitors)||service.monitors.length<1||service.monitors.length>500||!Array.isArray(members)||members.length!==service.monitors.length)throw Error('Invalid service report snapshot');const ids=new Set<string>();for(const member of members){if(!object(member)||!object(member.monitor)||!object(member.availability)||typeof member.monitor.id!=='string'||ids.has(member.monitor.id)||!t.monitors.some(m=>m.id===member.monitor.id)||!service.monitors.some((m:any)=>m.id===member.monitor.id&&m.name===member.monitor.name&&m.revision===member.monitor.revision))throw Error('Invalid service report member');ids.add(member.monitor.id)}if(!ids.has(report.monitor_id))throw Error('Invalid service report anchor');for(const key of ['upMs','notPassingMs','observedMs','windowMs','unknownMs','pausedMs','maintenanceMs']){if(members.some((m:any)=>!Number.isSafeInteger(m.availability[key])||m.availability[key]<0)||snapshot.availability[key]!==members.reduce((sum:number,m:any)=>sum+m.availability[key],0))throw Error('Invalid service report denominator')}}}
 validateSourceHistory(t);validateAuxiliaryArchive(t);validateMonitorTables(t,Date.now());validateNotificationTables(t);validateDefinitionBatches(t);validateIncidentArchive(t);validateHeartbeatRuns(t);validateSnapshotArchive(t);validateCleanupDebtArchive(t);validateDependencyArchive(t);validateDiscoveryArchive(t);
 const seen=new Set<string>();
 // History is a flat set of sanitized originals, never archives inside archives.
 // Validate its oldest original view using the same complete referential checks.
 // Each original stands in for its row in turn. The rules read one row and what it names, so originals of different rows are
 // checked together, and only a second original of the same row takes another pass over the archive.
 const positions=new Map<string,Map<string,number>>(),passes=new Map<string,Map<string,any>[]>(),original:Tables=Object.fromEntries(TABLES.map(n=>[n,t[n].slice()]));
 for(const h of t.archive_history){
  if(!['monitors','slots','outbox','notification_destinations','notification_jobs','integration_deliveries'].includes(h.table_name)||typeof h.record!=='string'||h.id!==await digest(`${h.table_name}\n${h.record}`)||seen.has(h.id))throw Error('Invalid archive original history');seen.add(h.id);
  const row=JSON.parse(h.record);if(['notification_destinations','notification_jobs'].includes(h.table_name)&&!Object.hasOwn(row,'webhook_template'))row.webhook_template=null;shape(row,columns[h.table_name],h.table_name);if(h.table_name==='slots'&&(row.lease_owner!=='restored-inactive'||row.lease_until!==0))throw Error('Archive execution references forbidden');
  if(!positions.has(h.table_name)){positions.set(h.table_name,new Map(t[h.table_name].map((r,i)=>[r.id,i])));passes.set(h.table_name,[])}
  const i=positions.get(h.table_name)!.get(row.id);if(i===undefined)throw Error('Orphan archive original history');original[h.table_name][i]=row;
  const turns=passes.get(h.table_name)!,turn=turns.find(rows=>!rows.has(row.id));if(turn)turn.set(row.id,row);else turns.push(new Map([[row.id,row]]));
 }
 for(const [name,turns] of passes)for(const rows of turns){const variant={...t,[name]:t[name].map(r=>rows.get(r.id)??r)};if(['monitors','slots','outbox'].includes(name))validateMonitorTables(variant,Date.now());else validateNotificationTables(variant)}
 if(t.archive_history.length){validateMonitorTables(original,Date.now());validateNotificationTables(original)}
 return t;
}
