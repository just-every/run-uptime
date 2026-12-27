#!/usr/bin/env node
import {isHistoryFile,localHistoryCommand,remoteHistoryCommand,printHistory} from './definitions-history.mjs';
// Monitor definition files for a local installation, through the same import door as the console's Definitions view:
//   node scripts/definitions.mjs validate --input uptime.monitors.json   (writes nothing; exits 1 if any entry is refused or unsupported)
//   node scripts/definitions.mjs preview  --input FILE [--source auto|uptime.monitors|uptimerobot|pingdom|betterstack-heartbeats|site24x7|uptimerobot-log]
//   node scripts/definitions.mjs apply    --input FILE --digest PLAN_DIGEST [--source SOURCE]   (plans through the door; applies only that reviewed plan)
//   node scripts/definitions.mjs export   --output uptime.monitors.json   (read-only; a new file only)
//   node scripts/definitions.mjs apply    --batch BATCH_ID --digest SAVED_FINGERPRINT
//   node scripts/definitions.mjs batches
//   node scripts/definitions.mjs undo     --batch BATCH_ID
// Add --json for machine output. Stop rer dev or preview first: like export and import, this holds the local operation.
import { lstat, open, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLocalSettings } from './local-settings.mjs';
import { startLocalWorker } from './local-worker.mjs';
import { localOperation } from '@runeditrun/rer/local/operation';
import { privateFile, promote } from '@runeditrun/rer/modules/portability/cli-options';
import { createHash, randomUUID } from 'node:crypto';
import { parseJson, decodeDefinitionBytes, DEFINITION_BYTES, DEFINITION_MONITORS } from '../src/domain/definitions/format.ts';
import { recogniseFile, exportDefinitions, undoBatch } from '../src/domain/definitions/index.server.ts';
import { operatorImport } from '../src/domain/business-import/door.server.ts';
import { ensureFirstRunner } from '../src/domain/runner-registration.server.ts';
import { doorPlanView, previewDefinitions } from '../src/domain/business-import/plan-view.server.ts';
import { importHistory } from '../src/domain/business-import/history.server.ts';
import {pingdomMove} from '../src/domain/pingdom-move/move.server.ts';
import {remoteDefinitions} from './definitions-http.mjs';
import { importPlaywright } from './playwright-import/cli.mjs';
import {permission,accessFence} from '../src/domain/access.server.ts';
import {authorizedDatabase,auditAccess} from '../src/domain/access-database.server.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const commands = { 'history-batches': [], 'history-remove': ['--batch'], 'history-cutover': ['--monitor','--at'], 'import-playwright': ['--input', '--fixtures', '--lock', '--output', '--base'], validate: ['--input', '--source','--source-monitor','--extracted-at','--from','--to'], test: ['--input','--source','--source-monitor','--extracted-at','--from','--to'], preview: ['--input', '--source','--source-monitor','--extracted-at','--from','--to'], apply: ['--input', '--source', '--batch', '--digest','--source-monitor','--extracted-at','--from','--to'], export: ['--output'], batches: [], undo: ['--batch'] };

function parse(argv) {
 const [command, ...rest] = argv, options = {};
 if (!Object.hasOwn(commands, command)) throw usage(`Unknown command. Use one of: ${Object.keys(commands).join(', ')}.`);
 for (let i = 0; i < rest.length; i++) {
  const flag = rest[i];
  if (flag === '--json') { options.json = true; continue; }
  if (!(commands[command].includes(flag) || flag === '--locations' && ['preview','apply'].includes(command) || flag === '--origin' || flag === '--environment') || options[flag.slice(2)] !== undefined) throw usage(`Unsupported or repeated flag ${String(flag).slice(0, 40)} for ${command}.`);
  const value = rest[++i];
  if (value === undefined || value.startsWith('--')) throw usage(`A value is required for ${flag}.`);
  options[flag.slice(2)] = value;
 }
 if (command === 'apply' && options.batch !== undefined) {
  if (!options.batch.startsWith('business:') || !options.digest || Object.keys(options).some(k => !['batch', 'digest', 'json'].includes(k))) throw usage('To continue a local file use apply --batch BATCH_ID --digest SAVED_FINGERPRINT from batches, without --input or --origin.');
  return { command, options };
 }
 for (const required of { validate: ['input'], test:['input'], preview: ['input'], apply: ['input', 'digest'], export: ['output'], undo: ['batch'], 'history-remove':['batch'], 'history-cutover':['monitor','at'] }[command] ?? []) if (options[required] === undefined) throw usage(`${command} needs --${required}.`);
 return { command, options };
}
const usage = message => Object.assign(Error(message), { exitCode: 2 });

