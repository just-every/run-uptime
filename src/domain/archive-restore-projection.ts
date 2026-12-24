import {TRANSFER_BYTES,TRANSFER_ROWS} from './archive-transfer-limits.ts'
import {restoreMentions} from './incident-work/mention-archive.ts'
import {restoreAuxiliary} from './auxiliary-archive.ts'
import {restoreDiscoverySources} from './discovery-sources-archive.ts'
import {ARCHIVE_ROWS,RESTORED_BYTES,TABLES,assertBytes,portableArchive,type Tables} from './archive-schema.ts'
import {inactiveRecord,originalRecord} from './archive-originals.ts'
import {validateArchive} from './archive-validation.ts'
import {deliveryBody} from './archive-notification-validation.ts'

/** Plan the complete portable result before generating credentials or SQL writes.
 * The same rows are then installed and exported; sanitized originals are flat,
 * content-addressed history, including records already paused or quarantined.
 * `paused` names the revision that an earlier restore already paused a monitor with (archive-originals.ts). */
export async function projectRestore(input:Tables,migrations:any[],now=Date.now(),options:{transfer?:boolean;paused?:Map<string,number>}={}){
 const t:Tables=structuredClone(input);
 const history=new Map(t.archive_history.map(row=>[row.id,row]));
 const currentMigrations=new Map(migrations.map(row=>[row.version,row]));
 for(const row of t.migrations)currentMigrations.set(row.version,row);
 t.migrations=[...currentMigrations.values()].sort((a,b)=>a.version-b.version);
 // Rebuild each delivery envelope's exact body from its validated job event before installing it.
 for(const row of t.integration_deliveries){const e=JSON.parse(row.envelope);if(Object.hasOwn(e,'body'))continue;const job=t.notification_jobs.find(j=>j.id===row.id);row.envelope=JSON.stringify({id:e.id,tenant:e.tenant,destinationId:e.destinationId,event:e.event,protocol:e.protocol,body:deliveryBody(job,JSON.parse(job.event))})}
 for(const name of ['monitors','slots','outbox','notification_destinations','notification_jobs','integration_deliveries'])for(const row of t[name]){
  // Lease credentials are excluded even from historical originals.
  if(name==='slots'){row.lease_owner='restored-inactive';row.lease_until=0}
  const original={...row};Object.assign(row,inactiveRecord(name,original));
  // An already inactive current revision is itself the paused revision. This
  // makes restore/export/restore stable without losing a paused original.
  if(name==='monitors'&&(row.definition!==original.definition||row.state!==original.state)){
   const paused=options.paused?.get(row.id);
   row.revision=paused??Math.max(...t.revisions.filter(r=>r.monitor_id===row.id).map(r=>r.revision))+1;
   if(paused===undefined)t.revisions.push({monitor_id:row.id,revision:row.revision,definition:row.definition,created_at:now});
  }
  if(JSON.stringify(row)!==JSON.stringify(original)){const kept=await originalRecord(name,original);if(!history.has(kept.id))history.set(kept.id,kept)}
 }
 // Imported batches stay history: restored_at keeps them from undoing anything in the receiving installation.
 for(const row of t.definition_batches)if(row.restored_at===null)row.restored_at=now;
 for(const row of t.source_history_batches)if(row.restored_at===null)row.restored_at=now;
 restoreAuxiliary(t,now);
 restoreMentions(t,now);
 // A restored discovery source reads nothing until the receiving owner authorizes it again.
 restoreDiscoverySources(t);
 t.archive_history=[...history.values()];
 for(const name of TABLES)if(t[name].length>(options.transfer?TRANSFER_ROWS:ARCHIVE_ROWS))throw Error(`Archive row bound exceeded: ${name} (${ARCHIVE_ROWS})`);
 // Reserve the largest allowed export timestamp and the CLI's final newline.
 // Bounds include extension metadata, every new revision, and all history.
 const projected=await portableArchive(t,Number.MAX_SAFE_INTEGER),bytes=options.transfer?TRANSFER_BYTES:RESTORED_BYTES;assertBytes(projected,1,bytes);
 await validateArchive(projected,{...options,bytes});
 return t;
}
