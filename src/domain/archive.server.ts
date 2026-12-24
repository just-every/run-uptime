import {TRANSFER_BYTES,TRANSFER_ROWS} from './archive-transfer-limits.ts'
import {selectionFilter,requireSelectionMonitors,projectSelectionReplays} from './archive-selection.server.ts'
import {openSnapshot,storeSnapshot} from './failure-page-custody.server.ts'
import {snapshotMembers} from './failure-snapshot-sets.ts'
import {archiveInserts} from './archive-inserts.server.ts'
import {exportJournal,productFence} from './archive-fence.server.ts'
import {auditStatement,mutationGuard,type AuditActor} from './audit.server.ts'
import {assertArchiveInventory} from './archive-inventory.ts'
import type {Bindings} from './control.server.ts'
import {readCredential,sealCredential} from './notification-credentials.server.ts'
import {ARCHIVE_BYTES,ARCHIVE_ROWS,RESTORED_BYTES,TABLES,columns,assertBytes,digest,portableArchive,type Tables,type ArchiveSelection} from './archive-schema.ts'
import {validateArchive} from './archive-validation.ts'
import {projectRestore} from './archive-restore-projection.ts'
import {ORIGINALS_READ,checkOriginals,leaveOutCopies,namedOriginals,wholeOriginals,type Pauses} from './archive-originals.ts'
import {doorBatchArchive} from './business-import/archive.server.ts'
import {dayMs} from './availability-backfill.server.ts'
import {quietSlots} from './quiet-checks.ts'
/** Explicit projections prevent future credential columns silently becoming portable. */
export async function archive(env:Bindings,selection?:ArchiveSelection,options:{transfer?:boolean;recordsOnly?:number}={}){
 const rowLimit=options.transfer?TRANSFER_ROWS:ARCHIVE_ROWS;
 if(selection)await requireSelectionMonitors(env,selection);
 await assertArchiveInventory(env.DB);
 if(await env.DB.prepare('SELECT 1 FROM uptime_restores').first())throw Error('A restore is under way: finish or abandon it before an export');
 if(options.recordsOnly)await assertRecordsFit(env.DB,options.recordsOnly);
 else await assertHistoryFits(env.DB,selection,rowLimit,options.transfer?TRANSFER_BYTES:ARCHIVE_BYTES);
 const checks=options.recordsOnly?await namedOriginals(env.DB):null;
 const queries=TABLES.map(name=>{
  if(checks&&Object.hasOwn(namedHistory,name))return env.DB.prepare(namedHistory[name]).bind(checks.slots);
  if(checks&&name==='archive_history')return env.DB.prepare(`${ORIGINALS_READ} LIMIT ${rowLimit+1}`).bind(checks.history);
  const filter=selection?selectionFilter(name,selection):{sql:'1',params:[]};
  const where=[filter.sql,...(name.startsWith('integration_')?["namespace='uptime-notifications'"]:[])].join(' AND ');
  if(name==='failure_snapshots')return env.DB.prepare(`SELECT ${columns[name].join(',')} FROM failure_snapshots WHERE expires_at>? AND (${where}) ORDER BY rowid LIMIT ${rowLimit+1}`).bind(Date.now(),...filter.params);
  if(name==='notification_destinations')return env.DB.prepare(`SELECT d.id,d.name,d.kind,d.enabled,d.created_at,d.deleted_at,d.webhook_template,c.id credential_id,c.destination_id,c.created_at credential_created_at,c.endpoint,c.signing_secret,c.ciphertext,c.retired_at,c.unavailable_at FROM notification_destinations d LEFT JOIN notification_credentials c ON c.id=d.credential_id ORDER BY d.rowid LIMIT ${rowLimit+1}`);
  if(name==='observations')return env.DB.prepare(`SELECT ${columns[name].join(',')} FROM check_observations WHERE ${where} ORDER BY packed,storage_order,attempt LIMIT ${rowLimit+1}`).bind(...filter.params);
  return env.DB.prepare(`SELECT ${columns[name].join(',')} FROM ${name} WHERE ${where} ORDER BY rowid LIMIT ${rowLimit+1}`).bind(...filter.params);
 });
 const selected=selection?JSON.stringify(selection.monitorIds):null;
 queries.push(checks?env.DB.prepare(namedHosted).bind(checks.slots):env.DB.prepare(`SELECT * FROM (${quietSlots(column=>selected===null?'?1 IS NULL':`${column} IN (SELECT value FROM json_each(?1))`,'1')}) ORDER BY monitor_id,due_at LIMIT ${rowLimit+1}`).bind(selected));
 const results=await env.DB.batch(queries),t:Tables={};
 for(let i=0;i<TABLES.length;i++){const name=TABLES[i],rows=results[i].results;if(rows.length>rowLimit)throw Error(`Archive row bound exceeded: ${name} (at least ${rows.length} rows, limit ${rowLimit})`);t[name]=rows}
 // A quiet check has no slot row (quiet-checks.ts). The archive carries it as the slot and observations it stands for.
 for(const slot of results[TABLES.length].results as any[]){
  if(!options.recordsOnly)t.slots.push(Object.fromEntries(columns.slots.map(column=>[column,slot[column]])));
  for(const o of JSON.parse(slot.hosted).attempts)t.observations.push({id:o.id,slot_id:slot.id,probe:o.probe,attempt:o.attempt,evidence:JSON.stringify(o)});
 }
 for(const name of ['slots','observations'])if(t[name].length>rowLimit)throw Error(`Archive row bound exceeded: ${name} (at least ${t[name].length} rows, limit ${rowLimit})`);
 // The archive carries one failure snapshot for each attempt, whichever row stores it here.
 t.failure_snapshots=t.failure_snapshots.flatMap(snapshotMembers).map(row=>Object.fromEntries(columns.failure_snapshots.map(column=>[column,row[column]])));
 if(t.failure_snapshots.length>rowLimit)throw Error(`Archive row bound exceeded: failure_snapshots (at least ${t.failure_snapshots.length} rows, limit ${rowLimit})`);
 for(const row of t.failure_snapshots)row.snapshot=JSON.stringify(await openSnapshot(env,row,true));
 for(const row of t.notification_destinations){
  let address=null;
  const unavailableDefinition=row.ciphertext===null&&row.endpoint===null&&row.signing_secret===null&&row.retired_at===null&&row.unavailable_at!==null;
  if(row.kind==='email'&&row.deleted_at===null&&!unavailableDefinition){
   try{address=(await readCredential(env,{...row,id:row.credential_id,created_at:row.credential_created_at})).endpoint}
   catch{throw Error('Archive email definition unavailable: restore notification credential custody before export')}
  }
  const value={...Object.fromEntries(columns.notification_destinations.filter(k=>k!=='address').map(k=>[k,row[k]])),address};Object.keys(row).forEach(k=>delete row[k]);Object.assign(row,value);
 }
 for(const row of t.slots){row.lease_owner='restored-inactive';row.lease_until=0}
 if(checks){
  const originals=await checkOriginals(env.DB,t.slots);
  t.slots=t.slots.map(row=>originals.get(row.id)?.original??row);
  t.archive_history=await wholeOriginals(env.DB,t,t.archive_history);
 }
 // Import-door batches travel as definition-batch history beside the batches Uptime wrote itself.
 const door=await doorBatchArchive(env);t.definition_batches.push(...door.batches);t.definition_batch_entries.push(...door.entries.filter(row=>!selection||selection.monitorIds.includes(row.monitor_id)));
 for(const name of ['definition_batches','definition_batch_entries'])if(t[name].length>rowLimit)throw Error(`Archive row bound exceeded: ${name} (${t[name].length} rows, limit ${rowLimit})`);
 // DELIVERY-002: webhook envelopes omit their request body; restore rebuilds it from the archived job event.
 // Slack retains its exact historical message, including the original local-time spelling (U10).
 for(const row of t.integration_deliveries){const e=JSON.parse(row.envelope),job=t.notification_jobs.find(j=>j.id===row.id);if(!job)throw Error('Archive notification delivery is orphaned');e.destinationId=job.destination_id;if(e.protocol==='webhook')delete e.body;row.envelope=JSON.stringify(e)}
 const history=new Map<string,any>();
 for(const row of t.archive_history){
  if(row.table_name==='integration_deliveries'){const record=JSON.parse(row.record),e=JSON.parse(record.envelope);if(e.protocol==='webhook')delete e.body;record.envelope=JSON.stringify(e);row.record=JSON.stringify(record);row.id=await digest(`${row.table_name}\n${row.record}`)}
  history.set(row.id,row);
 }
 t.archive_history=[...history.values()];
 for(const row of t.integration_replays){const envelope=JSON.parse(row.envelope);if(!t.notification_destinations.some(d=>d.id===envelope.destinationId)){const credential=await env.DB.prepare('SELECT destination_id FROM notification_credentials WHERE id=?').bind(envelope.destinationId).first<{destination_id:string}>();if(!credential)throw Error('Archive notification replay destination unavailable');envelope.destinationId=credential.destination_id;row.envelope=JSON.stringify(envelope)}}
 if(selection)projectSelectionReplays(t,selection);
 const left=options.recordsOnly?leaveOutCopies(t):null;
 const result=await portableArchive(t,Date.now(),await exportJournal(env),selection);
 if(!left){assertBytes(result,1,options.transfer?TRANSFER_BYTES:undefined);await validateArchive(result,options);return result}
 const {tables,...rest}=result.payload,revisions=t.revisions.filter(row=>!left.made.has(row)),limit=options.recordsOnly!;
 const records={payload:{...rest,tables:{...tables,revisions},pauses:left.pauses}};
 try{assertBytes(records,0,limit+(restoredBefore(t,left.pauses)?RESTORE_NOTES_BYTES:0))}catch{throw recordsTooLarge(limit)}
 await validateArchive(result,options);
 return records;
}
/** What the restores of an installation note in it themselves (which revision paused a monitor, when a batch came back) takes this
 * much beyond the bound of the records. An installation at the bound can therefore be saved again after it was restored. */
