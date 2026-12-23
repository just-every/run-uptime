import { readRawSource } from './raw.ts';
import { randomUUID } from 'node:crypto';
import { canonicalJson } from '../provenance/identity.ts';
import { readFileSource } from '../readers/file.ts';
import { planD1Import } from '../d1/jobs.ts';
import { jsonChunks } from '../d1/sets.ts';
import type { ImportPlan, MappingResult, SourceBundle } from '../types.ts';
import type { DoorPlanRow, DoorRecord, DoorRequest, DoorSnapshot } from './types.ts';
import { kitContext } from './authority.ts';
import { importedTargets, withdrawn, withdrawnPlans } from './inventory.ts';
import { recordKey } from './record-writes.ts';
import { gonePage, previousRecords } from './record-reads.ts';
import { absentRecord, plannedRecord, retainedRecords, UNCHANGED } from './retained-records.ts';
import { kitNamespace as kitNamespaceOf, leaveOutErased, leftOutReason, withLeftOut } from './erased.ts';
import { DoorError } from './protocol.ts';
import { assertion, lineage, loadSnapshot, planRow, releaseWithdrawn, saveSnapshot, snapshotHeld, snapshotWithdrawn, sql, statement, transact } from './store.ts';
import { bundleBytes, text, uploadRow, type UploadRow } from './uploads.ts';
import { sourceRefusal } from './refusals.ts';
import { intakeState } from './intake-policy.ts';

