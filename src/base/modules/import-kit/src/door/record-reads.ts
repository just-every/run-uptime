import { jsonChunks } from '../d1/sets.ts';
import { DoorError } from './protocol.ts';
import { loadSnapshot, snapshotHeld, snapshotWithdrawn } from './store.ts';
import { recordScope, seedLegacyRecords } from './record-writes.ts';
import type { DoorPlanRow, DoorRecord, DoorRequest } from './types.ts';

const retained = 'Absent from source snapshot; retained in the seed. No deletion proposed.';
const scoped = 'l.installation_id=? AND l.namespace=?';
const head = 'SELECT record_head FROM ik_door_namespaces WHERE installation_id=? AND namespace=? AND head_id=?';
const pageSize = 80;
type Position = { plan_order: number; ordinal: number };
type Item = Position & { plan_id: string; body: string; record_key:string };
const order = (row: Position) => `${row.plan_order}:${row.ordinal}`;

function after(cursor: unknown): [number,number,number] {
  if (cursor === undefined) return [Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER,-1];
  if (typeof cursor!=='string' || !/^\d{1,16}:\d{1,16}$/.test(cursor)) throw new DoorError('invalid_record_cursor',400);
  const [id, ordinal] = cursor.split(':').map(Number);
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(ordinal)) throw new DoorError('invalid_record_cursor',400);
  return [id,id,ordinal];
}

async function currentRecords(request: DoorRequest, id: string) {
  return (await request.options.database.prepare(head).bind(...recordScope(request),id)
    .first<{record_head:string|null}>())?.record_head===id;
}

export async function ensureRecordHead(request: DoorRequest, row: DoorPlanRow) {
  if (await currentRecords(request,row.id)) {
    // An erasure withdrew the head's snapshot and its records: nothing can be
    // compared with it, exactly as when its full snapshot could not be loaded.
    const held=snapshotHeld(row.id);
    if (!(await request.options.database.prepare(`SELECT 1 WHERE ${held.sql}`).bind(...held.params!).first())) throw snapshotWithdrawn(row.id);
    return;
  }
  if (row.record_delta) throw new DoorError('import_lineage_incomplete',409);
  const snapshot=await loadSnapshot(request,row);
  try { await seedLegacyRecords(request,snapshot); }
  catch (error) { if (!await currentRecords(request,row.id)) throw error; }
}

export async function previousRecords(request: DoorRequest, row: DoorPlanRow, keys: string[]) {
  await ensureRecordHead(request,row);
  const db=request.options.database, records = new Map<string,DoorRecord>();
  for (const chunk of jsonChunks([...new Set(keys)])) {
    const {results}=await db.prepare(`SELECT r.record_key,r.body,l.plan_id FROM json_each(?) k
      CROSS JOIN ik_door_live_records l JOIN ik_door_records r ON r.plan_id=l.plan_id AND r.record_key=l.record_key
      WHERE ${scoped} AND l.record_key=k.value`).bind(chunk,...recordScope(request)).all<Item>();
    for (const item of results) records.set(item.record_key,readRecord(item,row.id));
  }
  if (!await currentRecords(request,row.id)) throw new DoorError('lineage_conflict',409);
  const meta=await db.prepare('SELECT record_count,record_source_count,record_mapping FROM ik_door_plans WHERE id=?').bind(row.id)
    .first<{record_count:number;record_source_count:number;record_mapping:string}>();
  if (!meta || !Number.isSafeInteger(meta.record_count) || meta.record_count < records.size) throw new DoorError('import_lineage_incomplete',409);
  return { records, gone:meta.record_count-records.size, sourceCount:meta.record_source_count, mappingVersion:meta.record_mapping };
}

function readRecord(row: Pick<Item,'body'|'plan_id'>, planId: string):DoorRecord {
  const record=JSON.parse(row.body) as DoorRecord;
  return row.plan_id===planId?record:{...record,explanation:retained};
}

