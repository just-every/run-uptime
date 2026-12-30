import {readSource,selectAvailability,selectIncidentSummary} from '../source-history/read-selection.ts'
import {sourceSegments} from '../source-history/segments.server.ts'
import {figureSource} from '../source-history/figure-source.ts'
import {credentialMonitorFilter,type CredentialEnvironment} from '../api-keys/model.server.ts'
import type { WindowMetrics } from '../availability.server.ts'
import {configuredPeriod} from './configured-period.server.ts'
import {heartbeatRuns} from '../heartbeat-jobs.server.ts'
import { periodEvidence } from './evidence.server.ts'
import { latencyOptions } from './latency.server.ts'
import {periodSlow} from './slow.server.ts'
import {periodFlowProfiles} from './flow-profiles.server.ts'
import { periodIncidents } from './incidents.server.ts'
import type {ReportPeriod} from './period.ts'

export { reportPeriod, ReportInputError, type ReportPeriod } from './period.ts'
export { monitorLatency, latencyOptions, REPORT_POINT_LIMIT, type LatencyBucket } from './latency.server.ts'
export { reportCsv, reportFilename, reportJson } from './export.ts'

export function reportSla(availability: WindowMetrics, targetPercent: number | null) {
  if (targetPercent === null) return null
  const { observedMs, notPassingMs, uptimePercent } = availability
  // Use the normalized target's decimal digits, including any exponent.
  // Two extra decimal places convert the percentage to a share of observed time.
  const [mantissa, exponent = '0'] = String(targetPercent).split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const places = fraction.length + 2 - Number(exponent)
  const scale = 10n ** BigInt(places)
  const allowed = BigInt(observedMs) * (scale - BigInt(whole + fraction))
  const remaining = allowed - BigInt(notPassingMs) * scale

  // Round only the final millisecond values, after subtraction and comparison.
  const milliseconds = (value: bigint) => Number(`${value}e-${places}`)
  return {
    targetPercent, actualPercent: uptimePercent,
    met: observedMs ? remaining >= 0n : null,
    denominatorMs: observedMs,
    allowedNotPassingMs: milliseconds(allowed),
    remainingBudgetMs: milliseconds(remaining),
  }
}

export async function monitorReport(env: CredentialEnvironment, id: string, params: URLSearchParams | ReportPeriod, now = Date.now()) {
  const period = await configuredPeriod(env, params, now)
  const options = latencyOptions(params instanceof URLSearchParams ? params : new URLSearchParams())
  const filter=credentialMonitorFilter(env)
  const monitor = await env.DB.prepare(`SELECT id,revision,definition FROM monitors WHERE id=? AND ${filter.sql}`).bind(id,...filter.params)
    .first<{ id: string; revision: number; definition: string }>()
  if (!monitor) return null
  const { availability: nativeAvailability, longestUnknown, latency } = await periodEvidence(env.DB, id, period, options)
  const allIncidents = await periodIncidents(env.DB, id, period, now)
  const slow = await periodSlow(env.DB, id, period)
  const flowProfiles = await periodFlowProfiles(env.DB, id, period, options)
  const rootCauseFilter=params instanceof URLSearchParams?params.get('rootCause'):null
  const incidents=rootCauseFilter?allIncidents.filter(incident=>incident.rootCause.categoryId===rootCauseFilter):allIncidents
  const rootCauseGroups=Object.values(incidents.reduce((groups:Record<string,{categoryId:string|null;categoryLabel:string;count:number;durationInPeriodMs:number}>,incident)=>{
   const key=incident.rootCause.categoryId??'';const group=groups[key]??={categoryId:incident.rootCause.categoryId,categoryLabel:incident.rootCause.categoryLabel??'Not categorized',count:0,durationInPeriodMs:0};group.count++;group.durationInPeriodMs+=incident.durationInPeriodMs;return groups
  },Object.create(null)))
  const jobRuns=JSON.parse(monitor.definition).type==='heartbeat'?await heartbeatRuns(env,id,{from:period.from,to:period.to,limit:10000}):null
  if(jobRuns?.nextCursor)throw Error('Heartbeat report exceeds 10,000 run records; choose a shorter period')
  const sourceHistory=await sourceSegments(env,id,period)
  const selection=params instanceof URLSearchParams?readSource(params):null
  const selected=selectAvailability(nativeAvailability,sourceHistory,selection,period),availability=selected.availability
  const nativeIncidentSummary={count:incidents.length,durationInPeriodMs:incidents.reduce((total,incident)=>total+incident.durationInPeriodMs,0)}
  return {
    schemaVersion: 1, generatedAt: now,
    monitor: { id: monitor.id, name: String(JSON.parse(monitor.definition).name), revision: monitor.revision },
    period,
    denominatorPolicy: selected.selection?`${selected.selection.label}: ${sourceHistory!.policy}`:'Healthy time as a share of observed scheduled time (healthy + not passing). Unknown, paused and maintenance time are excluded from the uptime and SLA denominator and shown separately.',
    availability,
    // Selected sources (including the post-cutover segment) have their own bounds.
    ...(!selected.selection ? {longestUnknown} : {}),
    sla: reportSla(availability, period.slaTargetPercent),
    latency, slow, incidents, rootCauseFilter, rootCauseGroups,
    ...(sourceHistory?{sourceHistory,figureSource:figureSource(sourceHistory,selection,period.timeZone)}:{}),
    ...(selected.selection?{sourceSelection:selected.selection,nativeAvailability,nativeIncidentSummary}:{}),
    ...(flowProfiles.length?{flowProfiles}:{}),
    ...(jobRuns?{jobRuns:jobRuns.runs}:{}),
    incidentSummary:selectIncidentSummary(incidents,sourceHistory,selection,period),
  }
}

export type MonitorReport = NonNullable<Awaited<ReturnType<typeof monitorReport>>>
