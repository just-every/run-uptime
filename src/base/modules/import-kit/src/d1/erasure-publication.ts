import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import type { D1ImportContext, D1Sql } from './types.ts';
import { authority, finalAuthority, guard, prepare, readonlyChecks, sql } from './database.ts';
import { batchExecutions, D1RequestLimitError, packGuards, remaining, valueBytes } from './budget.ts';
import { batchBytes } from './transport.ts';
import { replaceRetained } from './retained-values.ts';
import { stagingStatements } from './staging-statements.ts';
import { rowCost, STAGED_BATCH_BYTES } from './staged-creation.ts';
import { clearErasureStages, ERASURE_STAGE_LAYOUT } from './staging-erasure.ts';
import { captureErasureCustody, type ErasureCustody } from './custody-fence.ts';
import { canonicalJson, sha256 } from '../provenance/identity.ts';
import { RPC_LIMIT } from '../../../d1-transport/index.mjs';

/** An erasure is one atomic batch at every size. Up to this many bytes it is sent
 * as it is. A larger one first puts its large values (rewritten plans, for the
 * most part) in the kit's private staging tables, a few MiB per call, and the same
 * single batch then names them instead of carrying them. Nothing public changes
 * before that batch: a call that stops earlier erased nothing, and the next call
 * for the same target sends only the values that are not there yet. */
export const ERASURE_BATCH_BYTES = 8 * 1024 * 1024;
/** A value this small stays in the batch. */
const INLINE_BYTES = 4096;
/** How often one call computes an erasure again because an import, an undo or
 * another person's erasure changed the custody it had read. */
const ATTEMPTS = 6;

export interface ErasureParts {
  /** Guards and writes before the product's own statements. */
  before: D1Sql[];
  /** The product's statements and its checkpoint, sent exactly as given. */
  native: D1Sql[]; checkpoint: D1Sql[];
  after: D1Sql[]; final: D1Sql[];
}
export interface ErasurePublication {
  /** Names the private values, so a later call for the same erasure finds them. */
  key?: string;
  /** Predicates that hold while the custody this erasure was computed from is unchanged. */
  custody: D1Sql[];
  /** Reads the caller still makes after the batch. */
  returnReads: number;
  /** The caller can still make this smaller: a batch that does not fit one call is
   * refused, before anything is written, instead of staged. */
  smaller?: boolean;
  /** The refusal when the request has no room left for this many statements. */
  refusal?: (needed: number) => Error;
  /** A query answered by the same batch, after every write. */
  read?: D1Sql;
}

function compose(context: D1ImportContext, parts: ErasureParts, read?: D1Sql, own: D1Sql[] = []): { batch: D1Sql[]; offset: number } {
  const prefix = packGuards([authority(context, 'erase'), ...own, ...parts.before]);
  // Assertion cleanup can itself revoke authority through native SQL triggers.
  // The last statement must abort the same batch without creating another row.
  const suffix = [...packGuards([...parts.after, ...clearErasureStages(context.destination), authority(context, 'erase'), sql('DELETE FROM ik_d1_assertions')]), ...readonlyChecks(parts.final), ...read ? [read] : [], finalAuthority(context, 'erase')];
  return { batch: [...prefix, ...parts.native, ...parts.checkpoint, ...suffix], offset: prefix.length };
}

/** A staged value's place is its own digest (two 48-bit halves), so a call that
 * goes on, or starts again after custody changed, reuses every value it still needs. */
function address(value: string): { page: number; ordinal: number; hash: string } {
  const hash = sha256(value);
  return { page: Number.parseInt(hash.slice(0, 12), 16), ordinal: Number.parseInt(hash.slice(12, 24), 16), hash };
}

