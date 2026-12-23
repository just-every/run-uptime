import {transferCheckpoint,archiveFileIdentity} from './transfer-checkpoint.mjs';
import { open, mkdir, lstat, readFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { constants } from 'node:fs';
import { Readable } from 'node:stream';
import { createPortability, readArchive, PortabilityError, canonicalJson } from '@runeditrun/rer/modules/portability';
import { readLegacyArchive } from '@runeditrun/rer/modules/portability/format';
import { absent, privateFile, promote } from '@runeditrun/rer/modules/portability/cli-options';
import { readLocalSettings } from '../local-settings.mjs';
import { startLocalWorker } from '../local-worker.mjs';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';
import { productPolicy } from './transfer-policy.mjs';
import { migrationReplay } from '@runeditrun/rer/modules/portability/migration-history';
import { catalogue, policy as archivePolicy } from '@runeditrun/rer/modules/portability/catalogue';
import { sameSchemaMigrations, additiveBridge } from '@runeditrun/rer/internal/modules/portability/bridge.mjs';
import { readLedger } from '@runeditrun/rer/internal/modules/portability/ledgers.mjs';
import { migrationHistory } from './migration-history.mjs';
import { fileURLToPath } from 'node:url';
import {permission,AccessError} from '../../src/domain/access.server.ts';
import {authorizedDatabase,auditAccess} from '../../src/domain/access-database.server.ts';
import {MfaError} from '../../src/domain/mfa/policy.server.ts';
import {validateJournal} from '../../src/domain/archive-fence.server.ts';
async function* records(path, reader = readArchive) {
 const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
 try { yield* reader(Readable.toWeb(file.createReadStream({ autoClose: false }))); }
 finally { await file.close(); }
}
// The later backup named with --journal says what its installation erased up to then. Only whole files are read.
async function laterErasures(path, older) {
 let later;
 for await (const record of records(path)) if (record.kind === 'manifest') later = record;
 if (later.sourceIdentity !== older.sourceIdentity || later.epoch < older.epoch) throw new PortabilityError('later_journal');
 // An erasure inside rows that stay leaves only this mark. It does not say which rows, so no older backup is safe.
 if (later.epoch > older.epoch && later.journal.includes(await tombstone(later.sourceIdentity, 'rer_portability_state', { id: 1 }))) throw new PortabilityError('erasure_epoch');
 return validateJournal({ sourceIdentity: later.sourceIdentity, epoch: later.epoch, journal: later.journal });
}
export async function transfer(direction, path, laterArchive) {
 let laterJournal, validatedManifest,sourceHash;
 if(!['export','import'].includes(direction)||!isAbsolute(path)||laterArchive!==undefined&&(direction!=='import'||!isAbsolute(laterArchive)))throw Error('Choose export or import and an absolute archive path');
 if(laterArchive!==undefined&&process.env.UPTIME_LATER_JOURNAL)throw Error('Give either --journal or UPTIME_LATER_JOURNAL');
 if(direction==='import'&&process.env.UPTIME_LATER_JOURNAL){const journalPath=process.env.UPTIME_LATER_JOURNAL;if(!isAbsolute(journalPath))throw Error('UPTIME_LATER_JOURNAL must be an absolute file path');const stat=await lstat(journalPath);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>8*1024*1024)throw Error('Invalid erasure journal file');laterJournal=validateJournal(JSON.parse(await readFile(journalPath,'utf8')))}
 if (direction === 'export') await absent(path);
 else try { sourceHash=await archiveFileIdentity(path);for await (const record of records(path)) if (record.kind === 'manifest') validatedManifest = record; } catch (error) {
  // Archives from Uptime 0.1.2 and earlier predate Base's metadata binding. Base reads them only through an
  // acknowledged recovery into an installation without an owner, which Uptime's setup-first import cannot offer.
  if (!(error instanceof PortabilityError)) throw error;
  let legacy = false; try { for await (const record of records(path, readLegacyArchive)) {} legacy = true; } catch {}
  throw legacy ? new PortabilityError('legacy_archive_unbound', 409) : error;
 }
 if (laterArchive !== undefined) laterJournal = await laterErasures(laterArchive, validatedManifest);
 const cookie=process.env.UPTIME_ACCESS_COOKIE;
 if(!cookie||/[\r\n]/.test(cookie))throw new MfaError(401,'session_required');
 const settings = await readLocalSettings();
 const worker = await startLocalWorker({ bindings: settings, assets: false });
 let service, id, complete = false, manifest, closing,checkpoint;
 const temporary = path + '.partial';
 try {
  const env = { ...settings, UPTIME_LOCAL_REVIEW:'true', DB: await worker.getD1Database('DB') };
  const request=new Request(new URL(direction==='export'?'/api/archive':'/api/restore',settings.UPTIME_ORIGIN),{method:direction==='export'?'GET':'POST',headers:{host:new URL(settings.UPTIME_ORIGIN).host,cookie,origin:settings.UPTIME_ORIGIN}});
  // A local filesystem command holds the same live Base session and five-minute
  // factor proof as HTTP. Re-read authority at every progress boundary. Product
  // writes also carry the session/version/factor fence in their D1 transaction.
  const authorize=()=>permission(env,request);
  const access=await authorize();
  const db=authorizedDatabase(env,access);
  const policy = productPolicy({...env,DB:db}, () => id, () => ({manifest,laterJournal,actor:{kind:'operator',ref:access.session.operator.id}}),authorize);
  if(direction==='export')policy.partBytes=128*1024;
  // The migrations this installation applied, in Wrangler's applied order, so an archive made before later additive migrations
  // (new tables, columns with defaults, indexes) restores into it instead of being refused for a ledger it has outgrown.
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const history = await migrationHistory(env.DB, root);
  const migrations = async () => migrationReplay(history.plan, policy);
  if (direction === 'import') {
   // The package creates its local identity before checking compatibility. The
   // setup-first seed refuses product/schema/migration incompatibility before
   // that write, using the same read-only checks and keeping its final checks.
   const config = archivePolicy(policy);
   if(!Array.isArray(validatedManifest.payloads)||validatedManifest.payloads.length!==1||validatedManifest.payloads[0].name!=='uptime')throw new PortabilityError('invalid_product_payload');
   if (validatedManifest.product !== config.product) throw new PortabilityError('wrong_product');
   const ledger = await readLedger(env.DB);
   const cat = await catalogue(env.DB, config);
   if (!config.acceptedSchemas[validatedManifest.schema]) {
    const archived = () => validatedManifest.migrationLedger?.entries;
    if (validatedManifest.schema === cat.identity) await sameSchemaMigrations(env.DB, ledger, validatedManifest, cat, migrations, archived);
    else await additiveBridge(env.DB, ledger, validatedManifest, cat, migrations, archived);
   }
  }
  // Compatibility and resume ownership refuse before initializing transfer
  // identity or recording an access receipt in the receiving installation.
  const priorIdentity=await env.DB.prepare('SELECT source_identity FROM rer_portability_state WHERE id=1').first();
  const checkpointPath=path+'.'+direction+'.transfer.json';
  if(!priorIdentity&&await lstat(checkpointPath).catch(error=>{if(error.code!=='ENOENT')throw error}))throw Error('Transfer checkpoint installation unavailable');
  const {state:portabilityState}=await import('@runeditrun/rer/modules/portability/storage');
  const state=priorIdentity??await portabilityState(db);
  const identity={installation:state.source_identity,owner:access.session.operator.id};
  if(direction==='export')await mkdir(dirname(path),{recursive:true,mode:0o700});
  checkpoint=transferCheckpoint(path,direction,identity);
  const saved=await checkpoint.read();
  if(saved&&direction==='import'&&saved.sourceHash!==sourceHash)throw Error('Transfer checkpoint archive changed');
  if(saved){
   const job=await env.DB.prepare('SELECT actor,kind FROM rer_portability_jobs WHERE id=?').bind(saved.id).first();
   if(!job||job.actor!==access.session.operator.id||job.kind!==direction)throw Error('Transfer checkpoint owner mismatch');
   id=saved.id;
  }
  await auditAccess(env,access);
  service = await createPortability({ db, policy, migrations });
  if(saved)await service.status(id);
  if (direction === 'export') {
   await mkdir(dirname(path), { recursive: true, mode: 0o700 });
   const file = await privateFile(temporary, Boolean(saved));
   try {
    await authorize();id = id??await service.exports.create(access.session.operator.id);
    await checkpoint.write({id});
    for(;;){await authorize();if((await service.exports.advance(id, { maxParts: 16 })).phase!=='building')break}
    await authorize();const reader = (await service.exports.download(id)).getReader();
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; await authorize();await file.writeFile(value); } }
    finally { await reader.cancel(); reader.releaseLock(); }
    await file.sync();
   } finally { await file.close(); }
   for await (const record of records(temporary)) { if (record.kind === 'manifest') manifest = record; if (record.kind === 'closing') closing = record; }
   await authorize();await promote(temporary, path); complete = true;
  } else {
   for await (const record of records(path)) {
    await authorize();
    if (record.kind === 'manifest') {
     if (canonicalJson(record) !== canonicalJson(validatedManifest)) throw new PortabilityError('archive_changed');
     manifest = record;
     if(id){const row=await env.DB.prepare('SELECT metadata FROM rer_portability_jobs WHERE id=?').bind(id).first();if(canonicalJson(JSON.parse(row.metadata).manifest)!==canonicalJson(manifest))throw Error('Transfer checkpoint manifest mismatch')}
     else{id=await service.imports.create(manifest,access.session.operator.id);await checkpoint.write({id,sourceHash})}
    }
    else if (record.kind === 'part') await service.imports.uploadPart(id, record.index, record);
    else closing = record;
   }
   if(await archiveFileIdentity(path)!==sourceHash)throw Error('Archive changed during transfer');
   await authorize();
   try { await service.imports.finalize(id, { contentHash: closing.contentHash, archiveHash: closing.archiveHash, laterJournal }); }
   catch (error) {
    // This backup can never be restored here. Close its job, so that a newer backup can be.
    if (error instanceof PortabilityError && /^(?:erasure_epoch$|Archive (?:contains|references) erased )/.test(error.code)) { await service.imports.abort(id); await checkpoint.remove(); }
    throw error;
   }
   complete = true;
  }
  return { contentHash: closing.contentHash, payloads: manifest.payloads.map(({ name, size }) => ({ name, size })), exclusions: Object.values((await import('../../src/domain/archive-inventory.ts')).installationLocalTables), requiredConfiguration: manifest.requiredConfiguration };
 } finally {
  // Failures keep durable jobs and private partial files for the next invocation.
  // Erasure invalidates these jobs through the existing Base transfer fence.
  if(complete){if(direction==='export')await service.exports.abort(id);await checkpoint.remove()}
  await worker.dispose();
 }
}
if (import.meta.main && process.send) {
 try {
  process.send({ ok: true, ...await transfer(process.argv[2], process.argv[3], process.argv[4]) });
 } catch (error) {
  process.send({
   ok: false,
   refused: error instanceof PortabilityError || error instanceof MfaError || error instanceof AccessError || /Restore requires empty|EEXIST/.test(error.message),
   reason: error instanceof PortabilityError ? error.code.split(':')[0] : error instanceof AccessError ? (error.status===401?'session_required':'permission_required') : error.code ?? error.name,
  });
  process.exitCode = 1;
 }
}
