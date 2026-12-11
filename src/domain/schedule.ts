// Scheduled cadence and acceptance bounds shared by claiming and availability.
type AcceptanceDefinition = { probes: string[]; retries: number; timeoutMs: number; assignments?: Record<string,{canaryUrl?:string|null}> }
export const CRON_MINUTE = 60_000

/** The acceptance window covers selected attempts and configured canaries plus a fixed margin. */
export function acceptanceMs(definition: AcceptanceDefinition): number {
  return Math.max(30000, definition.probes.length * (definition.retries + 1) * definition.timeoutMs + definition.probes.filter(p=>definition.assignments?.[p]?.canaryUrl).length*definition.timeoutMs + 10000)
}

/** Whole intervals that passed between the due time and the claim, without catch-up slots. */
export function missedSlots(dueAt: number, now: number, intervalMs: number): number {
  return Math.max(0, Math.floor((now - dueAt) / intervalMs))
}

/** The next due time stays on the revision's interval grid and is always later than the claim. */
export function nextDueAfter(dueAt: number, now: number, intervalMs: number): number {
  return dueAt + (missedSlots(dueAt, now, intervalMs) + 1) * intervalMs
}

// A late console kick that fills a dropped tick leaves the next check one grid point
// later if it would otherwise land less than half an interval after the kick.
export function hostedMinuteNextDue(nearestNext:number,now:number,intervalMs:number,isCron:boolean){
 const next=!isCron&&nearestNext-now<intervalMs/2?nearestNext+intervalMs:nearestNext;
 return Math.ceil(next/CRON_MINUTE)*CRON_MINUTE;
}

// Only a one-minute hosted Cron can select the current minute after a missed
// boundary. The first slot can be off grid, at the monitor's creation time.
export function hostedCronDue(dueAt:number,through:number){
 const firstGridDue=hostedMinuteNextDue(dueAt+CRON_MINUTE,through,CRON_MINUTE,true);
 return through<firstGridDue?dueAt:Math.floor(through/CRON_MINUTE)*CRON_MINUTE;
}