/** Commits the erasure; answers the product's own statement results and the caller's read. */
export async function publishErasure(context: D1ImportContext, parts: ErasureParts, publication: ErasurePublication): Promise<{ native: unknown[]; read: unknown }> {
  const db = context.storage.database, destination = context.destination;
  const send = async ({ batch, offset }: ReturnType<typeof compose>) => {
    const results = await db.batch(batch.map(statement => prepare(db, statement)));
    return { native: results.slice(offset, offset + parts.native.length), read: publication.read && results[results.length - 2] };
  };
  const admit = (batches: number[]) => {
    const needed = batches.reduce((n, statements) => n + batchExecutions(context, statements), 0) + publication.returnReads;
    if (needed > remaining(context)) throw publication.refusal?.(needed) ?? new D1RequestLimitError();
  };
  const limit = publication.smaller ? RPC_LIMIT : ERASURE_BATCH_BYTES;
  const bound = [...parts.before, ...parts.native, ...parts.checkpoint, ...parts.after, ...parts.final].reduce((n, s) => n + (s.params ?? []).reduce((m, p) => m + valueBytes(p), 0), 0);
  if (bound <= limit || publication.smaller) {
    const direct = compose(context, parts, publication.read);
    admit([direct.batch.length]);
    if (bound <= limit && batchBytes(direct.batch) <= limit) return send(direct);
    if (publication.smaller) throw new D1RequestLimitError();
  }
  const id = sha256(canonicalJson(['erasure-stage', destination, publication.key ?? randomUUID()]));
  const values = new Map<string, ReturnType<typeof address>>();
  const reference = (value: string): D1Sql => {
    if (Buffer.byteLength(value) <= INLINE_BYTES) return sql('?', value);
    let place = values.get(value);
    if (!place) values.set(value, place = address(value));
    return sql('(SELECT body FROM ik_d1_staging_chunks WHERE stage_id=? AND page_ordinal=? AND ordinal=?)', id, place.page, place.ordinal);
  };
  const convert = (statements: D1Sql[]) => statements.map(statement => replaceRetained(statement, reference));
  // The final checks run after the stage is gone, so they keep their own values.
  const compact = { ...parts, before: convert(parts.before), after: convert(parts.after) };
  // A value that is missing would read as NULL, so the batch first proves each is there.
  const present = guard(sql("NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE NOT EXISTS(SELECT 1 FROM ik_d1_staging_chunks c WHERE c.stage_id=? AND c.page_ordinal=json_extract(e.value,'$[0]') AND c.ordinal=json_extract(e.value,'$[1]')))",
    JSON.stringify([...values.values()].map(place => [place.page, place.ordinal])), id));
  const staged = compose(context, compact, publication.read, [present]);
  // What is left is the product's own rows and statements. Refused before anything is written.
  const own = batchBytes(staged.batch);
  if (own > RPC_LIMIT) throw Object.assign(new D1RequestLimitError(), { cause: new Error(`The product's own rows and statements need ${Math.ceil(own / 1e6)} MB in one transaction, which holds ${Math.floor(RPC_LIMIT / 1e6)}. With field redactions, give the target adapter redaction(), which fences only the rows holding a selected value; otherwise make nativeStatements smaller.`) });
  const held = new Set((await db.prepare('SELECT page_ordinal,ordinal FROM ik_d1_staging_chunks WHERE stage_id=?').bind(id).all<{ page_ordinal: number; ordinal: number }>()).results.map(row => `${row.page_ordinal}:${row.ordinal}`));
  const uploads: D1Sql[][] = [];
  let cost = 0;
  for (const [body, place] of values) {
    if (held.has(`${place.page}:${place.ordinal}`)) continue;
    const bytes = rowCost(body);
    if (!cost || cost + bytes > STAGED_BATCH_BYTES) {
      // The stage belongs to the erasure, not to who asked: any current erase authority goes on with it.
      uploads.push([...publication.custody, sql("INSERT OR IGNORE INTO ik_d1_staging(id,generation,destination,namespace,mapping_version,principal_id,fingerprint,operation_key,total,pages,layout_hash,reversal_policy,registered_revision) VALUES(?,?,?,'','','','',?,0,0,?,'strict',0)",
        id, id, destination, 'erasure:' + id, ERASURE_STAGE_LAYOUT)]);
      cost = 0;
    }
    uploads[uploads.length - 1].push(sql('INSERT OR IGNORE INTO ik_d1_staging_chunks(stage_id,page_ordinal,ordinal,body,body_hash,body_size) VALUES(?,?,?,?,?,?)', id, place.page, place.ordinal, body, place.hash, Buffer.byteLength(body)));
    cost += bytes;
  }
  const batches = uploads.map(statements => stagingStatements(context, 'erase', statements));
  admit([...batches.map(batch => batch.length), staged.batch.length]);
  try {
    for (const batch of batches) await db.batch(batch.map(statement => prepare(db, statement)));
    return await send(staged);
  } catch (error) {
    // Without a key no later call could find these values again.
    if (publication.key === undefined) await db.batch([prepare(db, sql('DELETE FROM ik_d1_staging WHERE id=?', id))]).catch(() => undefined);
    throw error;
  }
}

/** Runs one erasure of `target` (its digest), computing it again when an import,
 * an undo or another person's erasure changed the custody it had read: such an
 * attempt committed nothing. Any other failure is the caller's, and so is one
 * after which the target is erased: another call finished it, or this one did and
 * lost the answer, and the product's statements must not run twice. */
export async function settleErasure<T>(context: D1ImportContext, target: string | undefined, attempt: (custody: ErasureCustody) => Promise<T>): Promise<T> {
  const db = context.storage.database;
  for (let n = 1; ; n++) {
    const custody = await captureErasureCustody(context);
    try { return await attempt(custody); } catch (error) {
      if (target === undefined || n === ATTEMPTS || error instanceof D1RequestLimitError) throw error;
      let again = false;
      try {
        again = !await db.prepare('SELECT 1 AS erased FROM ik_d1_erased_targets WHERE destination=? AND identity=?').bind(context.destination, target).first()
          && (await captureErasureCustody(context)).state !== custody.state;
      } catch { /* The first failure says more than this check's. */ }
      if (!again) throw error;
    }
  }
}