async function readInput(path, allowTypeScript = true) {
 const file = await open(resolve(path), constants.O_RDONLY | constants.O_NOFOLLOW);
 try {
  const stat = await file.stat();
  if (!stat.isFile()) throw usage('The input must be a regular file.');
  if (stat.size > DEFINITION_BYTES) return decodeDefinitionBytes(new Uint8Array(stat.size));
  const bytes=new Uint8Array(await file.readFile());
  if(allowTypeScript && /\.(?:ts|mts)$/i.test(path)){const {loadTypeScriptDefinitions}=await import('./definitions-typescript.mjs');return loadTypeScriptDefinitions(resolve(path),bytes)}
  return decodeDefinitionBytes(bytes);
 } finally { await file.close(); }
}
async function migrate() {
 const child = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'd1', 'migrations', 'apply', 'uptime-local', '--local', '--persist-to', '.wrangler/state'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
 let errors = ''; child.stderr.on('data', bytes => { errors += bytes; });
 const code = await new Promise(done => child.once('close', done));
 if (code !== 0) throw Error(`Local data migrations failed (exit ${code}).`);
}
async function syntheticGrant() {
 try { const grant = JSON.parse(await readFile(join(root, '.wrangler/state/synthetic-grant.json'), 'utf8')); return Number.isInteger(grant.port) ? { UPTIME_SYNTHETIC_PORT: String(grant.port) } : {}; } catch { return {}; }
}

