import {readSource} from '../source-history/read-selection.ts'
import {sourceLatency} from '../source-history/latency.ts'
import {sourceResponseTimes} from '../source-history/response-times.server.ts'
import {credentialMonitorFilter,type CredentialEnvironment} from '../api-keys/model.server.ts'
import {configuredPeriod} from './configured-period.server.ts'
import {periodEvidence} from './evidence.server.ts'
import {buckets,type LatencyBucket,type LatencyOptions} from './latency-series.ts'
import { ReportInputError, type ReportPeriod } from './period.ts'

export {REPORT_POINT_LIMIT,type LatencyBucket,type LatencyOptions,type LatencyStatistics} from './latency-series.ts'

export function latencyOptions(params: URLSearchParams): LatencyOptions {
  for (const key of ['bucket', 'location']) {
    if (params.getAll(key).length > 1) throw new ReportInputError(`Specify ${key} only once`)
  }
  const bucket = params.get('bucket') ?? '5m'
  if (!Object.hasOwn(buckets, bucket)) throw new ReportInputError('bucket must be raw, 1m, 5m, 1h or 1d')
  const location = params.get('location') ?? 'all'
  if (!location || location.length > 100) throw new ReportInputError('location must be all or a configured check identifier')
  return { bucket: bucket as LatencyBucket, location, ...(params.get('checks') === '1' ? { checks: true } : {}) }
}

export async function monitorLatency(env: CredentialEnvironment, id: string, params: URLSearchParams | ReportPeriod, now = Date.now()) {
  const selection=params instanceof URLSearchParams?readSource(params,'response times'):null
  const period = await configuredPeriod(env, params, now)
  if (period.to - period.from > 90 * 86400000) throw new ReportInputError('Response-time ranges cannot exceed 90 days', 'range_too_long')
  const options = params instanceof URLSearchParams ? latencyOptions(params) : latencyOptions(new URLSearchParams())
  if (selection === 'UptimeRobot' && options.checks) throw new ReportInputError(
    'Source “UptimeRobot” has no native Uptime check results. Omit checks=1 to read imported response times.', 'source_unavailable')
  const filter=credentialMonitorFilter(env)
  const exists = await env.DB.prepare(`SELECT id FROM monitors WHERE id=? AND ${filter.sql}`).bind(id,...filter.params).first()
  if(!exists)return null
  const [{latency:native},sourceSamples]=await Promise.all([periodEvidence(env.DB,id,period,options),sourceResponseTimes(env.DB,id,period)])
  if(selection==='UptimeRobot')return sourceLatency(sourceSamples,period,options)
  return sourceSamples.length?{...native,sourceSamples}:native
}