export const RESTORE_NOTES_BYTES=64*1024;
const restoredBefore=(t:Tables,{untouched,changed}:Pauses)=>untouched.length+changed.length>0||t.definition_batches.some(row=>row.restored_at!==null)||t.source_history_batches.some(row=>row.restored_at!==null);
// A store too large for one archive is read in pages (archive-pages.server.ts). Its first page is an archive that is whole in
// itself: every record that does not grow with each check, and the checks that an alert, a failure page, a clean-up or an
// original among the records names. The other checks and the audit follow in pages of their own.
const named=`(SELECT slot_id FROM outbox UNION SELECT slot_id FROM failure_snapshots UNION SELECT slot_id FROM cleanup_debt
 UNION SELECT value FROM json_each(?1)) n`;
const namedHistory:Record<string,string>={
 slots:`SELECT ${columns.slots.map(column=>'s.'+column).join(',')} FROM ${named} CROSS JOIN slots s ON s.id=n.slot_id ORDER BY s.rowid`,
 observations:`SELECT ${columns.observations.map(column=>'o.'+column).join(',')} FROM ${named} CROSS JOIN observations o ON o.slot_id=n.slot_id ORDER BY o.rowid`,
 uptime_audit:`SELECT ${columns.uptime_audit.join(',')} FROM uptime_audit WHERE 0 AND ?1 IS NULL`,
};
const namedHosted=`SELECT s.id,s.hosted FROM ${named} CROSS JOIN slots s ON s.id=n.slot_id WHERE json_type(s.hosted,'$.attempts')='array'`;
const recordsTooLarge=(limit:number)=>Error(`The settings, incidents and alerts take more than the ${limit/1024/1024} MiB that a backup in pages can bring back. Use Time Travel or a SQL export: see docs/data.md`);
// The texts that grow with every incident, each at least once in the records. Far more of them than fit are not read into memory first.
// The original of an alert that is still here stands in its place, and that of a check comes with the checks.
async function assertRecordsFit(db:D1Database,limit:number){
 const here=(table:string)=>`EXISTS(SELECT 1 FROM ${table} WHERE id=CASE WHEN json_valid(h.record) THEN json_extract(h.record,'$.id') END)`;
 const texts=['SELECT event AS body FROM outbox','SELECT event FROM notification_jobs',
  `SELECT record FROM archive_history h WHERE CASE table_name WHEN 'integration_deliveries' THEN 0 WHEN 'slots' THEN 0 WHEN 'outbox' THEN NOT ${here('outbox')} WHEN 'notification_jobs' THEN NOT ${here('notification_jobs')} ELSE 1 END`];
 const sums=await db.batch<{n:number|null}>(texts.map(sql=>db.prepare(`WITH t(body) AS (${sql} LIMIT 20000) SELECT SUM(length(body)) AS n FROM t`)));
 if(sums.reduce((sum,{results})=>sum+(results[0].n??0),0)>limit)throw recordsTooLarge(limit);
}
// A store far over the bound says so after reading at most the rows the bound allows. Without this the export would open every packed
// check of every month first, and hold the database that checks and alerts wait for.
const SLOT_BYTES=200 // A slot carries its check's definition, so none takes less.
async function assertHistoryFits(db:D1Database,selection:ArchiveSelection|undefined,rowLimit:number,byteLimit:number){
 const most=Math.min(rowLimit,Math.ceil(byteLimit/SLOT_BYTES)),where=selection?'monitor_id IN (SELECT value FROM json_each(?2))':'?2 IS NULL',chosen=selection?JSON.stringify(selection.monitorIds):null;
 const [slots,packed]=await db.batch<{n:number|null}>([
  db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM slots WHERE ${where} LIMIT ?1)`).bind(most+1,chosen),
  db.prepare(`SELECT SUM(length(checks)) AS n FROM (SELECT checks FROM availability_buckets WHERE checks IS NOT NULL AND ${where} LIMIT ?1)`).bind(10_000,chosen),
 ]);
 const rows=slots.results[0].n??0,bytes=packed.results[0].n??0,instead='. Back up a history of this size in pages: see docs/data.md';
 if(rows>rowLimit)throw Error(`Archive row bound exceeded: slots (at least ${rows} rows, limit ${rowLimit})${instead}`);
 // An archive repeats a check's definition, so it is always larger than what the store holds of it.
 const least=Math.max(bytes,rows>most?rows*SLOT_BYTES:0);
 if(least>byteLimit)throw Error(`Archive exceeds ${byteLimit===ARCHIVE_BYTES?'2 MiB':'transfer byte bound'}; at least ${least} bytes projected, limit ${byteLimit}${instead}`);
}

export async function restore(env:Bindings,input:any,receipt?:{id:string;sha256:string},options:{laterJournal?:any;actor?:AuditActor;manifest?:any;transfer?:boolean;pages?:PagedRestore}={}){
 const inputTables=await validateArchive(input,options),now=Date.now();
 const pages=options.pages,fence=(tables:Tables)=>productFence(env,tables,input.payload.erasureFence??options.manifest,options.laterJournal);
 let fenceStatements=pages?[]:await fence(inputTables);
 await assertArchiveInventory(env.DB);
 if(!pages&&!await archiveRestoreAvailable(env))throw Error('Restore requires empty installation');
 const migrations=await env.DB.prepare('SELECT version,applied_at FROM migrations ORDER BY rowid').all();
 const t=await projectRestore(inputTables,migrations.results,now,{transfer:options.transfer,paused:pages?.paused}),statements:D1PreparedStatement[]=[],groups=new Map<string,any[]>();
 // The originals that this restore makes again are read against the erasure journal like those that came with it.
 if(pages)fenceStatements=await fence({...inputTables,archive_history:t.archive_history});
 const collect=(name:string,row:any)=>{if(!groups.has(name))groups.set(name,[]);groups.get(name)!.push(row)};
 const actor=options.actor??{kind:'feature',ref:'archive-transfer'},auditReceipt=pages?.id??crypto.randomUUID();
 t.uptime_audit.push({id:auditReceipt,actor_kind:actor.kind,actor_ref:actor.ref,occurred_at:now,action:'archive_restore',subject_kind:'archive',subject_ref:auditReceipt});
 if(t.uptime_audit.length>(options.transfer?TRANSFER_ROWS:ARCHIVE_ROWS))throw Error('Archive audit row bound exceeded');
 assertBytes(await portableArchive(t,Number.MAX_SAFE_INTEGER,input.payload.erasureFence??options.manifest),1,options.transfer?TRANSFER_BYTES:RESTORED_BYTES);
 // The checks of a backup in pages are in place already, each with the original of a check that was still running.
 if(pages){const earlier=new Set(inputTables.archive_history.map(row=>row.id));t.slots=[];t.observations=[];t.archive_history=t.archive_history.filter(row=>row.table_name!=='slots'||earlier.has(row.id))}
 for(const name of TABLES)for(const original of t[name]){
  if(name==='uptime_audit'&&original.id===auditReceipt)continue;
  const row={...original};
  if(name==='notification_destinations'){
   const credentialId=crypto.randomUUID(),address=row.address;delete row.address;row.credential_id=credentialId;
   const credential:any={id:credentialId,destination_id:row.id,created_at:now};
   if(row.kind==='email'&&address!==null&&row.deleted_at===null)credential.ciphertext=await sealCredential(env,credential,{endpoint:address,signing_secret:null});else credential.unavailable_at=now;
   collect('notification_credentials',credential);
  }
  if(name==='failure_snapshots')row.snapshot=await storeSnapshot(env,row,JSON.parse(row.snapshot),true);
  if(name==='scheduled_reports')row.actor_id=null;
  if(name==='notification_jobs'){row.credential_id='restored-inactive';row.claim=null;row.claim_until=null}
  if(name==='integration_deliveries'){
   row.fingerprint='restored-inactive';row.destination_hash='unavailable:restored-inactive';row.claim=null;row.claim_until=null;
  }
  if(name==='integration_replays')row.fingerprint=await digest(row.envelope);
  if(['uptime_audit','uptime_erasure_receipts'].includes(name)){
   const keys=Object.keys(row).filter(k=>name!=='uptime_audit'||!['actor_kind','actor_ref'].includes(k));
   const actor=name==='uptime_audit'?` AND ((actor_kind IS ? AND actor_ref IS ?) OR (actor_kind IN ('operator','anonymized') AND ? IN ('operator','anonymized') AND (actor_kind='anonymized' OR ?='anonymized')))`:'';
   const values=name==='uptime_audit'?[row.actor_kind,row.actor_ref,row.actor_kind,row.actor_kind]:[];
   statements.push(mutationGuard(env,`NOT EXISTS(SELECT 1 FROM ${name} WHERE id=? AND NOT (${keys.map(k=>`${k} IS ?`).join(' AND ')}${actor}))`,[row.id,...keys.map(k=>row[k]),...values]));
  }
  collect(name,row);
 }
 // Suppress the observation trigger only within this atomic restore batch.
 if(t.observations.length)statements.push(env.DB.prepare("INSERT INTO availability_bucket_history(monitor_id,day) VALUES('',-1)"));
 statements.push(...archiveInserts(env,groups));
 if(t.observations.length){
  statements.push(env.DB.prepare("DELETE FROM availability_bucket_history WHERE monitor_id='' AND day=-1"));
  for(const {id} of t.monitors)statements.push(env.DB.prepare(`INSERT INTO availability_buckets(monitor_id,starts_at,slots)
   SELECT monitor_id,starts_at,jsonb_group_object(slot_key,record)
   FROM availability_bucket_slots s WHERE monitor_id=?
     AND EXISTS(SELECT 1 FROM observations WHERE slot_id=s.slot_key)
   GROUP BY starts_at
   ON CONFLICT(monitor_id,starts_at) DO UPDATE SET slots=excluded.slots,version=excluded.version`).bind(id));
  // Read hydration can skip days whose restored projection is already complete.
  statements.push(env.DB.prepare(`INSERT OR IGNORE INTO availability_bucket_history(monitor_id,day)
   SELECT DISTINCT monitor_id,starts_at-starts_at%? FROM availability_buckets
   WHERE starts_at<(SELECT day FROM availability_bucket_history WHERE monitor_id='' AND day>=0)`).bind(dayMs));
 }
 statements.push(auditStatement(env,actor,'archive_restore','archive',auditReceipt,'1',[],now));
 // Guard inside the transaction as well: a concurrent product insertion must
 // make the entire restore fail rather than combine two installations.
 const guard=(pages?checks.filter(name=>!pages.brought.includes(name)):checks).map(n=>`(${occupied(n)})`).join('+');
 if(pages)statements.unshift(...pages.end);
 statements.unshift(env.DB.prepare(`INSERT INTO archive_history(id,table_name,record) SELECT 'restore-guard','restore-guard',NULL WHERE (${guard})>0`));
 statements.push(env.DB.prepare('INSERT OR IGNORE INTO evidence_generation(monitor_id) SELECT id FROM monitors'));
 statements.unshift(...fenceStatements);
 if(receipt)statements.push(env.DB.prepare('INSERT INTO rer_portability_product_restore(id,sha256) VALUES(?,?)').bind(receipt.id,receipt.sha256));
 if(statements.length)await env.DB.batch(statements);return {restored:true,enabled:false,executionReauthorizationRequired:true};
}

 const empty=TABLES.filter(n=>n!=='migrations'&&n!=='uptime_audit'&&n!=='uptime_erasure_receipts');
 // Installation auth/migration ledgers and runner registration/contact may
 // exist. Contact is recorded even by an idle fresh runner, not product data.
 // The receiving owner's own sign-in mail attempts belong to that auth ledger:
 // a hosted owner must sign in by email before restoring.
 // Every product/history table, including orphan observations and retired
 // credentials, must be empty; restore leaves local runner authority intact.
 const checks=[...empty,'notification_credentials','notification_claim_custody','heartbeat_authority','heartbeat_claims','uptime_restores'];
 // One row is enough to know: a running installation can hold millions.
 const occupied=(n:string)=>`SELECT EXISTS(SELECT 1 FROM ${n}${n==='auxiliary_attempts'?" WHERE scope<>'auth-mail'":''}) AS n`;
export async function archiveRestoreAvailable(env:Bindings){
 const counts=await env.DB.batch(checks.map(n=>env.DB.prepare(occupied(n))));
 return !counts.some(r=>Number((r.results[0] as any).n)>0);
}
/** Aborts the batch it stands in unless every table a restore fills is empty. */
export const restoreAvailableGuard=(env:Bindings)=>mutationGuard(env,`${checks.map(n=>`(${occupied(n)})`).join('+')}=0`);
/** The last step of a restore in pages: the revisions that earlier restores paused monitors with, the tables its own earlier
 * steps filled, and what ends it in the same transaction. */
export type PagedRestore={id:string;paused:Map<string,number>;brought:string[];end:D1PreparedStatement[]};