// Holding local storage does not replace the live identity or second factor.
// The same permission and transaction fence apply to each resumed import step.
const ownerRequest = (env, path, init = {}) => new Request(new URL(path, env.UPTIME_ORIGIN), { ...init, headers: { host:new URL(env.UPTIME_ORIGIN).host, origin: env.UPTIME_ORIGIN, cookie: process.env.UPTIME_ACCESS_COOKIE ?? '', 'content-type': 'application/json', ...init.headers } });
const localAccess=env=>permission(env,ownerRequest(env,'/api/operator/import/local',{method:'POST'}),undefined,{action:'import',workspace:true});
const ownerAuthority = env => async () => accessFence(await localAccess(env));
// History reads the owner's import history with the same local authority.
async function door(env, namespace, step, body) {
 const {session} = await localAccess(env);
 const response = await operatorImport(env, ownerRequest(env, `/api/operator/import/${step}`, { method: 'POST', headers: { 'x-import-source': namespace }, body: JSON.stringify(body) }), session.operator.email, ownerAuthority(env));
 const result = await response.json();
 if (!response.ok) throw Object.assign(Error(`The import door refused ${step}: ${result.error}.`), { exitCode: 1 });
 return result;
}
async function until(env, namespace, step, body) {
 const applying = step === 'apply', done = applying ? ['completed'] : ['undone', 'rolled_back'];
 const working = applying ? ['queued', 'applying'] : ['undoing', 'rolling_back'];
 for (let call = 0; call < 100; call++) {
  const { job } = await door(env, namespace, step, body);
  if (done.includes(job?.state)) return job;
  if (!working.includes(job?.state)) throw Error(`The import stopped (${job?.error ?? job?.state}).`);
 }
 throw Error('The import did not finish. Check batches to continue this review.');
}
async function applyPlan(env, namespace, planId, reviewedFingerprint) {
 try {
  const job = await until(env, namespace, 'apply', { planId, reviewedFingerprint });
  const report = await door(env, namespace, 'reconcile', { planId });
  if (!report.ok) throw Error('The import finished, but the current monitors differ from the review.');
  return job;
 } catch (error) {
  throw Error(`${error.message} Check business:${planId} with node scripts/definitions.mjs batches before retrying.`, { cause: error });
 }
}
async function applyThroughDoor(env, file, source = 'auto', digest) {
 // An import never creates a runner; the local command establishes the first one, as opening the console does.
 await ensureFirstRunner(env);
 // The file uploads as the console's does: recognised, with its request secrets withheld.
 const { source: recognised, text } = recogniseFile(file, source), namespace = recognised === 'uptime.monitors' ? `uptime.monitors:${randomUUID()}` : recognised;
 const bytes = Buffer.from(JSON.stringify(text) + '\n'), hash = value => createHash('sha256').update(value).digest('hex'), totalChunks = Math.ceil(bytes.length / 65536);
 let uploadId;
 for (let index = 0; index < totalChunks; index++) { const chunk = bytes.subarray(index * 65536, (index + 1) * 65536); uploadId = (await door(env, namespace, 'uploads', { ...(uploadId ? { uploadId } : {}), name: 'definitions.ndjson', bundleSha256: hash(bytes), totalBytes: bytes.length, totalChunks, index, chunkSha256: hash(chunk), base64: chunk.toString('base64') })).uploadId; }
 const planned = await door(env, namespace, 'plan', { uploadId }).catch(error => /catchup_required/.test(error.message) ? door(env, namespace, 'plan', { uploadId, catchup: true }) : Promise.reject(error));
 const preview = await doorPlanView(env, planned.planId);
 // A plan that is not applied is cancelled at once, and the door keeps nothing of it.
 const refuse = async message => { if (!preview.applied) await door(env, namespace, 'undo', { planId: planned.planId }); throw Object.assign(Error(message), { exitCode: 1 }); };
 if (preview.kind !== 'definitions') await refuse('A log export is history only; there is nothing to apply.');
 // Apply exactly what was reviewed: the door's plan must read as the preview whose digest was given.
 if (preview.reviewDigest !== digest) await refuse('The installation or the file changed since this preview. Nothing was applied; preview again.');
 if (!preview.counts.create && !preview.counts.change) { if (!preview.applied) await door(env, namespace, 'undo', {planId: planned.planId}); return {unchanged: true, preview}; }
 const job = await applyPlan(env, namespace, planned.planId, planned.fingerprint);
 return { batchId: `business:${planned.planId}`, job, preview };
}

function printPreview(result) {
 if (result.kind === 'history') { console.log(result.note); return; }
 const c = result.counts;
 console.log(`${result.sourceLabel}: ${c.create} create, ${c.unchanged} unchanged, ${c.change} change, ${c.refused} refused, ${c.unsupported} unsupported.`);
 console.log(`Source entries: ${result.outcomes.importable} importable, ${result.outcomes.withDifferences} importable with listed differences, ${result.outcomes.unsupported} unsupported, ${result.outcomes.refused} refused.`);
 for (const e of result.entries) {
  const group = e.target?.group ?? e.group;
  const position = result.source === 'uptime.monitors' ? `Row ${e.index+1}${group ? ' [' + group + ']' : ''}` : e.sourcePosition;
  const location = position ? `${position} · ` : '';
  console.log(`- ${e.action.padEnd(11)} ${location}${e.reason ?? (e.name ? `“${e.name}”` : e.label)}`);
  if (result.source === 'uptime.monitors' && e.target) console.log(`    ${e.target.enabled ? 'Stays enabled' : 'Paused'} · ${e.target.method ?? e.target.type} ${e.target.url ?? ''} · every ${e.target.intervalMs} ms${e.target.timeoutMs ? ' · timeout ' + e.target.timeoutMs + ' ms' : ''}`);
  for (const change of e.changes ?? []) console.log(`    ${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`);
  for (const difference of e.differences) console.log(`    note: ${difference}`);
 }
 console.log(`Plan digest: ${result.reviewDigest}`);
}