export function preview(snapshot: DoorSnapshot, created: boolean) {
  const {plan,differences} = snapshot;
  return {planId:snapshot.id,fingerprint:plan.fingerprint,bundleSha256:snapshot.bundleSha256,created,
    summary:{sourceRecords:snapshot.sourceCount,created:differences.additions.length,updated:differences.replacements.length,unchanged:differences.unchanged.length,gone:snapshot.indexed?.gone ?? differences.gone.length,...snapshot.leftOut?{leftOut:snapshot.leftOut}:{}},
    counts:plan.counts,rejected:plan.entries.filter(e=>e.rejection).map(e=>({kind:e.source.kind,sourceId:e.source.sourceId,reason:e.rejection})),
    diagnostics:plan.diagnostics,differences,...snapshot.leftOut?{leftOut:{records:snapshot.leftOut,reason:leftOutReason(snapshot.leftOut)}}:{}};
}
export async function plan(request: DoorRequest, input: Record<string, unknown>) {
  if (request.options.indexedLineage && input.goneCursor !== undefined) {
    if (Object.keys(input).some(key=>key!=='planId'&&key!=='goneCursor')) throw new DoorError('invalid_plan_input',400);
    const row=await planRow(request,text(input.planId,'plan_id'));
    if (row.record_delta!==1) throw new DoorError('invalid_plan_input',400);
    const held=snapshotHeld(row.id);
    if (!(await statement(request.options.database,sql(`SELECT 1 WHERE ${held.sql}`,...held.params!)).first())) {
      throw snapshotWithdrawn(row.id);
    }
    const {gone,next}=await gonePage(request,row,input.goneCursor);
    return {planId:row.id,gone,...next?{goneCursor:next}:{}};
  }
  if (Object.keys(input).some(k=>!['uploadId','catchup'].includes(k)) || (input.catchup !== undefined && typeof input.catchup !== 'boolean')) throw new DoorError('invalid_plan_input',400);
  const upload = await uploadRow(request,text(input.uploadId,'upload_id'));
  try { return await planUpload(request,input,upload); }
  catch (error) {
    // A reader or bundle-check refusal answers a named 4xx, never a bare conflict.
    const refused = error instanceof DoorError ? error : sourceRefusal(error);
    // An upload holding a credential the reader cannot remove, or a value it
    // cannot inspect for one, never plans, so it is not kept.
    const unreadable = refused?.code === 'source_credential' || refused?.code === 'source_invalid_or_credential_source_data';
    if (unreadable) await forget(request,upload);
    if (unreadable || erasedRefusal(refused)) throw refused;
    // Whatever refuses this plan first (a pending import, interrupted staging,
    // the catch-up shape, a bound or the source itself), an upload that can never
    // be planned for its erased records is refused for that instead, and goes. A
    // failing screen leaves the original refusal standing. No refused plan keeps
    // credential values the reader removes, or erased records: their bytes go.
    const withheld = await screen(request,upload).catch(screened => { if (refused && erasedRefusal(screened)) throw screened; return null; });
    if (withheld?.leftOut) await dropErasedBytes(request,upload);
    else if (withheld?.credentials) await dropChunks(request,upload);
    throw refused ?? error;
  }
}
const erasedRefusal = (error: unknown): boolean => error instanceof DoorError && ['source_erased','erased_links_unknown'].includes(error.code);
async function planUpload(request: DoorRequest, input: Record<string, unknown>, upload: UploadRow) {
  const current = await releaseWithdrawn(request,await lineage(request));
  // A plan whose apply failed, or whose import was undone or rolled back, has
  // left the lineage: the same bundle plans afresh instead of reusing it. A
  // catch-up compares the bundle with the applied head, so it never reuses an
  // applied plan (the head or one before it): an unchanged source plans a
  // zero-change catch-up against the head, while an unapplied catch-up plan of
  // the same bundle is still reused. One whose snapshot an erasure withdrew has
  // nothing left to reuse.
  const catchup = input.catchup === true;
  const existing = await request.options.database.prepare(`WITH RECURSIVE applied(id) AS (
      SELECT head_id FROM ik_door_namespaces WHERE ? AND installation_id=? AND namespace=? AND head_id IS NOT NULL
      UNION SELECT p.previous_id FROM ik_door_plans p JOIN applied a ON p.id=a.id WHERE p.previous_id IS NOT NULL)
    SELECT p.* FROM ik_door_plans p WHERE installation_id=? AND namespace=? AND bundle_sha256=?
    AND NOT EXISTS(SELECT 1 FROM ik_door_apply_failures f WHERE f.plan_id=p.id)
    AND NOT EXISTS(SELECT 1 FROM ik_jobs j WHERE j.operation_key='door:'||p.id AND j.state IN ('undone','rolled_back'))
    AND p.id NOT IN (SELECT id FROM applied) AND (p.complete=0 OR EXISTS(SELECT 1 FROM ik_door_plan_chunks c WHERE c.plan_id=p.id))`)
    .bind(catchup?1:0,request.access.installationId,request.access.namespace,request.access.installationId,request.access.namespace,upload.bundle_sha256).first<DoorPlanRow>();
  if (existing) {
    if (!existing.complete) throw new DoorError('plan_staging_interrupted_cancel_and_replan',409,{planId:existing.id});
    const snapshot = await loadSnapshot(request,existing);
    if (canonicalJson(snapshot.plan.source.intake ?? null) !== canonicalJson(intakeState(upload.intake_json)?.custody ?? null)) throw new DoorError('plan_intake_changed_use_new_namespace',409);
    if (snapshot.sourceCount > request.access.maxRecords) throw new DoorError('plan_exceeds_grant_quota');
    if (snapshot.plan.mappingVersion !== request.options.mapping.version) throw new DoorError('snapshot_mapping_changed_use_new_namespace',409);
    if (request.access.catchup === 'bounded' && (!snapshot.standingApproval || snapshot.standingApproval.id !== request.access.approvalRecordId || snapshot.standingApproval.at !== request.access.approvedAt)) throw new DoorError('standing_approval_mismatch');
    await dropCredentialBytes(request,snapshot,upload);
    return planPreview(request,existing,snapshot,false);
  }
  if (current.pending_id) throw new DoorError('namespace_has_pending_import',409);
  // An erasure withdrew the live import's snapshot. A catch-up reads its records
  // back from the kit's jobs, which keep everybody else's. An owner-session plan
  // that is not a catch-up retires it as the baseline and plans a new one, once
  // no earlier import of this source still holds a record the new one writes.
  let head = current.head_id ? await planRow(request,current.head_id) : null, retired: DoorPlanRow | null = null;
  const withdrawnHead = !!head && (await request.options.database.prepare('SELECT 1 FROM ik_door_plan_chunks WHERE plan_id=?').bind(head.id).first()) === null;
  if (withdrawnHead && request.via === 'operator' && input.catchup !== true) {
    retired = head;
    head = null;
  }
  if (head && input.catchup !== true) throw new DoorError('catchup_required',409);
  if (!head && (input.catchup === true || request.access.catchup === 'bounded')) throw new DoorError('catchup_requires_baseline',409);
  const planId = randomUUID(), options = request.options;
  const {kitNamespace,source,retainedFrom,leftOut,leftOutKeys} = await readUpload(request,upload,planId);
  const previous = head && !withdrawnHead && !options.indexedLineage ? await loadSnapshot(request,head) : null;
  let index = head && !withdrawnHead && options.indexedLineage ? await previousRecords(request,head,[...source.records.map(recordKey),...leftOutKeys]) : null;
  // The index cannot drop a record it still lists, so a file that left one out
  // carries its own whole list, as the first file after an erasure does.
  const rebuilt = head && (withdrawnHead || index && [...leftOutKeys].some(key=>index!.records.has(key))) ? await retainedRecords(request,head) : null;
  if (rebuilt) index = null;
  const earlier = new Map(rebuilt?.records ?? index?.records ?? (previous?.records ?? []).map(r=>[recordKey(r),r] as const));
  // What this file leaves out is neither carried on nor reported as gone.
  for (const key of leftOutKeys) earlier.delete(key);
  // What an undone earlier file brought in left the seed with it: the same
  // record in this file is an addition, and one it leaves out is not carried on.
  const undone = await withdrawnPlans(request,earlier.values());
  const prior = new Map([...earlier].filter(([,record])=>!withdrawn(record,undone)));
  const previousMapping = rebuilt?.mappingVersion ?? index?.mappingVersion ?? previous?.plan.mappingVersion;
  const sameSource = (old: DoorRecord, record: {payloadHash:string}): boolean =>
    (old.targets.length>0 || !!old.explanation) && old.sourceHash === record.payloadHash && previousMapping === options.mapping.version;
  // Only the earlier records this file changes are read back and compared.
  const revisions = new Map<string,{revision:string;matches:boolean}>();
  const priorTargets = source.records.flatMap(record=>{ const old=prior.get(recordKey(record)); return !old || sameSource(old,record) ? [] : old.targets; });
  const found = await importedTargets(request,priorTargets);
  priorTargets.forEach((target,i)=>revisions.set(canonicalJson([target.kind,target.id]),{revision:found[i].provenance.appliedRevision,matches:found[i].matches}));
  const snapshot: DoorSnapshot = {id:planId,namespace:request.access.namespace,bundleSha256:upload.bundle_sha256,kitNamespace,
    previous:head?.id ?? null,records:[],sourceCount:0,plan:{} as ImportPlan,
    differences:{additions:[],replacements:[],unchanged:[],gone:[],conflicts:[]},
    standingApproval:request.access.catchup==='bounded'?{id:request.access.approvalRecordId!,at:request.access.approvedAt!}:null,...leftOut?{leftOut}:{}};
  const mapping = {version:options.mapping.version,map(record:typeof source.records[number]):MappingResult {
    const key = recordKey(record), old = prior.get(key);
    let result: MappingResult;
    if (old && sameSource(old,record)) {
      result = {effects:[],unmapped:[{reason:UNCHANGED}]};
      snapshot.differences.unchanged.push(key);
    } else {
      result = options.mapping.map(record);
      if (old?.targets.length && !result.rejection) {
        const keys = result.effects.map(e=>canonicalJson([e.targetKind,e.targetId])).sort();
        const oldKeys = old.targets.map(t=>canonicalJson([t.kind,t.id])).sort();
        if (canonicalJson(keys)!==canonicalJson(oldKeys)) result = {effects:[],rejection:'Changed target set requires a separate owner proposal; previous targets retained.'};
        else if (keys.some(k=>!revisions.get(k)?.matches)) result = {effects:[],rejection:'Native edit conflict; previous imported targets preserved.'};
        else result = {...result,effects:result.effects.map(e=>({...e,expectedRevision:revisions.get(canonicalJson([e.targetKind,e.targetId]))!.revision}))};
      } else if (head && result.effects.some(e=>e.expectedRevision!==undefined)) {
        result = {effects:[],rejection:'Catch-up additions cannot replace records outside this import.'};
      }
      if (result.rejection) snapshot.differences.conflicts.push(key);
      else if (result.effects.length) (old?.targets.length?snapshot.differences.replacements:snapshot.differences.additions).push(key);
    }
    return result;
  }};
  snapshot.plan = await planD1Import(source,mapping,kitContext(request,{...snapshot,plan:{mappingVersion:options.mapping.version} as ImportPlan}));
  const seen = new Set<string>();
  for (const entry of snapshot.plan.entries) {
    const key = recordKey(entry.source); seen.add(key);
    snapshot.records.push(plannedRecord(entry,prior.get(key),snapshot.id));
  }
  snapshot.sourceCount = seen.size;
  if (options.indexedLineage && !rebuilt) snapshot.indexed={records:seen.size+(index?.gone??0),gone:index?.gone??0};
  else for (const [key,old] of prior) if (!seen.has(key)) {
    snapshot.differences.gone.push(key);
    snapshot.records.push(absentRecord(old));
  }
  if (request.access.catchup === 'bounded') {
    assertBounded(snapshot, rebuilt ?? index ?? previous!, options.fullSizeCatchupNamespaces?.includes(request.access.namespace));
  }
  if (retired) await retire(request,retired,snapshot.plan);
  await saveSnapshot(request,snapshot,upload,{retainedFrom,rebuilt:!!rebuilt});
  await dropCredentialBytes(request,snapshot,upload);
  return planPreview(request,snapshot.indexed ? await planRow(request,snapshot.id) : undefined,snapshot,true);
}
async function planPreview(request: DoorRequest, row: DoorPlanRow | undefined, snapshot: DoorSnapshot, created: boolean) {
  const base=preview(snapshot,created);
  if (!row || !snapshot.indexed?.gone) return base;
  const {gone,next}=await gonePage(request,row);
  return {...base,differences:{...base.differences,gone},...next?{goneCursor:next}:{}};
}