async function livePage(request: DoorRequest, planId: string, cursor:unknown, excludePlan?:string) {
  const scope=recordScope(request), db=request.options.database;
  const found=await db.prepare(`SELECT l.plan_order,l.ordinal,l.plan_id,l.record_key,r.body FROM ik_door_live_records l
    JOIN ik_door_records r ON r.plan_id=l.plan_id AND r.record_key=l.record_key
    WHERE ${scoped} AND l.plan_order<=? AND (l.plan_order<? OR l.ordinal>?)
    AND (? IS NULL OR NOT EXISTS(SELECT 1 FROM ik_door_records current WHERE current.plan_id=? AND current.record_key=l.record_key))
    ORDER BY l.plan_order DESC,l.ordinal LIMIT ?`).bind(...scope,...after(cursor),excludePlan??null,excludePlan??null,pageSize+1).all<Item>();
  if (!await currentRecords(request,planId)) throw new DoorError('import_superseded',409);
  const page=found.results.slice(0,pageSize);
  return {page,next:found.results.length>pageSize?order(page[page.length-1]):undefined};
}

export async function reportPage(request: DoorRequest, plan:DoorPlanRow, cursor?:unknown) {
  await ensureRecordHead(request,plan);
  const {page,next}=await livePage(request,plan.id,cursor);
  return {records:page.map(item=>readRecord(item,plan.id)),next};
}

/** The previous plan's records this plan left out. The live index answers while
 * it holds the previous plan (a pending plan) or this plan over it (the applied
 * head): either way, without this plan's keys, it is the previous plan's set.
 * A plan the head has since moved past (a repeat plan of an earlier part) reads
 * its chain instead, in the same order, so a cursor serves either path. */
export async function gonePage(request: DoorRequest, row:DoorPlanRow, cursor?:unknown) {
  if (!row.previous_id) return {gone:[],next:undefined};
  const db=request.options.database;
  const current=(await db.prepare('SELECT record_head FROM ik_door_namespaces WHERE installation_id=? AND namespace=?').bind(...recordScope(request))
    .first<{record_head:string|null}>())?.record_head;
  if (current===row.previous_id || current===row.id) {
    const {page,next}=await livePage(request,current,cursor,row.id);
    return {gone:page.map(item=>item.record_key),next};
  }
  const {results}=await db.prepare(`
    WITH RECURSIVE chain(id,previous_id) AS (
      SELECT id,previous_id FROM ik_door_plans WHERE id=? AND installation_id=? AND namespace=?
      UNION ALL
      SELECT p.id,p.previous_id FROM chain c JOIN ik_door_plans p ON p.id=c.previous_id
      WHERE (SELECT record_delta FROM ik_door_plans WHERE id=c.id)=1
    ), ordered AS (
      SELECT r.record_key,r.ordinal,p.record_order AS plan_order,
        ROW_NUMBER() OVER(PARTITION BY r.record_key ORDER BY p.record_order DESC) AS winner
      FROM chain c JOIN ik_door_plans p ON p.id=c.id JOIN ik_door_records r ON r.plan_id=c.id
    )
    SELECT plan_order,ordinal,record_key FROM ordered o WHERE winner=1 AND plan_order<=? AND (plan_order<? OR ordinal>?)
    AND NOT EXISTS(SELECT 1 FROM ik_door_records current WHERE current.plan_id=? AND current.record_key=o.record_key)
    ORDER BY plan_order DESC,ordinal LIMIT ?`).bind(row.previous_id,...recordScope(request),...after(cursor),row.id,pageSize+1)
    .all<Position & {record_key:string}>();
  const page=results.slice(0,pageSize);
  return {gone:page.map(item=>item.record_key),next:results.length>pageSize?order(page[page.length-1]):undefined};
}

/** Owner history can open a superseded snapshot. Recover its order amongst
 * its own ancestors without borrowing whichever branch happens to be live. */
export async function historicalRecords(request: DoorRequest, snapshot: {id:string}): Promise<DoorRecord[]> {
  const {results}=await request.options.database.prepare(`
    WITH RECURSIVE chain(id,previous_id,rank) AS (
      SELECT id,previous_id,0 FROM ik_door_plans WHERE id=? AND installation_id=? AND namespace=?
      UNION ALL
      SELECT p.id,p.previous_id,c.rank+1 FROM chain c JOIN ik_door_plans p ON p.id=c.previous_id
      WHERE (SELECT record_delta FROM ik_door_plans WHERE id=c.id)=1
    ), ordered AS (
      SELECT r.plan_id,r.body,r.ordinal,c.rank,ROW_NUMBER() OVER(PARTITION BY r.record_key ORDER BY c.rank) AS winner
      FROM chain c JOIN ik_door_records r ON r.plan_id=c.id
    )
    SELECT plan_id,body FROM ordered WHERE winner=1 ORDER BY rank,ordinal`).bind(snapshot.id,...recordScope(request)).all<Item>();
  return results.map(item=>readRecord(item,snapshot.id));
}
