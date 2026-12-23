import { canonicalJson, sha256, sourceIdentity } from '../provenance/identity.ts';
import { cloneJson } from '../provenance/canonical-stream.ts';
import { targetIdentity } from '../d1/erasure-index.ts';
import { jsonChunks } from '../d1/sets.ts';
import type { Json, SourceBundle, SourceRecord } from '../types.ts';
import type { DoorRequest } from './types.ts';
import { DoorError } from './protocol.ts';
import { recordKey } from './record-writes.ts';
import { sql, statement } from './store.ts';

const CODE = 'ERASED_RECORDS_LEFT_OUT';
/** What a person and an agent are told: a number, never who or which. */
export const leftOutReason = (records: number): string => records === 1
  ? '1 record in this file belongs to somebody whose data was erased here. It was left out, and the uploaded file was not kept.'
  : `${records} records in this file belong to somebody whose data was erased here. They were left out, and the uploaded file was not kept.`;

/** Each plan has its own kit namespace, so a replan after a failed apply never
 * meets the failed job's kit namespace. */
export const kitNamespace = (namespace: string, bundleSha256: string, planId: string): string => 'door:' + sha256(canonicalJson([namespace,bundleSha256,planId]));

/** The identities an erasure recorded. Asked together with the request's current
 * authority, so a caller who lost it learns nothing. */
async function tombstones(request: DoorRequest, table: 'ik_d1_erased_sources' | 'ik_d1_erased_targets', identities: Iterable<string>): Promise<Set<string>> {
  const {database,destination} = request.options, found = new Set<string>();
  for (const chunk of jsonChunks([...new Set(identities)],1_500_000)) {
    const {results} = await database.prepare(`SELECT e.value AS identity FROM json_each(?) e WHERE (${request.authority.sql})
      AND EXISTS(SELECT 1 FROM ${table} t WHERE t.destination=? AND t.identity=e.value)`).bind(chunk,...request.authority.params ?? [],destination).all<{identity:string}>();
    for (const row of results) found.add(row.identity);
  }
  return found;
}
/** The kit namespaces of this source's earlier files that hold an erased record.
 * An erasure tombstones a record under the namespace of every file that brought
 * it in, which is how a record of theirs with no target of its own is known. */
async function erasedNamespaces(request: DoorRequest): Promise<string[]> {
  const {results} = await request.options.database.prepare(`SELECT p.id,p.bundle_sha256,j.namespace AS kit FROM ik_door_plans p LEFT JOIN ik_jobs j ON j.id=p.job_id
    WHERE p.installation_id=? AND p.namespace=? AND (j.id IS NULL OR EXISTS(SELECT 1 FROM ik_d1_plan_index i
      JOIN ik_d1_erased_sources s ON s.destination=j.destination AND s.identity=i.source_identity WHERE i.job_id=j.id))`)
    .bind(request.access.installationId,request.access.namespace).all<{id:string;bundle_sha256:string;kit:string|null}>();
  return results.map(row => row.kit ?? kitNamespace(request.access.namespace,row.bundle_sha256,row.id));
}
/** The records of this file an erasure covers: those that would write an erased
 * native record, and those this source brought in before and an erasure took out. */
export async function erasedRecords(request: DoorRequest, source: SourceBundle): Promise<SourceRecord[]> {
  const {database,destination,mapping} = request.options;
  const any = await statement(database,sql(`SELECT EXISTS(SELECT 1 FROM ik_d1_erased_sources WHERE destination=?)
    OR EXISTS(SELECT 1 FROM ik_d1_erased_targets WHERE destination=?) AS found`,destination,destination)).first<{found:number}>();
  if (!any?.found) return [];
  const targets = source.records.map(record => {
    // A record the mapping refuses is refused by the plan itself, by name.
    try { return mapping.map(cloneJson(record)).effects.map(e => targetIdentity(destination,e.targetKind,e.targetId)); } catch { return []; }
  });
  const namespaces = await erasedNamespaces(request);
  const sources = source.records.map(record => namespaces.map(namespace => sourceIdentity(destination,namespace,record.kind,record.sourceId)));
  const gone = new Set([...await tombstones(request,'ik_d1_erased_targets',targets.flat()),...await tombstones(request,'ik_d1_erased_sources',sources.flat())]);
  return source.records.filter((_,i) => targets[i].some(id => gone.has(id)) || sources[i].some(id => gone.has(id)));
}