/** Retire an erasure-withdrawn live import as the namespace's baseline. The kit
 * never lets a new import write a record another live import holds, so while an
 * earlier import of this source still holds one the new plan writes, the plan is
 * refused now, by name, rather than its apply failing later; nothing is retired. */
async function retire(request: DoorRequest, head: DoorPlanRow, plan: ImportPlan): Promise<void> {
  const db=request.options.database, holders=new Set<string>();
  const writes=plan.entries.flatMap(entry=>entry.effects.map(e=>[e.targetKind,e.targetId]));
  for (const chunk of jsonChunks(writes)) {
    const {results}=await db.prepare(`SELECT d.id AS plan_id FROM json_each(?) k CROSS JOIN ik_provenance p
      JOIN ik_jobs j ON j.id=p.job_id JOIN ik_door_plans d ON d.id=substr(j.operation_key,6) AND d.job_id=j.id
      WHERE p.reversed=0 AND p.destination=? AND p.target_kind=json_extract(k.value,'$[0]') AND p.target_id=json_extract(k.value,'$[1]')
      AND d.installation_id=? AND d.namespace=?`).bind(chunk,request.options.destination,request.access.installationId,request.access.namespace).all<{plan_id:string}>();
    for (const row of results) holders.add(row.plan_id);
  }
  if (holders.size) throw new DoorError('earlier_import_holds_records',409,{planIds:[...holders],
    reason:'An earlier import of this source, whose snapshot an erasure withdrew, still holds records this plan would write. Plan the file as an update of that import (catchup), or undo the earlier import first, then plan again.'});
  await transact(db,request.authority,[
    assertion(sql('NOT EXISTS(SELECT 1 FROM ik_door_plan_chunks WHERE plan_id=?)',head.id)),
    ...request.options.indexedLineage ? [sql(`DELETE FROM ik_door_live_records WHERE installation_id=? AND namespace=?
      AND EXISTS(SELECT 1 FROM ik_door_namespaces WHERE installation_id=? AND namespace=? AND head_id=? AND pending_id IS NULL)`,
      request.access.installationId,request.access.namespace,request.access.installationId,request.access.namespace,head.id)] : [],
    sql(`UPDATE ik_door_namespaces SET head_id=NULL${request.options.indexedLineage?',record_head=NULL':''} WHERE installation_id=? AND namespace=? AND head_id=? AND pending_id IS NULL`,request.access.installationId,request.access.namespace,head.id),
  ]);
}
/** The reader removed credential values: the saved plan holds none and withholds
 * the original, so the uploaded bytes that still hold them go once it is saved.
 * The upload's header stays, so repeating this plan finds the saved one. */
