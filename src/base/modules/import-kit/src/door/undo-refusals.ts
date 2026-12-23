import type { DoorRequest } from './types.ts';
import { DoorError } from './protocol.ts';

/** The later files, newest first, whose own version of a record sits on top of
 * one this job wrote. Undoing them in this order frees this job's undo. */
async function laterFiles(request: DoorRequest, jobId: string): Promise<{id: string; name: string | null}[]> {
  const {results} = await request.options.database.prepare(`WITH RECURSIVE later(id) AS (
      SELECT successor_id FROM ik_d1_history WHERE job_id=?
      UNION SELECT h.successor_id FROM later l JOIN ik_d1_history h ON h.id=l.id),
    owners(job_id) AS (
      SELECT p.job_id FROM later l JOIN ik_provenance p ON p.id=l.id
      UNION SELECT h.job_id FROM later l JOIN ik_d1_history h ON h.id=l.id)
    SELECT d.id,(SELECT u.name FROM ik_door_uploads u WHERE u.installation_id=d.installation_id AND u.namespace=d.namespace AND u.bundle_sha256=d.bundle_sha256 ORDER BY u.rowid DESC LIMIT 1) AS name
    FROM owners o JOIN ik_door_plans d ON d.job_id=o.job_id WHERE d.installation_id=? AND d.namespace=? ORDER BY d.rowid DESC`)
    .bind(jobId, request.access.installationId, request.access.namespace).all<{id: string; name: string | null}>();
  return results;
}
async function superseded(request: DoorRequest, jobId: string): Promise<DoorError> {
  const later = await laterFiles(request,jobId), names = [...new Set(later.map(file => file.name).filter(name => name))].map(name => `"${name}"`).join(', ');
  const reason = later.length > 1 ? `${later.length} newer files changed records this file brought in, so undo them first, newest first${names ? ': ' + names : ''}.`
    : `A newer file${names ? ', ' + names + ',' : ''} changed records this file brought in, so undo that one first.`;
  return new DoorError('import_superseded',409,{reason,...later.length ? {undoFirst:later.map(file => file.id)} : {}});
}
/** The kit's undo refusals an owner can act on, by name, never a bare conflict. */
export async function undoRefusal(request: DoorRequest, jobId: string, error: unknown): Promise<DoorError | undefined> {
  if (!(error instanceof Error) || error instanceof DoorError) return undefined;
  if (error.message === 'IMPORT_SUPERSEDED') return superseded(request,jobId);
  if (error.message === 'NATIVE_EDIT_CONFLICT') return new DoorError('native_edit_conflict',409,{reason:'Records this import wrote were changed in the seed since, and its undo is strict, so nothing more was undone.'});
  return undefined;
}