// The saved checkpoint counts rows, including refusals and matches. The list
// of writes is independent and is the only set an undo can affect.
export function formatBatch(batch) {
 const { id, state, entries, progress } = batch;
 const fingerprint = batch.businessApproval?.fingerprint ?? batch.digest;
 const status = batch.withdrawn ? 'withdrawn' : batch.restoredAt ? 'from archive' :
  batch.undone || batch.undoneAt ? state === 'rolled_back' ? 'partial apply undone' : 'undone' :
  ['undoing','rolling_back'].includes(state) ? 'undo in progress' : batch.failed || state === 'failed' ? 'apply failed' :
  ['queued','applying'].includes(state) ? 'apply incomplete' : 'applied';
 const lines = [`${id} ${new Date(batch.createdAt).toISOString()} ${batch.source} ${entries.length} entries (${status})`];
 if (fingerprint) lines.push(`  Plan fingerprint: ${fingerprint}`);
 if (batch.failed) lines.push(`  Apply stopped: ${batch.failed}`);
 if (entries.length && (progress || batch.source === 'catalog.edit')) lines.push(`  Currently paused: ${entries.filter(e => e.currentEnabled === false).length} of ${entries.length} saved monitors.`);
 const row = e => `${e.row ? 'Row ' + e.row + ' ' : ''}${e.name ?? e.monitorId}${e.group ? ' [' + e.group + ']' : ''}`;
 if (progress) {
  const { reviewed: c, checkpoint, total, remaining, skipped } = progress;
  lines.push(`  Reviewed: ${c.create} create, ${c.change} change, ${c.unchanged} unchanged, ${c.refused} refused.`);
  const waiting = !batch.failed && ['queued','applying'].includes(state);
  lines.push(`  Processed ${checkpoint}/${total} rows. Saved ${batch.counts.create} creates, ${batch.counts.change} changes. ${remaining.length} ${remaining.length === 1 ? 'write' : 'writes'} ${waiting ? 'pending' : 'not applied'}.`);
  for (const e of [...remaining, ...skipped.filter(e => e.action === 'refused')]) {
   lines.push(`  ${row(e)}: ${e.action}${e.reason ? ' — ' + e.reason : ''}`);
   if (e.proposed) lines.push(`    Reviewed settings: ${JSON.stringify(e.proposed)}`);
  }
  if (progress.canResume && !batch.failed) lines.push(`  Continue: node scripts/definitions.mjs apply --batch ${id} --digest ${fingerprint}`);
  else if (waiting) lines.push('  Cannot continue this review. Check the pending rows before undoing saved work or preparing a new file.');
 }
 if (batch.undone || batch.undoneAt || ['undoing','rolling_back'].includes(state)) {
  const done = entries.filter(e => e.undoOutcome), paused = done.filter(e => e.undoOutcome === 'paused').length, restored = done.filter(e => e.undoOutcome === 'restored').length;
  lines.push(`  Undo: ${paused} paused, ${restored} restored, ${done.length - paused - restored} left alone, ${entries.length - done.length} awaiting undo.`);
 }
 for (const e of entries) {
  const outcome = e.undoOutcome ?? (e.superseded ? 'held by a later import' : e.editedSince ? 'edited since, will be kept' : null);
  if (outcome || progress || batch.source === 'catalog.edit') {
   const revision = e.revision == null ? ' (write revision unavailable)' : ` at revision ${e.revision}`;
   const now = e.currentRevision != null && e.revision !== e.currentRevision ? `, now revision ${e.currentRevision}` : '';
   lines.push(`  ${row(e)}: ${e.action === 'create' ? 'created' : 'changed'}${revision}${now}${e.currentName ? ' as “' + e.currentName + '”' : ''}${outcome ? ' — ' + outcome : ''}`);
   for (const { field, from, to } of e.changes ?? []) lines.push(`    ${field}: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
  }
 }
 return lines.join('\n');
}

export async function run(argv = process.argv.slice(2)) {
 const { command, options } = parse(argv);
 const company=options.source==='pingdom-company';
 if(options.locations&&!company)throw usage('--locations is for a Pingdom company move.');
 if(company&&(!['preview','apply'].includes(command)||process.env.UPTIME_CI_TOKEN))throw usage('Use owner-authorized preview or apply for a Pingdom company move.');
 const moveInput=company?{capture:parseJson(await readInput(options.input,false),'Pingdom capture'),locations:options.locations?parseJson(await readInput(options.locations,false),'locations file'):{},...(options.digest?{digest:options.digest}:{})}:null;
 if (options.origin) {
  const text=options.input===undefined||company?null:await readInput(options.input);
  if(command.startsWith('history-')||text!==null&&isHistoryFile(text,options.source,options['source-monitor'])){const result=await remoteHistoryCommand(command,options,text);if(options.json)console.log(JSON.stringify(result));else printHistory(result);return 0;}
  const result = await remoteDefinitions(command, options, text, moveInput);
  if (options.json) console.log(JSON.stringify(result)); else if (company) console.log(JSON.stringify(result)); else if (command === 'preview' || command === 'validate' || command === 'test') printPreview(result); else console.log(result.unchanged ? 'The reviewed definitions are unchanged.' : 'Definitions command completed.');
  return ['validate','test'].includes(command) && result.kind === 'definitions' && (result.counts.refused || result.counts.unsupported) ? 1 : 0;
 }
 if(process.env.UPTIME_CI_TOKEN)throw usage('CI credentials require --origin and an explicit --environment.');
 if (command === 'import-playwright') { console.log(JSON.stringify(await importPlaywright(options))); return 0; }
 await lstat(join(root, 'data/local-secrets.json')).catch(() => { throw usage('Run rer setup --owner-email EMAIL --non-interactive first.'); });
 const text = options.input === undefined || company ? null : await readInput(options.input);
 if (command === 'export') await lstat(resolve(options.output)).then(() => { throw usage('Export writes a new file; choose a path that does not exist.'); }, error => { if (error.code !== 'ENOENT') throw error; });
 const operation = await localOperation(root, process.env.RER_LOCAL_OPERATION);
 let worker;
 try {
  if (['apply', 'undo','history-remove','history-cutover'].includes(command)) await migrate();
  const settings = await readLocalSettings();
  worker = await startLocalWorker({ bindings: { ...settings, ...await syntheticGrant() }, assets: false });
  const localEnv = { ...settings, UPTIME_LOCAL_REVIEW:'true', ...await syntheticGrant(), DB: await worker.getD1Database('DB') };
  const access=command==='export'?await permission(localEnv,ownerRequest(localEnv,'/api/definitions/export'),undefined,{action:'export',workspace:true}):await localAccess(localEnv);
  const env={...localEnv,DB:authorizedDatabase(localEnv,access)};
  const actor={kind:'operator',ref:access.session.operator.id};
  if(company){console.log(JSON.stringify(await pingdomMove(env,moveInput,actor,command==='apply')));return 0;}
  if(command.startsWith('history-')||text!==null&&isHistoryFile(text,options.source,options['source-monitor'])){const result=await localHistoryCommand(env,command,options,text);if(options.json)console.log(JSON.stringify(result));else printHistory(result);return 0;}
  if (command === 'validate' || command === 'preview' || command === 'test') {
   const result = await previewDefinitions(env, text, options.source);
   if(command==='test')result.test={kind:'schema-and-plan-validation',runtimeProbesExecuted:false};
   if (options.json) console.log(JSON.stringify(result)); else printPreview(result);
   return ['validate','test'].includes(command) && result.kind === 'definitions' && (result.counts.refused || result.counts.unsupported) ? 1 : 0;
  }
  if (command === 'apply' && !options.batch) {
   const result = await applyThroughDoor(env, text, options.source, options.digest);
   if (options.json) console.log(JSON.stringify(result)); else console.log(result.unchanged ? 'The reviewed definitions are unchanged.' : `Applied batch ${result.batchId}: ${result.preview.counts.create} created (paused), ${result.preview.counts.change} changed. Undo with: node scripts/definitions.mjs undo --batch ${result.batchId}`);
   return 0;
  }
  if (command === 'export') {
   await auditAccess(localEnv,access);
   const definitions = await exportDefinitions(env), contents = JSON.stringify(definitions, null, 2) + '\n';
   const temporary = resolve(options.output) + '.partial', file = await privateFile(temporary, false);
   try { await file.writeFile(contents); await file.sync(); } finally { await file.close(); }
   await promote(temporary, resolve(options.output));
   const count = definitions.monitors.length, paused = definitions.monitors.filter(m => m.enabled === false).length;
   const split = count > DEFINITION_MONITORS || Buffer.byteLength(contents) > DEFINITION_BYTES;
   if (!options.json) {
    console.log(`Wrote ${options.output}. ${paused} of ${count} paused.`);
    if (split) console.log('Split this inventory into files of at most 500 monitors and 2 MiB each before previewing.');
   } else console.log(JSON.stringify({ output: options.output, count, paused, split }));
   return 0;
  }
  if (command === 'batches') { const result = await importHistory(env, await ownerAuthority(env)()); console.log(options.json ? JSON.stringify(result) : result.map(formatBatch).join('\n') || 'No batches.'); return 0; }
  if (options.batch.startsWith('business:')) {
   const planId = options.batch.slice('business:'.length), batch = (await importHistory(env, await ownerAuthority(env)())).find(b => b.id === options.batch);
   if (!batch) throw usage('No such batch.');
   if (command === 'apply') {
    if (!batch.progress?.canResume || batch.failed || batch.undone || batch.restoredAt || batch.withdrawn) throw usage('This batch cannot continue. Check batches for the saved rows and any decisions still needed.');
    if (options.digest !== batch.businessApproval.fingerprint) throw usage('The fingerprint does not match this saved review. Nothing more was applied.');
    const job = await applyPlan(env, batch.namespace, planId, options.digest);
    if (options.json) console.log(JSON.stringify({ batchId: options.batch, job })); else console.log(`Finished reviewed batch ${options.batch}.`);
    return 0;
   }
   if (batch.entries.some(e => e.superseded)) throw usage('A later import changed a monitor in this batch. Review the newer batch before undoing this one.');
   const job = await until(env, batch.namespace, 'undo', { planId });
   if (options.json) console.log(JSON.stringify({ batchId: options.batch, job })); else console.log(`Undid batch ${options.batch}. Check batches for monitors left alone.`);
   return 0;
  }
  const result = await undoBatch(env, options.batch, actor);
  if (options.json) console.log(JSON.stringify(result)); else for (const o of result.outcomes) console.log(`- ${o.outcome.padEnd(13)} ${o.name ? `“${o.name}”` : o.monitorId}: ${o.reason}`);
  return 0;
 } finally { await worker?.dispose(); await operation.release(); }
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
 try { process.exitCode = await run(); }
 catch (error) { console.error(/NOT NULL constraint failed: uptime_audit\.id/.test(error.message) ? 'The installation changed during this command. Nothing was saved; try again.' : error.message); process.exitCode = error.exitCode ?? 1; }
}
