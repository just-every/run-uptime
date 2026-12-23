import { Buffer } from 'node:buffer';
import type { ImportPlan } from '../types.ts';
import type { D1Database, D1PlanCodec } from './types.ts';
import { canonicalJson } from '../provenance/identity.ts';
import { jsonChunks } from './sets.ts';
import { loadPlans } from './plans.ts';
import { entryRun, validLocator, type EntryLocator } from './entry-locator.ts';
import { readInlineEntries, readRunEntries, type EntryRun, type InlineEntries } from './referenced-entries.ts';

/** A fenced read (custody revisions captured before any custody read and
 * compared in its final batch) checks each owner job against its stored plan
 * header and fingerprint and reads only the plan entries its provenance
 * references, parsed inside D1 from the inline plan or from the chunk run its
 * entry locator names. Unreferenced entries never leave D1 and no SQL value
 * grows past one run, so an owner job costs its own entries once, however
 * long a catch-up chain grows. A plan stored without a locator (compressed,
 * staged or written before locators) and a preserved job with a reversal report
 * still decode the whole plan. */
const referencedOnly = new WeakSet<ImportPlan>();
export const isReferencedOnly = (plan: ImportPlan): boolean => referencedOnly.has(plan);
// A run joined in SQL stays under D1's 2 MB value ceiling (chunks are at most 128 KiB).
const SQL_RUN_CHUNKS = 14;
const CHUNK_BYTES = 128 * 1024;
const needsWholePlan = (owner: any) => owner.reversal_policy === 'preserve-conflicts' && owner.reversal_cursor !== 0;
const inline = "json_valid(plan_json) AND json_type(plan_json,'$.d1Plan') IS NULL";

/** The job fields the fenced read checks, an inline plan's header, entry
 * count and size, and the stored chunk layout. plan_json stays only as an envelope, where
 * it is not valid JSON, or where a preserved job's reversal report reads every entry. */
export async function ownerHeads(db: D1Database, ids: string[]): Promise<any[]> {
  const rows: any[] = [];
  if (!ids.length) return rows;
  // Ordinary reads remain usable before an adopter installs the additive
  // conversion migration. Select only fields the declared schema provides;
  // converted owners still carry their audit binding through this fast path.
  const columns = await db.prepare("SELECT name FROM pragma_table_info('ik_jobs')").all();
  const conversionColumn = columns.results.some(column => column.name === 'reversal_conversion_hash') ? ',reversal_conversion_hash' : '';
  for (const chunk of jsonChunks([...new Set(ids)])) rows.push(...(await db.prepare(`SELECT id,destination,namespace,mapping_version,principal_id,fingerprint,state,checkpoint,total,reversal_policy,reversal_policy_hash,reversal_cursor,reversal_hash${conversionColumn},
    CASE WHEN ${inline} AND NOT (reversal_policy='preserve-conflicts' AND reversal_cursor<>0) THEN NULL ELSE plan_json END AS plan_json,
    CASE WHEN ${inline} THEN json_extract(plan_json,'$.version','$.destination','$.namespace','$.mappingVersion','$.principalId','$.fingerprint') END AS header,
    CASE WHEN ${inline} THEN json_array_length(plan_json,'$.entries') END AS entries,octet_length(plan_json) AS plan_bytes,
    (SELECT json_array(count(*),min(c.ordinal),max(c.ordinal)) FROM ik_d1_plan_chunks c WHERE c.job_id=ik_jobs.id) AS layout
    FROM ik_jobs WHERE id IN (SELECT value FROM json_each(?))`).bind(chunk).all()).results);
  return rows;
}
/** Which of these jobs hold any reversal report row. */
export async function reportedJobs(db: D1Database, ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (const chunk of jsonChunks([...new Set(ids)])) for (const row of (await db.prepare('SELECT DISTINCT job_id FROM ik_d1_reversal_reports WHERE job_id IN (SELECT value FROM json_each(?))').bind(chunk).all<any>()).results) found.add(row.job_id);
  return found;
}

/** A run too long to join in one SQL value (an entry larger than about 1.8 MB) is read as its chunks. */
async function readLongRun(db: D1Database, run: EntryRun, place: (ordinal: number, entry: any) => void): Promise<void> {
  const { job, first, last } = run, parts: Buffer[] = [];
  for (let ordinal = first; ordinal <= last; ordinal += 3) {
    const { results } = await db.prepare('SELECT ordinal,body FROM ik_d1_plan_chunks WHERE job_id=? AND ordinal BETWEEN ? AND ? ORDER BY ordinal').bind(job, ordinal, Math.min(ordinal + 2, last)).all<any>();
    for (const row of results) { if (row.ordinal !== first + parts.length || typeof row.body !== 'string') throw new Error('STORED_PLAN_CHANGED'); parts.push(Buffer.from(row.body)); }
  }
  if (parts.length !== last - first + 1) throw new Error('STORED_PLAN_CHANGED');
  parts[parts.length - 1] = parts[parts.length - 1].subarray(0, run.end); parts[0] = parts[0].subarray(run.offset);
  let list: unknown;
  try { list = JSON.parse('[' + Buffer.concat(parts).toString('utf8').replace(/,$/, '') + ']'); } catch { throw new Error('STORED_PLAN_CHANGED'); }
  if (!Array.isArray(list)) throw new Error('STORED_PLAN_CHANGED');
  for (const position of run.positions) { const entry = list[position]; if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('STORED_PLAN_CHANGED'); place(run.base + position, entry); }
}

