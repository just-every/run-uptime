import {ReportInputError} from '../reports/period.ts'
// @ts-ignore Shared calendar also runs in the console preview.
import {intervals} from '../planned-maintenance.mjs'

/** One immutable revision snapshot feeds calendar expansion and SQL. Reading
 * definitions and expanding them separately from the SQL's revision lookup
 * would race a save and could silently omit the new revision's maintenance. */
export async function maintenanceReportSnapshots(db:D1Database, ids:string[], from:number, to:number, maxRevisions?:number):Promise<Map<string,string>> {
  const snapshots = new Map<string,string>()
  if (!ids.length) return snapshots
  // For a bounded history request, start at the revision in force at
  // the left edge and bring back one extra row to detect overflow.
  const source=maxRevisions?`(
    SELECT monitor_id,revision,created_at,definition FROM check_revisions r
    WHERE monitor_id IN (SELECT value FROM json_each(?2)) AND created_at<?1
      AND revision>=COALESCE((SELECT revision FROM check_revisions
        WHERE monitor_id=r.monitor_id AND created_at<=?3 ORDER BY revision DESC LIMIT 1),0)
    ORDER BY monitor_id,revision LIMIT ?4
  )`:'check_revisions WHERE monitor_id IN (SELECT value FROM json_each(?2))'
  const rows = (await db.prepare(`SELECT * FROM (
    SELECT monitor_id,revision,definition,created_at AS starts_at,
      LEAD(created_at) OVER (PARTITION BY monitor_id ORDER BY revision) AS next_revision_at
    FROM ${source}
  ) WHERE starts_at<=?1 ORDER BY monitor_id,revision`)
    .bind(to,JSON.stringify(ids),...(maxRevisions?[from,maxRevisions+1]:[])).all<{
    monitor_id:string; revision:number; definition:string; starts_at:number; next_revision_at:number|null
  }>()).results
  if(maxRevisions&&rows.length>maxRevisions)throw new ReportInputError('Choose a shorter period','window_too_dense')
  const grouped = new Map<string,unknown[]>()
  for (const row of rows) {
    const definition = JSON.parse(row.definition), endsAt = Math.min(to,row.next_revision_at??to)
    const maintenance = definition.enabled === false ? [] : intervals(definition,Math.max(from,row.starts_at),endsAt)
    const values = grouped.get(row.monitor_id) ?? []
    values.push({revision:row.revision,definition,startsAt:row.starts_at,endsAt,nextRevisionAt:row.next_revision_at,maintenance})
    grouped.set(row.monitor_id,values)
  }
  for (const id of ids) snapshots.set(id,JSON.stringify(grouped.get(id) ?? []))
  return snapshots
}