async function dropCredentialBytes(request: DoorRequest, snapshot: DoorSnapshot, upload: UploadRow): Promise<void> {
  if (snapshot.leftOut) await dropErasedBytes(request,upload);
  else if (withheldCredentials(snapshot.plan.source)) await dropChunks(request,upload);
}
/** The same for a file whose erased records were left out, in each upload of it.
 * Its name goes too: it can name a person. */
const dropErasedBytes = (request: DoorRequest, upload: UploadRow) => transact(request.options.database,request.authority,[
  sql(`DELETE FROM ik_door_chunks WHERE upload_id IN (SELECT id FROM ik_door_uploads WHERE ${SAME_FILE})`,...sameFile(request,upload)),
  sql(`UPDATE ik_door_uploads SET name='file-not-kept' WHERE ${SAME_FILE}`,...sameFile(request,upload))]);
const SAME_FILE = 'installation_id=? AND namespace=? AND bundle_sha256=?';
const sameFile = (request: DoorRequest, upload: UploadRow) => [request.access.installationId,request.access.namespace,upload.bundle_sha256];
const withheldCredentials = (source: SourceBundle) => source.artifacts.some(a=>a.original?.status==='unavailable' && a.original.reason==='credentials-removed');
const dropChunks = (request: DoorRequest, upload: UploadRow) => transact(request.options.database,request.authority,[sql('DELETE FROM ik_door_chunks WHERE upload_id=?',upload.id)]);
/** The upload's records without anything of somebody erased here, and how many
 * that left out. A file with nothing else in it is refused and goes. */
