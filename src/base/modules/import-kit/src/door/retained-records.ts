import { loadPlans } from '../d1/plans.ts';
import type { PlanEntry } from '../types.ts';
import type { DoorPlanRow, DoorRecord, DoorRequest } from './types.ts';
import { DoorError } from './protocol.ts';
import { recordKey } from './record-writes.ts';
import { snapshotWithdrawn } from './store.ts';

export const UNCHANGED = 'Unchanged source; previous imported targets retained.';
const ABSENT = 'Absent from source snapshot; retained in the seed. No deletion proposed.';
export const absentRecord = (old: DoorRecord): DoorRecord => ({...old,explanation:ABSENT});
/** What one planned record adds to the lineage over its earlier self. */
export function plannedRecord(entry: PlanEntry, old: DoorRecord | undefined, planId: string): DoorRecord {
  const unchanged = !!old && !entry.effects.length && !entry.rejection && entry.unmapped.length === 1 && entry.unmapped[0].reason === UNCHANGED;
  const record: DoorRecord = {kind:entry.source.kind,sourceId:entry.source.sourceId,
    sourceHash:entry.rejection && old ? old.sourceHash : entry.source.payloadHash,
    targets:entry.effects.length?entry.effects.map(e=>({kind:e.targetKind,id:e.targetId,ownerPlanId:planId,sourceIdentity:entry.identity})):(old?.targets ?? [])};
  const reason = unchanged ? (old.targets.length ? undefined : old.explanation) : entry.rejection ?? (entry.unmapped.length ? entry.unmapped.map(u=>u.reason).join('; ') : undefined);
  if (reason) record.explanation = reason;
  return record;
}
export interface RetainedRecords { records: Map<string,DoorRecord>; mappingVersion: string; sourceCount: number }
/** An erasure withdraws every snapshot of the source, while the kit's jobs keep
 * everybody else's records with the erased ones taken out. The live import's
 * records are what those jobs brought in, one file over the other, oldest first. */
export async function retainedRecords(request: DoorRequest, head: DoorPlanRow): Promise<RetainedRecords> {
  const {database:db,targets,destination,ownerPrincipalId} = request.options;
  const {results} = await db.prepare(`WITH RECURSIVE chain(id,previous_id,job_id,fingerprint,depth) AS (
      SELECT id,previous_id,job_id,fingerprint,0 FROM ik_door_plans WHERE id=? AND installation_id=? AND namespace=?
      UNION ALL SELECT p.id,p.previous_id,p.job_id,p.fingerprint,c.depth+1 FROM chain c JOIN ik_door_plans p ON p.id=c.previous_id)
    SELECT id,job_id,fingerprint FROM chain ORDER BY depth DESC`).bind(head.id,request.access.installationId,request.access.namespace)
    .all<Pick<DoorPlanRow,'id'|'job_id'|'fingerprint'>>();
  let records = new Map<string,DoorRecord>(), mappingVersion = '', sourceCount = 0;
  for (const row of results) {
    const job = await db.prepare('SELECT * FROM ik_jobs WHERE id=?').bind(row.job_id).first();
    // An erasure can retire a whole job. What it brought in is no longer the
    // import's; without the live file's own job nothing can be compared.
    if (!job) { if (row.id === head.id) throw snapshotWithdrawn(head.id); continue; }
    const plan = (await loadPlans([job],db,targets.planCodec)).get(job.id)!;
    if (plan.fingerprint !== job.fingerprint || plan.destination !== destination || plan.principalId !== ownerPrincipalId || job.operation_key !== 'door:'+row.id
      || row.fingerprint !== plan.fingerprint && row.fingerprint !== plan.erasure?.reviewedFingerprint) throw new DoorError('plan_custody_mismatch',409);
    const next = new Map<string,DoorRecord>();
    for (const entry of plan.entries) if (!entry.erased) next.set(recordKey(entry.source),plannedRecord(entry,records.get(recordKey(entry.source)),row.id));
    mappingVersion = plan.mappingVersion; sourceCount = next.size;
    for (const [key,old] of records) if (!next.has(key)) next.set(key,absentRecord(old));
    records = next;
  }
  return {records,mappingVersion,sourceCount};
}
