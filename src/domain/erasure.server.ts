import {unhandedRecovery} from './recovery-settlement.server.ts'
import {drillRecord,incidentSnapshotGuard,type Note,type History} from './disposable-record.server.ts'
import {disposableTransferFence} from './disposable-transfer.server.ts'
import {DisposableInUse,disposableGuard,disposableIncidentGuard,checkDisposableRows,type DisposableCleanup} from './disposable-cleanup.server.ts'
import {incidentMonitorErasureTables,incidentOperatorErasureStatements} from './incident-work/portability.server.ts'
import {dependencyMonitorErasureTables} from './dependency-archive.ts'
import {discoveryMonitorErasureTables,discoveryOperatorErasure} from './discovery-sources-archive.ts'
import {quietKeys,quietSlots} from './quiet-checks.ts'
import {readColumns,readSelections,rememberSourceIdentity} from './erasure-reads.server.ts'
import {createPortability} from '@runeditrun/rer/modules/portability'
import {erasureRelations,operatorMailRelated,dependencyAckErasure,dependencyTimelineErasure} from './erasure-relations.ts'
import {TABLES} from './archive-schema.ts'
import {snapshotMembers} from './failure-snapshot-sets.ts'
import {installationLocalTables} from './archive-inventory.ts'
import {auditStatement,mutationGuard,type AuditActor} from './audit.server.ts'
import type {Bindings} from './control.server.ts'
import {businessErasureScope,eraseBusinessCustody} from './business-import/erasure.server.ts'
import {businessIdentityErasure} from './business-import/identity-erasure.server.ts'
import {agentCustodyErasure,resourceCustodyErasure} from './agent-erasure.server.ts'
type Selection={table:string;where:string;args:unknown[]};
// A fallback contact's alert names the earlier contacts it followed (DELIVERY-002): it is dependent history of each.
const serviceReportJobs="EXISTS(SELECT 1 FROM scheduled_reports sr JOIN json_each(json_extract(sr.report,'$.service.monitors')) member WHERE sr.delivery_id=notification_jobs.id AND json_extract(member.value,'$.id')=?)";
const scheduledMonitor="monitor_id=? OR EXISTS(SELECT 1 FROM json_each(json_extract(scheduled_reports.report,'$.service.monitors')) member WHERE json_extract(member.value,'$.id')=?)";
const fallbackJobs="EXISTS(SELECT 1 FROM json_each(json_extract(event,'$.fallbackContext.previous')) p WHERE json_extract(p.value,'$.destinationId')=?)";
const selection=(table:string,where:string,...args:unknown[]):Selection=>({table,where,args});
export async function erase(env:Bindings,kind:'monitor'|'destination'|'operator',id:string,actor:AuditActor,confirmation?:string,disposable?:DisposableCleanup,verifiedSponsor?:string){
 if(disposable&&kind!=='monitor')throw Error('Disposable cleanup requires a monitor');
 const table=kind==='monitor'?'monitors':kind==='destination'?'notification_destinations':'oa_operators';
 const entity=await env.DB.prepare(`SELECT * FROM ${table} WHERE id=?`).bind(id).first<any>();
 if(!entity)throw Error('Entity not found');
 if(kind==='monitor'&&confirmation!==JSON.parse(entity.definition).name)throw Error('Type the current monitor name to erase it');
 if(kind==='operator'&&entity.role==='owner'&&entity.status==='active'&&Number((await env.DB.prepare("SELECT COUNT(*) n FROM oa_operators WHERE role='owner' AND status='active'").first<any>())?.n)<=1)throw Error(env.UPTIME_LOCAL_REVIEW==='true'?'The last owner cannot be erased. Use rer reset --yes to erase the local installation.':'The last owner cannot be erased. Redeploy to replace the hosted installation.');
 const sponsor=actor.kind==='operator'?actor.ref:verifiedSponsor;
 const actingOwner=sponsor?await env.DB.prepare("SELECT version FROM oa_operators WHERE id=? AND role='owner' AND status='active'").bind(sponsor).first<any>():null;
 if(sponsor&&!actingOwner)throw Error('Owner authorization required');
 // Capture counts before discovering dependents: a job or credential arriving
 // while planning must invalidate the transaction, including uncaptured rows.
 // Scoped removal fences the selected monitor and each related set below.
 // Unrelated writes elsewhere in the installation need not restart it.
 const allNames=disposable?[]:(await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'rer_portability_%' AND name NOT GLOB '_cf_*'").all<any>()).results;
 const columns=await readColumns(env.DB,allNames.map(({name})=>name));
 const service=await createPortability({db:rememberSourceIdentity(env.DB),policy:{product:'just-every/uptime-monitor',excludeTables:[...TABLES,...Object.keys(installationLocalTables)]}});
 // The plan begins here: a row written from now on, anywhere, refuses the commit. What does not depend on rows is read above.
 // A monitor's dependents are fenced set by set below. Only what is found by reading rows in this code (retained imports,
 // replays, captured mail, archive history) needs its whole table to stand still, so a busy installation can still erase one.
 const fenced=kind==='monitor'?allNames.filter(({name})=>/^(?:ik_|uptime_business_|pingdom_move_)/.test(name)||['integration_replays','rer_mail_development_outbox','archive_history'].includes(name)):allNames;
 const initialCounts=fenced.length?await env.DB.batch(fenced.map(({name})=>env.DB.prepare(`SELECT COUNT(*) n FROM "${name}"`))):[];
 const business=kind==='monitor'&&!disposable?await businessErasureScope(env,id,JSON.parse(entity.definition).name):{namespaces:[],uploads:[],archives:[]},businessNamespaces=business.namespaces;
 const incidentIds=kind==='monitor'?(await env.DB.prepare("SELECT id FROM outbox WHERE monitor_id=? AND kind='trigger'").bind(id).all<{id:string}>()).results.map(row=>row.id):[];
 const plans:Selection[]=[],discoveryGuards:D1PreparedStatement[]=[],jobIds:string[]=[],jobRows:{id:string;event:string}[]=[],destinationCredentials:string[]=[];
 // A staged company capture can contain this entity under a source identity.
 if(!disposable)plans.push(selection('pingdom_move_stage','singleton=1'));
 if(kind==='monitor'||kind==='destination'||kind==='operator'){
  const jobs=await env.DB.prepare(kind==='operator'?"SELECT id,event FROM notification_jobs WHERE json_extract(event,'$.preparedBy.for.id')=?":kind==='monitor'?"SELECT id,event FROM notification_jobs WHERE event_id IN(SELECT id FROM outbox WHERE monitor_id=?) OR json_extract(event,'$.monitor.id')=? OR json_extract(event,'$.monitorId')=? OR "+serviceReportJobs:"SELECT id,event FROM notification_jobs WHERE destination_id=?").bind(...(kind==='monitor'?[id,id,id,id]:[id])).all<any>();
  if(kind==='destination')jobs.results.push(...(await env.DB.prepare(`SELECT id,event FROM notification_jobs WHERE ${fallbackJobs}`).bind(id).all<any>()).results);
  if(disposable&&jobs.results.length)throw new DisposableInUse();
  jobIds.push(...jobs.results.map(r=>r.id));jobRows.push(...jobs.results);
  discoveryGuards.push(mutationGuard(env,kind==='operator'?"(SELECT COUNT(*) FROM notification_jobs WHERE json_extract(event,'$.preparedBy.for.id')=?)=?":kind==='monitor'?"(SELECT COUNT(*) FROM notification_jobs WHERE event_id IN(SELECT id FROM outbox WHERE monitor_id=?) OR json_extract(event,'$.monitor.id')=? OR json_extract(event,'$.monitorId')=? OR "+serviceReportJobs+")=?":`(SELECT COUNT(*) FROM notification_jobs WHERE destination_id=? OR ${fallbackJobs})=?`,[...(kind==='monitor'?[id,id,id,id]:kind==='operator'?[id]:[id,id]),jobIds.length]));
  // A close is paired to the opening it follows only by its match (#259). While those matches still exist, take each
  // unstarted close whose every opening is removed here, so no recovery outlives the alert it would close. A close
  // already handed over, finished, or still paired with a surviving opening stays. Drift in this set aborts the batch.
  const closes=`SELECT j.id,j.event FROM notification_jobs j WHERE j.id NOT IN(SELECT value FROM json_each(?))
   AND EXISTS(SELECT 1 FROM alert_recovery_matches rm WHERE rm.recovery_job_id=j.id AND rm.trigger_job_id IN(SELECT value FROM json_each(?)))
   AND NOT EXISTS(SELECT 1 FROM alert_recovery_matches rm WHERE rm.recovery_job_id=j.id AND rm.trigger_job_id NOT IN(SELECT value FROM json_each(?)))
   AND ${unhandedRecovery}
   AND NOT EXISTS(SELECT 1 FROM notification_claim_custody c WHERE c.delivery_id=j.id)`;
  const removed=Array(3).fill(JSON.stringify(jobIds)),closed=jobIds.length?(await env.DB.prepare(closes).bind(...removed).all<any>()).results:[],closedIds=JSON.stringify(closed.map(r=>r.id));
  discoveryGuards.push(mutationGuard(env,`(SELECT COUNT(*) FROM (${closes}))=? AND (SELECT COUNT(*) FROM (${closes}) WHERE id IN(SELECT value FROM json_each(?)))=?`,[...removed,closed.length,...removed,closedIds,closed.length]));
  jobIds.push(...closed.map(r=>r.id));jobRows.push(...closed);
  if(kind==='destination')destinationCredentials.push(...(await env.DB.prepare('SELECT id FROM notification_credentials WHERE destination_id=?').bind(id).all<any>()).results.map(r=>r.id));
  for(const job of jobIds){plans.push(selection('uptime_agent_notifications','delivery_id=?',job),selection('notification_delivery_attempts','delivery_id=?',job),selection('notification_retry_policy','delivery_id=?',job),selection('integration_attempts','namespace=? AND delivery_id=?','uptime-notifications',job),selection('integration_resolutions','namespace=? AND delivery_id=?','uptime-notifications',job),selection('notification_claim_custody','delivery_id=?',job),selection('integration_deliveries','namespace=? AND id=?','uptime-notifications',job));}
  const replays=disposable?[]:(await env.DB.prepare("SELECT * FROM integration_replays WHERE namespace='uptime-notifications'").all<any>()).results;
  const relations=erasureRelations(kind,id,jobRows,destinationCredentials);
  for(const row of replays)if(relations.envelopeRelated(row.envelope))plans.push(selection('integration_replays','namespace=? AND id=?',row.namespace,row.id));
  const captures=disposable?[]:(await env.DB.prepare('SELECT sequence,message FROM rer_mail_development_outbox').all<any>()).results;
  for(const capture of captures)if(jobIds.includes(JSON.parse(capture.message).deliveryId))plans.push(selection('rer_mail_development_outbox','sequence=?',capture.sequence));
  plans.push(selection('alert_team_deliveries','trigger_job_id IN(SELECT value FROM json_each(?))',JSON.stringify(jobIds)));
  plans.push(selection('alert_contact_schedules','trigger_job_id IN(SELECT value FROM json_each(?))',JSON.stringify(jobIds)));
  plans.push(selection('alert_recovery_matches','recovery_job_id IN(SELECT value FROM json_each(?)) OR trigger_job_id IN(SELECT value FROM json_each(?))',JSON.stringify(jobIds),JSON.stringify(jobIds)));
  for(const job of jobIds)plans.push(selection('notification_jobs','id=?',job));
 }
 if(['monitor','destination','operator'].includes(kind)){const column=kind==='monitor'?'monitor_id':kind==='destination'?'destination_id':'actor_id';plans.push(selection('report_occurrences',`recurrence_id IN(SELECT id FROM report_recurrences WHERE ${column}=?)`,id),selection('report_recurrences',`${column}=?`,id));}
 if(kind==='monitor'){
  plans.push(selection('uptime_monitor_drill_jobs','monitor_id=?',id),selection('uptime_monitor_drills','monitor_id=?',id));
  if(disposable)plans.push(selection('uptime_agent_disposable_activity','monitor_id=?',id),selection('uptime_agent_disposable_monitors','monitor_id=?',id),
   selection('uptime_agent_revisions','monitor_id=?',id),selection('uptime_agent_handoffs','monitor_id=?',id),
   selection('uptime_agent_manual','slot_id IN(SELECT id FROM slots WHERE monitor_id=?)',id));
  // Resource events are dependent history, including nested evidence resources.
  // Remove them inside the same fenced transaction as the monitor and snapshots.
  const resource='uptime://monitors/'+id;
  plans.push(selection('agent_door_events',"uri=? OR instr(uri,? || '/')=1",resource,resource));
  for(const incident of incidentIds)plans.push(selection('agent_door_events','uri=?','uptime://incidents/'+incident));
  plans.push(selection('report_occurrences',`report_id IN(SELECT id FROM scheduled_reports WHERE ${scheduledMonitor})`,id,id),selection('scheduled_reports',scheduledMonitor,id,id));
  plans.push(...['source_history_rows','source_history_batches','source_history_cutovers'].map(table=>selection(table,'monitor_id=?',id)));
  // A dry run is one document about every monitor it names, so it goes with any of them.
  plans.push(selection('dry_runs','EXISTS(SELECT 1 FROM json_each(monitor_ids) WHERE value=?)',id));
  plans.push(selection('failure_snapshots','monitor_id=?',id),selection('failure_snapshot_settings','monitor_id=?',id),selection('failure_evidence_grants','monitor_id=?',id));
  plans.push(selection('slow_acknowledgements','monitor_id=?',id),selection('cleanup_debt','monitor_id=?',id),selection('effect_grants','monitor_id=?',id));
  // Uploads no import plan reads (an abandoned or interrupted preview) that name this monitor go with it.
  if(business.uploads.length)plans.push(selection('ik_door_chunks','upload_id IN(SELECT value FROM json_each(?))',JSON.stringify(business.uploads)),selection('ik_door_uploads','id IN(SELECT value FROM json_each(?))',JSON.stringify(business.uploads)));
  // So do the bytes of an archive outside the erased namespaces that names this monitor; its header stays.
  if(business.archives.length)plans.push(selection('ik_door_archive_chunks','archive_id IN(SELECT value FROM json_each(?))',JSON.stringify(business.archives)));
  plans.push(selection('dependency_acks',dependencyAckErasure,id,JSON.stringify(incidentIds)));
  // Provider erasure also removes the surviving application's timeline reference to its notice.
  plans.push(selection('incident_timeline',dependencyTimelineErasure,id,id));
  plans.push(...incidentMonitorErasureTables.map(table=>selection(table,'monitor_id=?',id)),...dependencyMonitorErasureTables.map(table=>selection(table,'monitor_id=?',id)),...discoveryMonitorErasureTables.map(table=>selection(table,'monitor_id=?',id)));
  plans.push(selection('alert_fallback_chains','monitor_id=?',id),selection('catalog_route_batch_entries','monitor_id=?',id));
  plans.push(selection('alert_routes',"scope_kind='monitor' AND scope_value=?",id),selection('alert_route_changes',"scope_kind='monitor' AND scope_value=?",id));
  plans.push(selection('heartbeat_runs','monitor_id=?',id),selection('definition_batch_entries','monitor_id=?',id),selection('attempt_checkpoints','monitor_id=?',id),selection('runner_assignments','slot_id IN(SELECT id FROM slots WHERE monitor_id=?)',id),selection('evidence_generation','monitor_id=?',id),selection('heartbeat_claims','slot_id IN(SELECT id FROM slots WHERE monitor_id=?)',id),selection('heartbeat_authority','monitor_id=?',id),selection('heartbeat_limits','monitor_id=?',id),selection('observations','slot_id IN(SELECT id FROM slots WHERE monitor_id=?)',id),selection('outbox','monitor_id=?',id),selection('slots','monitor_id=?',id),selection('revisions','monitor_id=?',id));
 }
 if(kind==='destination'||kind==='operator'){
  const condition=kind==='destination'?'destination_id=?':'issuer_id=? OR owner_id=?';
  const args=kind==='destination'?[id]:[id,id];
  const selected=`SELECT s.id FROM alert_drill_schedules s JOIN alert_drill_consents c ON c.id=s.consent_id WHERE ${kind==='destination'?'c.destination_id=?':'c.issuer_id=? OR c.owner_id=?'}`;
  plans.push(selection('alert_drill_reminders',`run_id IN(SELECT id FROM alert_drill_runs WHERE schedule_id IN(${selected}))`,...args),selection('alert_drill_runs',`schedule_id IN(${selected})`,...args),selection('alert_drill_schedules',`id IN(${selected})`,...args),selection('alert_drill_consents',condition,...args));
 }
 if(kind==='destination')plans.push(selection('dry_runs',"EXISTS(SELECT 1 FROM json_each(result,'$.contacts') WHERE value=?)",id),selection('agent_door_events','uri=?','uptime://destinations/'+id),selection('scheduled_reports','destination_id=?',id),selection('alert_recipient_consents','destination_id=?',id),selection('alert_drills','destination_id=?',id),selection('notification_credentials','destination_id=?',id));
 if(kind==='operator'){
  plans.push(selection('agent_door_installer_grants','sponsor=? OR revoked_person=?',id,id));
  for(const table of ['integration_token_usage','integration_token_events','integration_tokens'])plans.push(selection(table,'namespace IN(SELECT namespace FROM uptime_credential_grants WHERE issuer_id=?)',id));
  plans.push(selection('uptime_credential_limits','grant_id IN(SELECT id FROM uptime_credential_grants WHERE issuer_id=?)',id),selection('uptime_credential_grants','issuer_id=?',id));
  plans.push(selection('incident_mention_authority','id IN(SELECT id FROM incident_mentions WHERE recipient_id=?)',id),selection('incident_mentions','recipient_id=?',id));
  plans.push(selection('alert_team_members','operator_id=?',id),selection('alert_recipient_consents','operator_id=?',id));
  // Erasing an invitation issuer also removes sessions derived from its tokens.
  // Their session-bound MFA proof/challenge rows must go first, including rows for surviving operators.
  plans.push(...['challenges','proofs'].map(name=>selection('uptime_mfa_'+name,'operator_id=? OR session_id IN(SELECT id FROM oa_sessions WHERE operator_id=? OR source_token_id IN(SELECT id FROM oa_tokens WHERE issuer_id=?))',id,id,id)));
  plans.push(...['recovery','factors','limits','notices'].map(name=>selection('uptime_mfa_'+name,'operator_id=?',id)));
  plans.push(selection('auxiliary_attempts',"scope='auth-mail' AND (job_id IN(SELECT id FROM oa_tokens WHERE operator_id=? OR issuer_id=?) OR job_id IN(SELECT id FROM oa_step_up_challenges WHERE operator_id=? OR session_id IN(SELECT id FROM oa_sessions WHERE operator_id=?)))",id,id,id,id));
  plans.push(selection('uptime_member_scopes','operator_id=?',id),selection('uptime_member_roles','operator_id=?',id),selection('failure_evidence_grants','operator_id=?',id),selection('oa_owner_signins','operator_id=?',id),selection('oa_business_opens','operator_id=?',id),selection('oa_local_mail_authority','operator_id=?',id),selection('oa_owner_mailboxes','operator_id=?',id),selection('oa_step_up_challenges','operator_id=? OR session_id IN(SELECT id FROM oa_sessions WHERE operator_id=?)',id,id),selection('oa_dev_credentials',"id IN(SELECT id FROM oa_sessions WHERE operator_id=?) OR id IN(SELECT id FROM oa_tokens WHERE operator_id=? OR issuer_id=?)",id,id,id),selection('oa_provider_session_pins','session_id IN(SELECT id FROM oa_sessions WHERE operator_id=?)',id),selection('oa_provider_sessions','session_id IN(SELECT id FROM oa_sessions WHERE operator_id=?)',id),selection('oa_setup_links','owner_id=? OR session_id IN(SELECT id FROM oa_sessions WHERE operator_id=?)',id,id),selection('oa_credentials','operator_id=?',id),selection('oa_auth_audit',"actor_id=? OR CASE WHEN json_valid(value) THEN json_extract(value,'$.for') END=?",id,id),selection('oc_idp_grants','EXISTS(SELECT 1 FROM oa_external_identities e WHERE e.operator_id=? AND e.issuer=oc_idp_grants.issuer AND e.subject=oc_idp_grants.subject)',id),selection('oa_sessions','operator_id=? OR source_token_id IN(SELECT id FROM oa_tokens WHERE issuer_id=?)',id,id),selection('oa_tokens','operator_id=? OR issuer_id=?',id,id),selection('oa_external_identities','operator_id=?',id),selection('oa_invitation_cancellations','operator_id=?',id),selection('oa_domain_rules','created_by=?',id),selection('oc_owner_claims','operator_id=? OR email=?',id,entity.email));
  const tokenIds=new Set((await env.DB.prepare('SELECT id FROM oa_tokens WHERE operator_id=? OR issuer_id=?').bind(id,id).all<any>()).results.map(row=>row.id));
  const messages=await env.DB.prepare('SELECT * FROM rer_mail_development_outbox').all<any>();
  for(const row of messages.results)if(operatorMailRelated(row.message,entity.email,tokenIds))plans.push(selection('rer_mail_development_outbox','sequence=?',row.sequence));
 }
 const relations=erasureRelations(kind,id,jobRows,destinationCredentials);
 const history=await env.DB.prepare('SELECT * FROM archive_history').all<any>();
 for(const row of history.results)if(relations.historyRelated(row.table_name,row.record))plans.push(selection('archive_history','id=?',row.id));
 plans.push(selection(table,'id=?',id));
 const statements:D1PreparedStatement[]=actor.kind==='operator'?[mutationGuard(env,"EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND role='owner' AND status='active' AND version=?)",[actor.ref,actingOwner.version])]:[],counts:Record<string,number>={};
 if(disposable)statements.push(await disposableIncidentGuard(env,id,disposable),await disposableTransferFence(env,id,confirmation!,service),disposableGuard(env,id,disposable));
 statements.push(...discoveryGuards);
 // Snapshot every selected record and guard it in the same transaction. New
 // dependent rows or edits invalidate the plan instead of leaving unfenced data.
 for(const [index,{name}] of fenced.entries())statements.push(mutationGuard(env,`(SELECT COUNT(*) FROM "${name}")=?`,[(initialCounts[index].results[0] as {n:number}).n]));
 const notes:Note[]=[],edits:History[]=[];
 if(disposable)for(const [table,found] of await readColumns(env.DB,[...new Set(plans.map(plan=>plan.table))]))columns.set(table,found);
 const read=await readSelections(env.DB,plans,columns);
 for(const [index,plan] of plans.entries()){
  const {rows,key:primary}=read[index];
  if(disposable){
   checkDisposableRows(plan.table,rows,id)
   if(plan.table==='incident_comments')notes.push(...rows)
   if(plan.table==='incident_comment_history')edits.push(...rows)
   if(plan.table.startsWith('incident_'))for(const row of rows)statements.push(incidentSnapshotGuard(env,plan.table,row))
  }
  statements.push(mutationGuard(env,`(SELECT COUNT(*) FROM ${plan.table} WHERE ${plan.where})=?`,[...plan.args,rows.length]));
  // A stored failure snapshot row can hold one snapshot for each attempt of a check; the receipt counts snapshots.
  counts[plan.table]=(counts[plan.table]??0)+(plan.table==='failure_snapshots'?rows.reduce((sum,row)=>sum+snapshotMembers(row).length,0):rows.length);
  for(const row of rows){
   if(plan.table==='slots'&&row.hosted){
    const hosted=JSON.parse(row.hosted);
    for(const o of hosted.attempts??[]){
     counts.observations=(counts.observations??0)+1;
     statements.push(...await service.erasureStatements('observations',{id:o.id}));
    }
    for(const probe of Object.keys(hosted.assignments)){
     counts.runner_assignments=(counts.runner_assignments??0)+1;
     statements.push(...await service.erasureStatements('runner_assignments',{slot_id:row.id,probe}));
    }
   }
   const key=primary.length?Object.fromEntries(primary.map(name=>[name,row[name]])):{rowid:row._rowid_};statements.push(mutationGuard(env,`EXISTS(SELECT 1 FROM ${plan.table} WHERE ${Object.keys(key).map(column=>`"${column}"=?`).join(" AND ")})`,Object.values(key)),...await service.erasureStatements(plan.table,key));}
 }
 if(kind==='monitor'){
  // A quiet check has no slot row (quiet-checks.ts): it leaves with the monitor's tail and buckets, and is counted
  // and fenced as the slot, observations and assignments it stands for.
  const quiet=(await env.DB.prepare(`SELECT id,hosted FROM (${quietSlots('?1','1')})`).bind(id).all<{id:string;hosted:string}>()).results;
  statements.push(mutationGuard(env,`(SELECT COUNT(*) FROM (${quietKeys('?1','1')}))=?2`,[id,quiet.length]));
  if(quiet.length)counts.slots=(counts.slots??0)+quiet.length;
  for(const slot of quiet){
   const hosted=JSON.parse(slot.hosted);
   for(const o of hosted.attempts){
    counts.observations=(counts.observations??0)+1;
    statements.push(...await service.erasureStatements('observations',{id:o.id}));
   }
   for(const probe of Object.keys(hosted.assignments)){
    counts.runner_assignments=(counts.runner_assignments??0)+1;
    statements.push(...await service.erasureStatements('runner_assignments',{slot_id:slot.id,probe}));
   }
   statements.push(...await service.erasureStatements('slots',{id:slot.id}));
  }
 }
 // Keep the permanent claimed marker, but remove its original owner's identity.
 // Fence the source row without deleting or transferring bootstrap authority.
 const bootstrap=kind==='operator'?await env.DB.prepare('SELECT singleton,claim_id,claimed_at FROM oa_bootstrap WHERE claim_id=?').bind(id).first<{singleton:number;claim_id:string;claimed_at:number}>():null;
 if(kind==='operator'){
  for(const table of ['integration_token_usage','integration_token_events','integration_tokens'])plans.push(selection(table,'namespace IN(SELECT namespace FROM uptime_credential_grants WHERE issuer_id=?)',id));
  plans.push(selection('uptime_credential_limits','grant_id IN(SELECT id FROM uptime_credential_grants WHERE issuer_id=?)',id),selection('uptime_credential_grants','issuer_id=?',id));
  counts.alert_team_deliveries=Number((await env.DB.prepare('SELECT COUNT(*) n FROM alert_team_deliveries WHERE operator_id=?').bind(id).first<{n:number}>())?.n??0);
  statements.push(mutationGuard(env,'(SELECT COUNT(*) FROM alert_team_deliveries WHERE operator_id=?)=?',[id,counts.alert_team_deliveries]));
  counts.oa_bootstrap=bootstrap?1:0;
  statements.push(mutationGuard(env,'(SELECT COUNT(*) FROM oa_bootstrap WHERE claim_id=?)=?',[id,counts.oa_bootstrap]));
  if(bootstrap)statements.push(mutationGuard(env,'EXISTS(SELECT 1 FROM oa_bootstrap WHERE singleton=? AND claim_id=? AND claimed_at=?)',[bootstrap.singleton,bootstrap.claim_id,bootstrap.claimed_at]),...await service.erasureStatements('oa_bootstrap',{singleton:bootstrap.singleton}));
 }
 statements.push(mutationGuard(env,`EXISTS(SELECT 1 FROM ${table} WHERE id=? AND ${kind==='monitor'?'definition':kind==='destination'?'name':'version'}=?)`,[id,kind==='monitor'?entity.definition:kind==='destination'?entity.name:entity.version]));
 if(kind==='operator'&&entity.role==='owner'&&entity.status==='active')statements.push(mutationGuard(env,"(SELECT COUNT(*) FROM oa_operators WHERE role='owner' AND status='active')>1"));
 if(bootstrap)statements.push(env.DB.prepare('UPDATE oa_bootstrap SET claim_id=? WHERE singleton=? AND claim_id=?').bind(crypto.randomUUID(),bootstrap.singleton,id));
 // The receipt id is the tombstone Base's door redaction records, so it exists before any statement is queued.
 const receipt={id:crypto.randomUUID(),entityKind:kind,counts,completedAt:Date.now()};
 if(!disposable){
  const agent=kind==='operator'?await agentCustodyErasure(env,entity,receipt,jobIds,columns):await resourceCustodyErasure(env,kind,id,receipt,actor.delegation?.operationId,columns)
  for(const [name,n] of Object.entries(agent.counts))counts[name]=(counts[name]??0)+n
  statements.push(...agent.statements)
 }
 for(const plan of plans)statements.push(env.DB.prepare(`DELETE FROM ${plan.table} WHERE ${plan.where}`).bind(...plan.args));
 if(kind==='operator'||kind==='destination'){
  const custody=await businessIdentityErasure(env)
  Object.assign(counts,custody.counts)
  // Door custody is installation-local and never exported. The native entity's
  // existing row fences and transfer invalidation retain their restore semantics.
  statements.push(...custody.statements)
 }
 if(kind==='operator')statements.push(env.DB.prepare("UPDATE discovery_jobs SET status=CASE WHEN status IN ('queued','running') THEN 'failed' ELSE status END,finished_at=CASE WHEN status IN ('queued','running') THEN ? ELSE finished_at END,stopped_at=CASE WHEN status IN ('queued','running') THEN ? ELSE stopped_at END,stop_reason=CASE WHEN status IN ('queued','running') THEN 'initiator_erased' ELSE stop_reason END,error=CASE WHEN status IN ('queued','running') THEN 'Initiating owner erased; discovery stopped.' ELSE error END,initiator_id=NULL,initiator_version=NULL,initiator_role=NULL,initiator_revision=NULL,initiator_base_role=NULL WHERE initiator_id=?").bind(receipt.completedAt,receipt.completedAt,id),env.DB.prepare('UPDATE scheduled_reports SET actor_id=NULL WHERE actor_id=?').bind(id),env.DB.prepare("UPDATE catalog_route_batches SET actor_kind='anonymized',actor_ref=? WHERE actor_kind='operator' AND actor_ref=?").bind(crypto.randomUUID(),id),env.DB.prepare('UPDATE alert_team_deliveries SET operator_id=NULL WHERE operator_id=?').bind(id),...incidentOperatorErasureStatements(env,id),env.DB.prepare("UPDATE uptime_audit SET actor_kind='anonymized',actor_ref=? WHERE actor_kind='operator' AND actor_ref=?").bind(crypto.randomUUID(),id),env.DB.prepare("UPDATE definition_batches SET actor_kind='anonymized',actor_ref=? WHERE actor_kind='operator' AND actor_ref=?").bind(crypto.randomUUID(),id),env.DB.prepare('UPDATE slow_acknowledgements SET actor_id=NULL WHERE actor_id=?').bind(id),env.DB.prepare('UPDATE dependency_acks SET actor_id=NULL WHERE actor_id=?').bind(id),...discoveryOperatorErasure.map(sql=>env.DB.prepare(sql).bind(id)),env.DB.prepare('UPDATE alert_route_changes SET actor_ref=NULL WHERE actor_ref=?').bind(id),env.DB.prepare('UPDATE alert_drills SET started_by=NULL WHERE started_by=?').bind(id));
 // An erased monitor leaves no import marker, so a later import of the same source record starts afresh.
 if(kind==='monitor'&&!disposable)statements.push(env.DB.prepare('DELETE FROM uptime_business_import_targets WHERE monitor_id=?').bind(id),env.DB.prepare('DELETE FROM uptime_business_import_writes WHERE monitor_id=?').bind(id));
 statements.push(env.DB.prepare('INSERT INTO uptime_erasure_receipts(id,entity_kind,counts,completed_at) VALUES(?,?,?,?)').bind(receipt.id,kind,JSON.stringify(counts),receipt.completedAt),...(disposable?[]:await service.invalidateTransfersStatements()),auditStatement(env,kind==='operator'&&actor.ref===id?{kind:'anonymized',ref:crypto.randomUUID()}:actor,'erase',kind,receipt.id,'1',[],receipt.completedAt));
 if(disposable){
  // Copy the digest calculated by the admitted door. A missing or replaced claim
  // aborts the erasure, including tombstones, native audit and the receipt.
  const clause='agent=? AND key=? AND decision_id=?',args=[disposable.agentId,disposable.callKey,disposable.decisionId]
  statements.push(mutationGuard(env,`EXISTS(SELECT 1 FROM agent_door_calls WHERE ${clause})`,args),
   env.DB.prepare(`INSERT INTO uptime_agent_disposable_receipts(receipt_id,operator_id,replay_binding,drill_record,decision_id,argument_digest)
    SELECT ?,?,?,?,decision_id,digest FROM agent_door_calls WHERE ${clause}`).bind(receipt.id,disposable.operatorId,disposable.replayBinding,await drillRecord(disposable.binding,notes,edits),...args))
 }
 try{
  if(businessNamespaces.length)await eraseBusinessCustody(env,id,sponsor!,actingOwner.version,businessNamespaces,statements,await service.redactionStatements());
  else await env.DB.batch(statements);
 }catch(error){if(String(error).includes('last_owner')||(kind==='operator'&&entity.role==='owner'&&entity.status==='active'&&Number((await env.DB.prepare("SELECT COUNT(*) n FROM oa_operators WHERE role='owner' AND status='active'").first<any>())?.n)<=1))throw Error('The last owner cannot be erased. Use rer reset --yes locally or redeploy hosted.');if(String(error).includes('uptime_audit.id')||String(error).includes('agent_erasure_scope_changed'))throw Object.assign(Error('Installation changed during erasure. No data was erased; try again.'),{status:409});throw error}
 return {erased:true,receipt,selfErased:kind==='operator'&&actor.kind==='operator'&&actor.ref===id};
}
