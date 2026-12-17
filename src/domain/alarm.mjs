// MONITOR-ALARM: an optional combined alarm for a monitor, "at least N failed scheduled runs in EACH of M consecutive periods", the
// shape a canary alarm usually has. One scheduled run is one outcome: it counts once however many probes, steps, retries or
// time budgets it had, and only when it would be Failing under the monitor's ordinary failure agreement. A manual check never
// counts, a slow-but-passing run is not a failure, and a run with missing or partial evidence is neither a failure nor a pass, so
// it can neither open nor close an incident. Recovery is unchanged: `recoverSlots` complete, healthy scheduled runs.
// Periods are clock-aligned, the way a canary alarm reads them: period k covers [k * periodMs, (k + 1) * periodMs) of the Unix clock,
// and the alarm reads the M periods ending at the newest scheduled run's period (that one included, as far as it has gone).
// A monitor without an alarm keeps its consecutive-run confirmation.
export const ALARM_LIMITS = Object.freeze({maxFailures: 10, maxPeriods: 6, minPeriodMs: 5000, maxPeriodMs: 3600000, maxKept: 96});

/** The alarm as saved: {failures, periods, periodMs}. The monitor must run often enough for a period to hold that many runs. */
export function validateAlarm(input, intervalMs) {
  const keys = ['failures', 'periods', 'periodMs'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !keys.includes(k)) || keys.some(k => !Number.isInteger(input[k]))) throw Error('An alarm is failures, periods and periodMs, all whole numbers');
  const {failures, periods, periodMs} = input;
  if (failures < 1 || failures > ALARM_LIMITS.maxFailures) throw Error(`Alarm failures is 1 to ${ALARM_LIMITS.maxFailures} failed runs in each period`);
  if (periods < 1 || periods > ALARM_LIMITS.maxPeriods) throw Error(`Alarm periods is 1 to ${ALARM_LIMITS.maxPeriods} consecutive periods`);
  if (periodMs < ALARM_LIMITS.minPeriodMs || periodMs > ALARM_LIMITS.maxPeriodMs) throw Error(`Alarm periodMs is ${ALARM_LIMITS.minPeriodMs} to ${ALARM_LIMITS.maxPeriodMs} milliseconds`);
  const fits = Math.ceil(periodMs / intervalMs);
  if (fits < failures) throw Error(`A ${periodMs / 1000} s period holds at most ${fits} run${fits === 1 ? '' : 's'} of this monitor (one every ${intervalMs / 1000} s), so ${failures} failures in it can never happen. Check more often or lower the failures`);
  const kept = periods * fits;
  if (kept > ALARM_LIMITS.maxKept) throw Error(`${periods} periods of ${periodMs / 1000} s hold up to ${kept} runs of this monitor (one every ${intervalMs / 1000} s), more than the ${ALARM_LIMITS.maxKept} runs the alarm can keep, so it could never fire. Use fewer or shorter periods, or check less often`);
  return {failures, periods, periodMs};
}

/** What one scheduled run adds to the record: 'F' counts, 'H' is a complete healthy run, 'O' (degraded, missing or partial) neither. */
export const runCode = candidate => candidate === 'Failing' ? 'F' : candidate === 'Healthy' ? 'H' : 'O';

const bucketOf = (at, alarm) => Math.floor(at / alarm.periodMs);

/** Failed runs in each clock-aligned period, newest period first (the newest run's period, then the ones before), and whether every period reaches the alarm's count. `recent` is [[at, code], ...]. */
export function alarmWindows(alarm, recent, anchor) {
  const counts = Array.from({length: alarm.periods}, () => 0), newest = bucketOf(anchor, alarm);
  for (const [at, code] of recent) {
    if (code !== 'F' || at > anchor) continue;
    const k = newest - bucketOf(at, alarm);
    if (k < alarm.periods) counts[k]++;
  }
  return {counts, met: counts.every(n => n >= alarm.failures)};
}

/** The record after one more scheduled run, kept only as far back as the alarm can look. */
export function recordRun(alarm, recent, at, code) {
  const from = (bucketOf(at, alarm) - alarm.periods + 1) * alarm.periodMs;
  return [...recent, [at, code]].filter(([t]) => t >= from).slice(-ALARM_LIMITS.maxKept);
}

export const describeAlarm = alarm => `at least ${alarm.failures} failed scheduled run${alarm.failures === 1 ? '' : 's'} in each of ${alarm.periods} consecutive ${alarm.periodMs / 1000} s period${alarm.periods === 1 ? '' : 's'}`;