const names = (value: Json, ids: Set<string>): boolean => typeof value === 'string' || typeof value === 'number' ? ids.has(String(value))
  : value !== null && typeof value === 'object' && Object.values(value).some(item => names(item,ids));
/** Without the tool's rule the door cannot tell a record that belongs to an
 * erased one from somebody else's that only names it, so it guesses neither way. */
function refuseUnknownLinks(kept: SourceRecord[], erased: SourceRecord[]): void {
  const ids = new Map<string,Set<string>>();
  for (const {kind,sourceId} of erased) ids.set(kind,(ids.get(kind) ?? new Set()).add(sourceId));
  for (const [kind,named] of ids) if (kept.some(record => record.kind !== kind && names(record.payload,named))) throw new DoorError('erased_links_unknown',409,
    {reason:"This file holds records of somebody whose data was erased here, and other records that point at them. This app does not say yet which of those belong to that person, so nothing was imported and the file was not kept. The app's import source needs a withoutErased rule."});
}
export interface WithoutErased { source: SourceBundle; leftOut: number; keys: Set<string> }
/** The file without its erased records, and without what hangs on them by the
 * tool's `withoutErased` rule. What remains names neither them nor the file. */
export async function leaveOutErased(request: DoorRequest, source: SourceBundle): Promise<WithoutErased> {
  const rule = request.options.withoutErased, keys = new Set<string>();
  let kept = source.records, found = await erasedRecords(request,source);
  if (!found.length) return {source,leftOut:0,keys};
  // A record that hangs on one just left out can have records of its own.
  while (found.length) {
    const erased = found, out = new Set(erased.map(recordKey));
    for (const key of out) keys.add(key);
    kept = kept.filter(record => !out.has(recordKey(record)));
    found = [];
    if (!rule) refuseUnknownLinks(kept,erased);
    else kept = kept.map(record => {
      const payload = rule(cloneJson(record),erased);
      if (payload === null) { found.push(record); return record; }
      const payloadHash = sha256(canonicalJson(payload));
      return payloadHash === record.payloadHash ? record : {...record,payload,payloadHash};
    });
  }
  // The file's own name can name a person. Its hash stays, as in an erased job.
  const renamed = new Map(source.artifacts.map(a => [a.name,`file-not-kept:${a.sha256}`]));
  const place = <T extends {location?: SourceRecord['location']}>(item: T): T => item.location ? {...item,location:{...item.location,artifact:renamed.get(item.location.artifact)!}} : item;
  const remaining = new Set(kept.map(recordKey));
  return {leftOut:keys.size,keys,source:{...source,records:kept.map(place),
    artifacts:source.artifacts.map(a => ({name:renamed.get(a.name)!,sha256:a.sha256,size:a.size,
      original:a.original?.status === 'unavailable' ? a.original : {status:'unavailable' as const,reason:'not-supplied' as const}})),
    diagnostics:source.diagnostics.filter(d => d.kind !== undefined && d.sourceId !== undefined && remaining.has(recordKey({kind:d.kind,sourceId:d.sourceId}))).map(place)}};
}
/** The count is part of the reviewed plan. */
export const withLeftOut = (source: SourceBundle, records: number): SourceBundle => !records ? source
  : {...source,diagnostics:[...source.diagnostics.filter(d => d.code !== CODE),{severity:'warning',code:CODE,message:leftOutReason(records)}]};
