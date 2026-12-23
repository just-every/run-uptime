import type { TargetRow } from '../types.ts';
import type { D1ImportContext } from './types.ts';
import { guard } from './database.ts';
import { D1RequestLimitError } from './budget.ts';
import { guardBytes, nativeSetGuards, type NativeGuard } from './native-set.ts';
import { targetGuards } from './target-guards.ts';

export type TargetKey = { kind: string; id: string };
const NATIVE_READ_BYTES = 2 * 1024 * 1024;
/** `limit` is the transport ceiling of the read that publishes these guards;
 * an adapter's own `listSelected` keeps its guards compact and has none. */
export interface SelectedNative { rows: TargetRow[]; guards: NativeGuard[]; limit?: number }

/** The adapter's bulk read, or undefined where it has none or, by its contract,
 * throws because an overridden single read has no bulk equivalent. */
async function bulkRead(context: D1ImportContext, keys: TargetKey[]): Promise<(TargetRow | undefined)[] | undefined> {
  const { database, targets } = context.storage;
  if (!targets.readMany) return undefined;
  let rows: (TargetRow | undefined)[];
  try { rows = await targets.readMany(database, context.destination, keys); }
  catch (error) { if (error instanceof D1RequestLimitError) throw error; return undefined; }
  if (rows.length !== keys.length) throw new Error('IMPORT_NATIVE_SET_GUARD_REQUIRED');
  return rows;
}

/** The native rows of these targets and guards that prove them in the final
 * read: the adapter's own selected list, else its bulk read guarded row by row,
 * absence included. An adapter without either, and a selection whose rows are
 * larger together than one read may carry, reads the destination's whole set
 * under the adapter's set guard instead. */
export async function selectedNative(context: D1ImportContext, keys: TargetKey[]): Promise<SelectedNative> {
  const { database, targets } = context.storage, { destination } = context;
  if (targets.listSelected) {
    const { rows, guards } = await targets.listSelected(database, destination, keys);
    return { rows, guards: guards.map(predicate => ({ guard: guard(predicate), kinds: [] })) };
  }
  const read = await bulkRead(context, keys);
  if (read) {
    const guards = keys.flatMap((key, i) => targetGuards(targets, read[i] ?? null, destination, key.kind, key.id).map(statement => ({ guard: statement, kinds: [key.kind] })));
    // The rest of the read (custody revisions, authority) needs room beside them.
    if (!targets.matchesMany || guardBytes(guards.map(entry => entry.guard)) <= NATIVE_READ_BYTES * 0.75) return { rows: read.filter(row => row !== undefined), guards, limit: NATIVE_READ_BYTES };
  }
  if (!targets.matchesMany && !targets.matchesCount) throw new Error('IMPORT_NATIVE_SET_GUARD_REQUIRED');
  const rows = await targets.list(database, destination);
  return { rows, guards: nativeSetGuards(targets, rows, destination), limit: NATIVE_READ_BYTES };
}