export async function loadReferencedPlans(owners: any[], raws: any[], db: D1Database, codec?: D1PlanCodec): Promise<Map<string, ImportPlan>> {
  const plans = new Map<string, ImportPlan>(), locators = new Map<string, EntryLocator>(), sizes = new Map<string, number>(), full: any[] = [];
  for (const owner of owners) {
    const envelope = owner.plan_json === null ? null : JSON.parse(owner.plan_json), layout = JSON.parse(owner.layout);
    if (envelope === null) {
      if (typeof owner.header !== 'string' || !Number.isSafeInteger(owner.entries)) throw new Error('STORED_PLAN_CHANGED');
      const [version, destination, namespace, mappingVersion, principalId, fingerprint] = JSON.parse(owner.header);
      sizes.set(owner.id, owner.plan_bytes);
      plans.set(owner.id, { version, destination, namespace, mappingVersion, principalId, fingerprint, entries: new Array(owner.entries) } as ImportPlan);
    } else if (envelope?.d1Plan === 1 && envelope.entries !== undefined && !needsWholePlan(owner)) {
      if (canonicalJson(envelope) !== owner.plan_json || canonicalJson(Object.keys(envelope).sort()) !== '["chunks","d1Plan","entries","sha256","size"]' || !Number.isSafeInteger(envelope.chunks) || envelope.chunks < 2
        || canonicalJson(layout) !== canonicalJson([envelope.chunks, 0, envelope.chunks - 1]) || !validLocator(envelope.entries, envelope.chunks)) throw new Error('STORED_PLAN_CHANGED');
      const [version, destination, namespace, mappingVersion, principalId, fingerprint] = envelope.entries.header;
      locators.set(owner.id, envelope.entries);
      plans.set(owner.id, { version, destination, namespace, mappingVersion, principalId, fingerprint, entries: new Array(envelope.entries.count) } as ImportPlan);
    } else full.push(owner);
  }
  for (const plan of plans.values()) referencedOnly.add(plan);
  const wanted = new Map<string, Set<number>>();
  for (const raw of raws) if (plans.has(raw.job_id) && Number.isSafeInteger(raw.ordinal) && raw.ordinal >= 0 && raw.ordinal < plans.get(raw.job_id)!.entries.length) {
    if (!wanted.has(raw.job_id)) wanted.set(raw.job_id, new Set());
    wanted.get(raw.job_id)!.add(raw.ordinal);
  }
  // Inline plans by ordinal; located plans by the runs holding a referenced entry.
  const inlined: InlineEntries[] = [], runs = new Map<string, EntryRun>();
  for (const [job, set] of wanted) {
    const ordinals = [...set].sort((a, b) => a - b), locator = locators.get(job);
    if (!locator) { inlined.push({ job, positions: ordinals, bytes: sizes.get(job)! * ordinals.length / plans.get(job)!.entries.length }); continue; }
    for (const ordinal of ordinals) {
      const [first, offset, last, end, base, next] = entryRun(locator, ordinal), key = canonicalJson([job, first]);
      if (!runs.has(key)) runs.set(key, { job, first, offset, last, end, base, positions: [], bytes: 0 });
      const run = runs.get(key)!; run.positions.push(ordinal - base);
      run.bytes = ((last - first) * CHUNK_BYTES + end - offset) * run.positions.length / (next - base);
    }
  }
  const placed = (job: string) => (ordinal: number, entry: any) => { plans.get(job)!.entries[ordinal] = entry; };
  const joined = [...runs.values()].filter(run => run.last - run.first < SQL_RUN_CHUNKS), long = [...runs.values()].filter(run => run.last - run.first >= SQL_RUN_CHUNKS);
  const [, , , whole] = await Promise.all([
    readInlineEntries(db, inlined, (item, position, entry) => placed(item.job)(position, entry)),
    readRunEntries(db, joined, (run, position, entry) => placed(run.job)(run.base + position, entry)),
    Promise.all(long.map(run => readLongRun(db, run, placed(run.job)))),
    loadPlans(full, db, codec),
  ]);
  for (const [id, plan] of whole) plans.set(id, plan);
  return plans;
}
