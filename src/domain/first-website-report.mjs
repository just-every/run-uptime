// The private setup page and both installers read the actual monitor by ID.
// A later edit, pause or deletion is reflected on the next read.
export const websiteReportSql = `SELECT f.added, f.problem,
 json_extract(m.definition,'$.type') AS type, json_extract(m.definition,'$.network') AS network,
 json_extract(m.definition,'$.url') AS url, json_extract(m.definition,'$.enabled') AS enabled,
 json_extract(m.definition,'$.intervalMs') AS intervalMs, json_extract(m.state,'$.state') AS state,
 json_extract(m.state,'$.regions[0].observedAt') AS observedAt
 FROM uptime_first_website f LEFT JOIN monitors m ON m.id=f.monitor_id WHERE f.id=1`;

export function websiteReport(row) {
 if (!row) return undefined;
 if (!row.added && row.problem) return `Website monitor was not added. ${row.problem}`;
 if (!row.added) return 'Setup kept the installation’s existing monitor choices.';
 if (!row.enabled) return 'The first website monitor was paused or removed.';
 if (row.type !== 'http' || row.network !== 'public') return 'The first website monitor was changed. Open Monitors to see its current checks.';
 const url = new URL(row.url);
 const interval = row.intervalMs === 60000 ? 'every minute' : `every ${row.intervalMs / 1000} seconds`;
 const status = row.state === 'Unknown' ? (row.observedAt ? 'Last scheduled check could not confirm reachability.' : 'Reachability is unknown until the first scheduled result.') : `Last scheduled status: ${row.state}.`;
 return `Watching ${url.origin}${url.pathname} ${interval}. ${status}${row.problem ? ' ' + row.problem : ''}`;
}
