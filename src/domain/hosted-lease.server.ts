// The partial lease index covers only running slots, even after a monitor's
// hosted pointer moves to a newer check or its revision changes.
export function expireCheckLeases(db:D1Database,now:number){
 return db.prepare("UPDATE slots INDEXED BY slots_running_lease SET status='interrupted' WHERE status='running' AND lease_until<=?").bind(now)
}

// A Worker check that never returned leaves only its claim on the monitor.
// Its slot is recorded as interrupted, with the claim's delivery envelope,
// once the acceptance window has passed. ?1 is the clock; `scope` narrows the monitors.
const abandoned="hosted_claim IS NOT NULL AND json_extract(hosted_claim,'$.leaseUntil')<=?1";
export function interruptedClaimSlots(db:D1Database,now:number,monitorId?:string){
 return db.prepare(`INSERT OR IGNORE INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,hosted)
  SELECT json_extract(hosted_claim,'$.id'),id,json_extract(hosted_claim,'$.revision'),json_extract(hosted_claim,'$.dueAt'),'interrupted',
   COALESCE((SELECT r.definition FROM revisions r WHERE r.monitor_id=monitors.id AND r.revision=json_extract(monitors.hosted_claim,'$.revision')),definition),
   '',json_extract(hosted_claim,'$.leaseUntil'),json_extract(hosted_claim,'$.missedCount'),json_extract(hosted_claim,'$.hosted')
  FROM monitors WHERE ${abandoned}${monitorId===undefined?'':' AND id=?2'}`).bind(now,...(monitorId===undefined?[]:[monitorId]))
}
// Closing a claim into its interrupted slot changes the monitor's evidence, so it advances the hosted generation like any hosted
// write: a detail or overview validator issued while the claim was open (overview-etag.server.ts) no longer matches.
const closeClaim=`UPDATE monitors SET hosted_claim=NULL,hosted_generation=hosted_generation+1 WHERE ${abandoned}`;
// A Worker check whose result comes back after its claim's acceptance window is refused (attempts.server.ts). Until a result writes
// it, the claim has no slot, so the monitor would still read its older result; the refused result closes its claim at once instead,
// as the next run's cleanup would, so the check reads as missing evidence (Unknown) now. A runner's slot needs no such step: once its
// lease has passed it already reads as missing.
export function closeExpiredClaim(db:D1Database,now:number,monitorId:string){
 return [
  interruptedClaimSlots(db,now,monitorId),
  db.prepare(`${closeClaim} AND id=?2`).bind(now,monitorId),
 ]
}
export function expireCheckClaims(db:D1Database,now:number){
 return [
  interruptedClaimSlots(db,now),
  db.prepare(closeClaim).bind(now),
 ]
}