async function readUpload(request: DoorRequest, upload: UploadRow, planId: string) {
  const read = await decodeUpload(request,upload,kitNamespaceOf(request.access.namespace,upload.bundle_sha256,planId));
  const {source,leftOut:found,keys} = await leaveOutErased(request,read.source).catch(async error => { if (erasedRefusal(error)) await forget(request,upload); throw error; });
  const leftOut = read.leftOut + found;
  if (leftOut && !source.records.length) {
    await forget(request,upload);
    throw new DoorError('source_erased',409,{leftOut,reason:'Every record in this file belongs to somebody whose data was erased here, so there is nothing to import. Nothing was changed, and the file was not kept.'});
  }
  return {...read,source:withLeftOut(source,leftOut),leftOut,leftOutKeys:keys};
}
async function decodeUpload(request: DoorRequest, upload: UploadRow, kitNamespace: string): Promise<{kitNamespace: string; source: SourceBundle; retainedFrom?: string; leftOut: number}> {
  const options = request.options;
  const intake = intakeState(upload.intake_json)?.custody;
  const retained = await retainedSource(request,upload);
  if (retained) return {kitNamespace,retainedFrom:retained.planId,leftOut:retained.leftOut,source:{...retained.source,records:retained.source.records.map(record=>({...record,namespace:kitNamespace}))}};
  // Credential values are removed per record, never imported, and never refuse a record.
  const bytes = await bundleBytes(request,upload);
  const limits = {...options.limits,maxBytes:Math.min(options.limits?.maxBytes ?? request.access.maxBytes,request.access.maxBytes),maxRecords:Math.min(options.limits?.maxRecords ?? request.access.maxRecords,request.access.maxRecords)};
  const source = options.format === 'raw'
    ? await readRawSource(options,upload,bytes,kitNamespace,limits)
    : await readFileSource({namespace:kitNamespace,name:upload.name,bytes,format:intake ? 'ndjson' : options.format,parse:options.parse,credentials:'remove'},limits);
  if (intake) source.intake = intake;
  return {kitNamespace,source,leftOut:0};
}
/** An upload whose bytes went because the reader removed credential values
 * from them, or they held erased records: chunks arrive with their upload
 * header, so a header holding none lost them. Its records come from a plan of
 * the same bytes the namespace still holds under the current mapping version
 * (one whose apply failed, or that was undone), which read them without those.
 * With none left, Business uploads the bundle again. */
