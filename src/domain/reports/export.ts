import type { MonitorReport } from './index.server.ts'

function cell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  // A saved monitor name or check identifier must not become a spreadsheet formula.
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/** Two files for the same dates stay apart when they are about different monitors, or about one monitor before and after an edit. */
export const reportFilename = ({ monitor, period, latency }: MonitorReport, type: 'csv' | 'pdf') =>
  `uptime-report-${period.from}-${period.to}-${encodeURIComponent(monitor.id)}-r${monitor.revision}-${latency.bucket}.${type}`

export function reportJson(report: MonitorReport): string { return `${JSON.stringify(report, null, 2)}\n` }

// The UTC key identifies the bucket across reports. Only this part of the
// bucket was requested. Raw completions have no bucket window.
export function bucketWindow(period: MonitorReport['period'], point: MonitorReport['latency']['series'][number]) {
  return { from: Math.max(period.from, point.at), to: Math.min(period.to, point.to) }
}

/** Every value comes from the same report object returned by the read API. */
export function reportCsv(report: MonitorReport): string {
  const headers = ['section', 'monitor_id', 'monitor_name', 'from', 'to', 'time_zone', 'metric', 'value', 'unit',
    'location', 'at', 'ended_at', 'incident_key']
  const rows: unknown[][] = [headers]
  const add = (section: string, metric: string, value: unknown, unit = '', location = '', at: unknown = '', end: unknown = '', key: unknown = '') =>
    rows.push([section, report.monitor.id, report.monitor.name, report.period.from, report.period.to, report.period.timeZone,
      metric, value, unit, location, at, end, key])
  if(report.sourceHistory){
    const h=report.sourceHistory
    add('source_policy','cutoverAt',h.cutover.at,'ms');add('source_policy','denominator',h.policy)
    for(const s of [...h.segments,h.uptimeSegment]){for(const key of ['denominatorMs','upMs','notPassingMs','uptimePercent'] as const)add(s.label,key,s[key],key.endsWith('Ms')?'ms':'percent')}
    if(h.blended)for(const key of ['denominatorMs','upMs','notPassingMs','uptimePercent'] as const)add(h.blended.label,key,h.blended[key],key.endsWith('Ms')?'ms':'percent')
    for(const r of h.sourceIncidents)for(const [key,value] of Object.entries(r))add(r.label,key,value,key.includes('Seconds')||key==='durationSeconds'?'seconds':'','',r.startedAt,r.endedAt,r.sourceRowId)
    for(const interval of h.pingdomIntervals)add('source: Pingdom','status',interval.status,'','',interval.from,interval.to)
    for(const r of h.sourceResponseTimes)add(r.label,'responseMs',r.responseMs,'ms','',r.at,r.at,r.sourceRowId)
  }
  if(report.sourceSelection)add('policy','selectedSource',report.sourceSelection.label)
  if(report.figureSource){add('policy','figureSource',report.figureSource.source);add('policy','figureCutover',report.figureSource.cutover)}
  add('policy','rootCauseFilter',report.rootCauseFilter)
  for(const group of report.rootCauseGroups){add('root_cause',group.categoryLabel+' incident count',group.count);add('root_cause',group.categoryLabel+' downtime',group.durationInPeriodMs,'ms')}
  add('policy', 'denominator', report.denominatorPolicy)
  add('policy', 'percentileMethod', report.latency.percentileMethod)
  add('policy', 'samplePolicy', report.latency.samplePolicy)
  add('policy', 'bucket', report.latency.bucket)
  add('policy', 'bucketAlignment', report.latency.bucketAlignment)
  add('policy', 'generatedAt', report.generatedAt, 'ms')
  add('policy', 'monitorRevision', report.monitor.revision)
  if (!report.sourceSelection) add('policy', 'availabilityPercentages', 'uptimePercent uses observedMs. unknownPercent and notPassingPercent use windowMs.')
  const raw = report.latency.bucket === 'raw'
  add('policy', 'seriesTime', raw
    ? 'latency_series.at and ended_at both give the completion time in epoch milliseconds.'
    : 'Match latency_series.at to latency_window.value by UTC bucket. The window includes its at and excludes its ended_at (epoch milliseconds). Gaps can occur inside a window.')
  for(const segment of report.flowProfiles??[]){
    const key=`revision ${segment.revision}: ${segment.profile.browser}/${segment.profile.device}`
    add('browser_profile','profile',key,'','',segment.from,segment.to)
    for(const [metric,value] of Object.entries(segment.availability))add('browser_profile',metric,value,metric.endsWith('Ms')?'ms':'percent','',segment.from,segment.to,key)
    for(const [metric,value] of Object.entries(segment.latency.statistics))add('browser_profile_latency',metric,value,metric==='count'?'samples':'ms',segment.latency.location,segment.from,segment.to,key)
  }
  for (const [metric, value] of Object.entries(report.availability)) add('availability', metric, value, metric.endsWith('Ms') ? 'ms' : 'percent')
  if (report.sla) for (const [metric, value] of Object.entries(report.sla)) add('sla', metric, value, metric.endsWith('Ms') ? 'ms' : metric.endsWith('Percent') ? 'percent' : '')
  for (const [metric, value] of Object.entries(report.latency.statistics)) add('latency', metric, value, metric === 'count' ? 'samples' : 'ms', report.latency.location)
  for (const point of report.latency.series) {
    if (!raw) {
      const { from, to } = bucketWindow(report.period, point)
      add('latency_window', 'bucketStart', point.at, 'ms', point.location, from, to)
    }
    const {at,to,location,locationLabel,check,results,...stats} = point
    for (const [metric, value] of Object.entries(stats)) add('latency_series', metric, value, metric === 'count' ? 'samples' : 'ms', location, at, to)
    if (check) {
      for (const [metric, value] of Object.entries({...check, assignedLocation:locationLabel})) add('latency_check', metric, value, '', location, at, to)
    }
    if (results) {
      const {slowestPass,...counts} = results
      for (const [metric, value] of Object.entries(counts)) add('latency_results', metric, value, 'samples', location, at, to)
      if (slowestPass) {
        const {location:probe,locationLabel:assignedLocation,at:completedAt,...pass} = slowestPass
        for (const [metric, value] of Object.entries({...pass,assignedLocation,completedAt})) {
          add('latency_slowest_pass', metric, value, metric === 'durationMs' || metric === 'completedAt' ? 'ms' : '', probe, at, to)
        }
      }
    }
  }
  add('slow','slowMs',report.slow.slowMs,'ms');
  add('slow', 'episodeCount', report.slow.episodes.length)
  add('policy','slowPolicy',report.slow.policy);
  for(const episode of report.slow.episodes)add('slow_episode','durationInPeriodMs',episode.durationInPeriodMs,'ms','',episode.startedAt,episode.endedAt,episode.key);
  const summary = report.nativeIncidentSummary ?? report.incidentSummary
  if (summary) {
    add('incident_summary', 'count', summary.count)
    add('incident_summary', 'durationInPeriodMs', summary.durationInPeriodMs, 'ms')
  }
  for (const incident of report.incidents) {
    if(incident.historyThrough!==undefined)add('incident','historyThrough',incident.historyThrough,'ms','',incident.startedAt,null,incident.key)
    add('incident','rootCauseCategory',incident.rootCause.categoryLabel,'','',incident.startedAt,incident.endedAt,incident.key)
    add('incident','rootCauseAccount',incident.rootCause.text,'','',incident.startedAt,incident.endedAt,incident.key)
    for (const metric of ['durationMs', 'durationInPeriodMs', 'ongoingAtEnd', 'imported'] as const)
      add('incident', metric, incident[metric], metric.endsWith('Ms') ? 'ms' : '', '', incident.startedAt, incident.endedAt, incident.key)
  }
  for(const run of report.jobRuns??[]){for(const metric of ['state','durationMs','exitCode','late'] as const)add('job_run',metric,run[metric],metric==='durationMs'?'ms':'','',run.startedAt,run.receivedAt,run.id)}
  return `${rows.map(row => row.map(cell).join(',')).join('\r\n')}\r\n`
}
