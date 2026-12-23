import type { PersistedImport } from '../types.ts';
import type { D1ImportContext, D1ProvenanceRow, D1Sql } from './types.ts';
import { authorize, guard, readAtomic, sql } from './database.ts';
import { requestContext } from './budget.ts';
import { captureCustody } from './custody-fence.ts';
import { sizeLimit } from './native-set.ts';
import { provenanceSet } from './provenance-set.ts';
import { selectedNative, type TargetKey } from './selected-native.ts';
import { jsonChunks } from './sets.ts';

type Selection = { targets: readonly TargetKey[] } | { jobId: string };
const keyed = (target: TargetKey) => JSON.stringify([target.kind, target.id]);

/** A scoped native and provenance read. Active provenance is unique by native
 * target, so neither a dormant job nor an unrelated import can widen this set.
 * Custody revisions are captured before any custody read, one row per job, so
 * the earlier and later jobs a preserved history closes over are fenced too. */
export async function readD1SelectedImport(input: D1ImportContext, selection: Selection): Promise<PersistedImport> {
  const context = requestContext(input), { database: db } = context.storage;
  await authorize(context, 'read');
  const fence = await captureCustody(context), direct = 'targets' in selection;
  const keys = direct ? [...new Map(selection.targets.map(target => [keyed(target), target])).values()] : [];
  const from=direct?'FROM json_each(?) k CROSS JOIN ik_provenance p':'FROM ik_provenance p';
  const where=direct
    ? `WHERE p.destination=? AND p.target_kind=json_extract(k.value,'$[0]') AND p.target_id=json_extract(k.value,'$[1]') AND p.reversed=0`
    : 'WHERE p.job_id=? AND p.reversed=0 AND p.destination=?';
  const batches=direct?jsonChunks(keys.map(key=>[key.kind,key.id])).map(body=>[body,context.destination]):[[selection.jobId,context.destination]];
  const raw: (Record<string, any> & { job_id: string })[] = [], custody: D1Sql[] = [];
  for (const params of batches) {
    const {results}=await db.prepare(`SELECT p.* ${from} ${where}`).bind(...params).all<Record<string, any> & { job_id: string }>();
    raw.push(...results);
    custody.push(guard(sql(`(SELECT count(*) ${from} ${where})=?`,...params,results.length)));
  }
  const { decoded, jobs } = await provenanceSet(raw, context, undefined), provenance: D1ProvenanceRow[] = decoded;
  custody.push(...fence(jobs));
  const native = await selectedNative(context, direct ? keys : provenance.map(row => ({ kind: row.targetKind, id: row.targetId })));
  try { await readAtomic(native.limit === undefined ? context : { ...context, maxBatchBytes: Math.min(context.maxBatchBytes ?? native.limit, native.limit) }, [...custody, ...native.guards.map(entry => entry.guard)]); }
  catch (error) { throw native.limit === undefined ? error : sizeLimit(error, native.guards, custody, native.limit); }
  return { rows: native.rows, provenance };
}