async function retainedSource(request: DoorRequest, upload: UploadRow): Promise<{planId: string; source: SourceBundle; leftOut: number} | null> {
  const db = request.options.database;
  if (upload.total_bytes === 0 && intakeState(upload.intake_json)) return null;
  if ((await db.prepare('SELECT 1 FROM ik_door_chunks WHERE upload_id=? LIMIT 1').bind(upload.id).first()) !== null) return null;
  const {results} = await db.prepare('SELECT * FROM ik_door_plans WHERE installation_id=? AND namespace=? AND bundle_sha256=? AND complete=1 ORDER BY rowid DESC')
    .bind(request.access.installationId,request.access.namespace,upload.bundle_sha256).all<DoorPlanRow>();
  for (const row of results) {
    const snapshot = await loadSnapshot(request,row).catch(error => { if (error instanceof DoorError && error.code === 'snapshot_withdrawn') return null; throw error; });
    // Records parsed under another mapping version are not reused.
    if (!snapshot || !withheldCredentials(snapshot.plan.source) && !snapshot.leftOut || snapshot.plan.mappingVersion !== request.options.mapping.version
      || canonicalJson(snapshot.plan.source.intake ?? null) !== canonicalJson(intakeState(upload.intake_json)?.custody ?? null)) continue;
    if (snapshot.plan.source.records.length > request.access.maxRecords) throw new DoorError('plan_exceeds_grant_quota');
    return {planId:row.id,source:snapshot.plan.source,leftOut:snapshot.leftOut ?? 0};
  }
  throw new DoorError('upload_credentials_withheld',410,{reason:'The upload held credential values or erased records, so its bytes were not kept after its plan was refused or withdrawn. Upload the bundle again.'});
}
/** A file that can never be planned or archived goes whole, in each upload of it. */
export const forget = (request: DoorRequest, upload: UploadRow) => transact(request.options.database, request.authority,
  [sql(`DELETE FROM ik_door_chunks WHERE upload_id IN (SELECT id FROM ik_door_uploads WHERE ${SAME_FILE})`, ...sameFile(request, upload)),
    sql(`DELETE FROM ik_door_uploads WHERE ${SAME_FILE}`, ...sameFile(request, upload))]);
/** What a refused plan's upload holds that must not stay: credential values the
 * reader removed, or erased records. One with nothing else in it is refused. */
async function screen(request: DoorRequest, upload: UploadRow): Promise<{credentials: boolean; leftOut: number}> {
  const {source,leftOut} = await readUpload(request,upload,randomUUID());
  return {credentials:withheldCredentials(source),leftOut};
}
export function assertBounded(snapshot: DoorSnapshot, previous: Pick<DoorSnapshot,'sourceCount'>, fullSizeCatchup = false): void {
  const d = snapshot.differences, changed = d.additions.length + d.replacements.length;
  const refused = !previous.sourceCount ? 'empty_baseline' : (snapshot.indexed?.gone ?? d.gone.length) ? 'source_records_gone' : d.conflicts.length ? 'native_or_mapping_conflict'
    : snapshot.plan.counts.rejected || snapshot.records.some(r=>!r.targets.length && !d.unchanged.includes(recordKey(r))) ? 'rejected_or_unmapped_records'
    : !fullSizeCatchup && changed * 100 >= previous.sourceCount * 5 ? 'change_must_be_under_five_percent' : null;
  if (refused) throw new DoorError('catchup_requires_proposal:' + refused,409);
}
