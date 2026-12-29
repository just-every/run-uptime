import type { NotificationEvent } from '../notification-content.ts'
import { endingOf, incidentEnd, incidentSpan, overlapsFrom } from '../incidents.server.ts'
import { ReportInputError, type ReportPeriod } from './period.ts'

// Read durable scheduled transitions, including an incident opened before the
// requested period. Notification confirmation time is distinct from coverage.
export async function periodIncidents(db: D1Database, id: string, period: ReportPeriod, now: number) {
  const rows = (await db.prepare(`WITH incident_events AS (
    SELECT opened.event AS started,opened.status,
      ${endingOf('opened')} AS ending
    FROM outbox opened WHERE opened.monitor_id=? AND opened.kind='trigger'
      AND json_extract(opened.event,'$.observedAt')<?
  ), known AS (SELECT started,status,CASE WHEN json_extract(ending,'$.observedAt')<=? THEN ending END AS ended FROM incident_events)
  SELECT * FROM known
    WHERE ${overlapsFrom('ended',"json_extract(started,'$.observedAt')")}
    ORDER BY json_extract(started,'$.observedAt'),json_extract(started,'$.id') LIMIT 10001`)
    .bind(id, period.to, now, period.from, period.from).all<{ started: string; ended: string | null; status: string }>()).results
  if (rows.length > 10000) throw new ReportInputError('More than 10000 incidents match this period; choose a shorter period', 'too_many_incidents')
  const roots = (await db.prepare('SELECT incident_id,root_category_id,root_category_label,root_text FROM incident_work WHERE monitor_id=?').bind(id).all<{incident_id:string;root_category_id:string|null;root_category_label:string|null;root_text:string}>()).results
  return rows.map(row => {
    const trigger = JSON.parse(row.started) as NotificationEvent
    const boundary = incidentEnd(row.ended), { recovery, closure } = boundary
    const span = incidentSpan(trigger, boundary, now)
    const through = span.endedAt ?? span.historyThrough
    const root=roots.find(value=>value.incident_id===trigger.id)
    return { id:trigger.id, rootCause:{categoryId:root?.root_category_id??null,categoryLabel:root?.root_category_label??null,text:root?.root_text??''}, key: trigger.incidentKey, ...span,
      durationInPeriodMs: Math.max(0, Math.min(through ?? period.to, period.to) - Math.max(span.startedAt, period.from)),
      ongoingAtEnd: through === undefined || through > period.to,
      imported: row.status === 'imported-inactive', trigger, recovery, ...(closure ? { closure } : {}) }
  })
}
