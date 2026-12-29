import {durationStatistics,type LatencySample} from '../availability-rollup.ts'
import type {latencyChecks} from './latency-checks.server.ts'
import {ReportInputError,type ReportPeriod} from './period.ts'

export const buckets = { raw: 0, '1m': 60000, '5m': 300000, '1h': 3600000, '1d': 86400000 }
export const REPORT_POINT_LIMIT = 10000
export type LatencyBucket = keyof typeof buckets
export type LatencyOptions = { bucket: LatencyBucket; location: string; checks?: boolean }
export type LatencyStatistics = {
  count: number
  minMs: number | null
  meanMs: number | null
  p50Ms: number | null
  p95Ms: number | null
  p99Ms: number | null
  maxMs: number | null
}

// A bucket (or the whole selection) can cross assignment changes.
function locationLabel(samples: LatencySample[], location: string) {
  if (location === 'all' || !samples.length) return
  const label = samples[0].locationLabel
  return samples.every(sample => sample.locationLabel === label) ? label : undefined
}

// Nearest-rank percentiles over every counted final result of the period, never over a page or averages of averages.
// A raw point is one sample; a bucketed point holds the samples completed in its UTC-aligned bucket.
export async function latencySeries(samples: LatencySample[], period: ReportPeriod, options: LatencyOptions,
  readChecks?: (chosen: LatencySample[]) => ReturnType<typeof latencyChecks>) {
  const width = buckets[options.bucket]
  const chosen = samples.filter(sample => options.location === 'all' || sample.probe === options.location)
  const points = new Map<string, LatencySample[]>()
  for (const sample of chosen) {
    const key = width === 0 ? JSON.stringify([sample.slot, sample.probe]) : String(Math.trunc(sample.at / width) * width)
    const point = points.get(key)
    if (point) point.push(sample); else points.set(key, [sample])
  }
  if (points.size > REPORT_POINT_LIMIT) throw new ReportInputError(
    `This request produces more than ${REPORT_POINT_LIMIT} response-time points; choose a shorter period or a larger bucket`, 'too_many_points')
  // Resolve only the selected probes, after enforcing the existing point bound.
  const checks = await readChecks?.(chosen)
  const series = [...points].map(([key, point]) => {
    const times = point.map(sample => sample.at)
    const location = width === 0 ? point[0].probe : options.location
    return { key, at: width === 0 ? Math.min(...times) : Number(key), to: width === 0 ? Math.max(...times) : Math.min(period.to, Number(key) + width),
      check: width === 0 ? checks?.check(point[0]) : undefined,
      results: width === 0 ? undefined : checks?.summary(point),
      location, locationLabel: locationLabel(point, location), ...durationStatistics(point.map(sample => sample.duration)) }
  }).sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return {
    period, bucket: options.bucket, location: options.location, bucketAlignment: 'UTC' as const, percentileMethod: 'nearest-rank' as const,
    locationLabel: locationLabel(chosen, options.location),
    samplePolicy: 'A probe ID can span locations. A name appears only when the samples share a recorded location label. Final result per selected check from complete valid scheduled slots; retries do not add samples; manual, incomplete, runner-error, paused and maintenance results are excluded.',
    availableLocations: [...new Set(samples.map(sample => sample.probe))].sort(),
    results: checks?.summary(chosen),
    statistics: durationStatistics(chosen.map(sample => sample.duration)),
    series: series.map(({ key: _key, ...point }) => point),
  }
}
