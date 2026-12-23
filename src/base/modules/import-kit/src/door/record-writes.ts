import type { D1Sql } from '../d1/types.ts';
import { jsonChunks } from '../d1/sets.ts';
import type { DoorRequest, DoorSnapshot } from './types.ts';
import { assertion, snapshotHeld, sql, transact } from './store.ts';

export const recordScope = (request: DoorRequest) => [request.access.installationId, request.access.namespace] as const;
const scope = 'installation_id=? AND namespace=?';
const item = (i: number) => `json_extract(e.value,'$[${i}]')`;
export const recordKey = (record: { kind: string; sourceId: string }) => JSON.stringify([record.kind,record.sourceId]);
const keyRows = (snapshot: DoorSnapshot) => snapshot.records.map((r,i) => [recordKey(r),i,JSON.stringify(r)]);

function liveWrites(request: DoorRequest, planId: string): D1Sql {
  return sql(`INSERT INTO ik_door_live_records(installation_id,namespace,record_key,plan_id,plan_order,ordinal)
    SELECT ?,?,r.record_key,p.id,p.record_order,r.ordinal FROM ik_door_plans p JOIN ik_door_records r ON r.plan_id=p.id
    WHERE p.id=? ON CONFLICT(installation_id,namespace,record_key)
    DO UPDATE SET plan_id=excluded.plan_id,plan_order=excluded.plan_order,ordinal=excluded.ordinal`, ...recordScope(request),planId);
}

export function stageRecords(request: DoorRequest, snapshot: DoorSnapshot): D1Sql[] {
  return [recordMeta(snapshot),...jsonChunks(keyRows(snapshot), 400_000).map(body => sql(`INSERT INTO ik_door_records
    (plan_id,record_key,ordinal,body,prior_plan,prior_order,prior_ordinal)
    SELECT ?,${item(0)},${item(1)},${item(2)},l.plan_id,l.plan_order,l.ordinal FROM json_each(?) e
    LEFT JOIN ik_door_live_records l ON l.installation_id=? AND l.namespace=? AND l.record_key=${item(0)}`,
    snapshot.id,body,...recordScope(request)))];
}

function recordMeta(snapshot: DoorSnapshot): D1Sql {
  return sql(`UPDATE ik_door_plans SET record_delta=?,record_count=?,record_source_count=?,record_mapping=?,
    record_order=1+coalesce((SELECT p.record_order FROM ik_door_plans p WHERE p.id=?),0) WHERE id=?`,
    Number(!!snapshot.indexed),snapshot.indexed?.records ?? snapshot.records.length,snapshot.sourceCount,snapshot.plan.mappingVersion,snapshot.indexed?snapshot.previous:null,snapshot.id);
}

/** The old format embedded all retained records in the current verified snapshot.
 * Import that index once. New parts never copy the tail into another snapshot. */
export async function seedLegacyRecords(request: DoorRequest,snapshot: DoorSnapshot): Promise<void> {
  const args = recordScope(request);
  await transact(request.options.database,request.authority,[
    assertion(snapshotHeld(snapshot.id)),
    assertion(sql(`EXISTS(SELECT 1 FROM ik_door_namespaces WHERE ${scope} AND head_id=? AND record_head IS NOT ?)`,...args,snapshot.id,snapshot.id)),
    sql(`DELETE FROM ik_door_live_records WHERE ${scope}`,...args),
    ...jsonChunks(keyRows(snapshot),400_000).map(body => sql(`INSERT OR IGNORE INTO ik_door_records(plan_id,record_key,ordinal,body)
      SELECT ?,${item(0)},${item(1)},${item(2)} FROM json_each(?) e`,snapshot.id,body)),
    recordMeta(snapshot),
    liveWrites(request,snapshot.id),
    sql(`UPDATE ik_door_namespaces SET record_head=? WHERE ${scope}`,snapshot.id,...args),
  ]);
}

export function recordHeadMove(request: DoorRequest, previous: string|null, next: string|null, advance: boolean, indexed: boolean): D1Sql[] {
  const args = recordScope(request);
  if (!indexed) return [
    sql(`DELETE FROM ik_door_live_records WHERE ${scope}`,...args),
    sql(`UPDATE ik_door_namespaces SET record_head=NULL WHERE ${scope}`,...args),
  ];
  const writes = advance ? [liveWrites(request,next!)] : [
    sql(`DELETE FROM ik_door_live_records WHERE ${scope} AND record_key IN(SELECT record_key FROM ik_door_records WHERE plan_id=?)`,...args,previous),
    sql(`INSERT INTO ik_door_live_records(installation_id,namespace,record_key,plan_id,plan_order,ordinal)
      SELECT ?,?,r.record_key,r.prior_plan,r.prior_order,r.prior_ordinal FROM ik_door_records r
      JOIN ik_door_records p ON p.plan_id=r.prior_plan AND p.record_key=r.record_key WHERE r.plan_id=?`,...args,previous),
  ];
  return [...writes,sql(`UPDATE ik_door_namespaces SET record_head=? WHERE ${scope}`,next,...args)];
}
