import type { D1Database } from './types.ts';
import { jsonChunks } from './sets.ts';

/** Entries wanted from one stored text, by ascending position in its array, and
 * about how many bytes they hold together. */
interface Wanted { job: string; positions: number[]; bytes: number }
/** Positions are ordinals of a plan stored inline in its job row. */
export type InlineEntries = Wanted;
/** Positions within one run of whole entries, from `offset` in chunk `first` to
 * `end` in chunk `last`; the run's first entry is the plan's entry `base`. */
export interface EntryRun extends Wanted { first: number; offset: number; last: number; end: number; base: number }
type Place<T> = (item: T, position: number, entry: any) => void;

// One page of entries stays well inside one D1 result.
const PAGE_BYTES = 2 * 1024 * 1024;
/** Items whose entries fit one page together, so each stored text is read once. */
function groups<T extends Wanted>(items: T[]): T[][] {
  const result: T[][] = []; let group: T[] = [], bytes = 0;
  for (const item of items) {
    if (group.length && bytes + item.bytes > PAGE_BYTES * 0.75) { result.push(group); group = []; bytes = 0; }
    group.push(item); bytes += item.bytes;
  }
  return group.length ? [...result, group] : result;
}
/** One '1' or '0' per position, so SQL tests each entry without another row read. */
function mask(positions: number[]): string {
  let text = '';
  for (const position of positions) text += '0'.repeat(position - text.length) + '1';
  return text;
}
const field = (index: number) => `json_extract(r.value,'$[${index}]')`;
const WANTED = `substr(${field(1)},e.key+1,1)='1'`;

/** Whole result rows up to PAGE_BYTES (at least one row each). A group whose
 * entries are larger than estimated asks again for those its page left out. */
async function pages<T extends Wanted>(db: D1Database, query: string, items: T[], request: (item: T) => unknown[], place: Place<T>): Promise<void> {
  await Promise.all(groups(items).map(async group => {
    // jsonChunks also bounds the request itself; each part keeps its own items.
    let from = 0;
    for (const chunk of jsonChunks(group.map(item => [item.job, mask(item.positions), ...request(item)]))) {
      const count = JSON.parse(chunk).length, part = group.slice(from, from += count);
      const left = part.map(item => new Set(item.positions));
      for (let body = chunk; left.some(positions => positions.size);) {
        const { results } = await db.prepare(`SELECT * FROM (SELECT *,sum(octet_length(value)) OVER (ORDER BY item,position ROWS UNBOUNDED PRECEDING)-octet_length(value) AS page_before FROM (${query})) WHERE page_before<? ORDER BY item,position`).bind(body, PAGE_BYTES).all<any>();
        // An entry the stored text no longer holds stays absent and fails attribution.
        if (!results.length) break;
        for (const row of results) {
          if (row.type !== 'object') throw new Error('STORED_PLAN_CHANGED');
          place(part[row.item], row.position, JSON.parse(row.value)); left[row.item].delete(row.position);
        }
        body = JSON.stringify(part.map((item, index) => [item.job, mask([...left[index]]), ...request(item)]));
      }
    }
  }));
}

const INLINE_ENTRIES = `SELECT r.key AS item,e.key AS position,e.type AS type,e.value AS value FROM json_each(?) r CROSS JOIN ik_jobs j ON j.id=${field(0)} CROSS JOIN json_each(j.plan_json,'$.entries') e WHERE ${WANTED}`;
export const readInlineEntries = (db: D1Database, items: InlineEntries[], place: Place<InlineEntries>) => pages(db, INLINE_ENTRIES, items, () => [], place);

// The run's bytes, from its first chunk's offset to its last chunk's end offset, as one bracketed JSON array.
const [first, offset, last, end] = [2, 3, 4, 5].map(field);
const RUN = `'['||rtrim((SELECT group_concat(CAST(CASE WHEN c.ordinal=${first} AND c.ordinal=${last} THEN substr(CAST(c.body AS BLOB),${offset}+1,${end}-${offset}) WHEN c.ordinal=${first} THEN substr(CAST(c.body AS BLOB),${offset}+1) WHEN c.ordinal=${last} THEN substr(CAST(c.body AS BLOB),1,${end}) ELSE CAST(c.body AS BLOB) END AS TEXT),'' ORDER BY c.ordinal) FROM ik_d1_plan_chunks c WHERE c.job_id=${field(0)} AND c.ordinal BETWEEN ${first} AND ${last}),',')||']'`;
const RUN_ENTRIES = `SELECT r.key AS item,e.key AS position,e.type AS type,e.value AS value FROM json_each(?) r,json_each(CASE WHEN json_valid(${RUN}) THEN ${RUN} ELSE '[]' END) e WHERE ${WANTED}`;
export const readRunEntries = (db: D1Database, runs: EntryRun[], place: Place<EntryRun>) => pages(db, RUN_ENTRIES, runs, run => [run.first, run.offset, run.last, run.end], place);
