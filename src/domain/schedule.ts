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

// The first slot can be off grid, at creation time. Follow its first grid
// boundary without letting the provider's delivery offset skip a minute.
export function hostedMinuteClaim(oldDue:number,through:number){
 const firstGridDue=Math.ceil((oldDue+CRON_MINUTE)/CRON_MINUTE)*CRON_MINUTE;
 if(through<firstGridDue)return {dueAt:oldDue,nextDue:firstGridDue,missedCount:0};
 const dueAt=Math.floor(through/CRON_MINUTE)*CRON_MINUTE;
 return {dueAt,nextDue:dueAt+CRON_MINUTE,missedCount:1+(dueAt-firstGridDue)/CRON_MINUTE};
}
