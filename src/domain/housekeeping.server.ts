import {recordCronRun} from './cron-run.server.ts'
import {expireCheckLeases,expireCheckClaims} from './hosted-lease.server.ts'
import {cleanupPublicRateLimits} from './public-rate-limits.server.ts'
import {retentionParts} from './maintenance.server.ts'
import {closeLeftOpen} from './incident-work/definition-timeline.server.ts'
import {releaseHeldRequests} from './pingdom-move/held-requests.ts'
import {classifyStorage} from './storage-error.ts'
import {cronErrorClass,type CronTrace} from './cron-telemetry.server.ts'
import {clearHousekeepingStatus,recordHousekeepingFailures,type HousekeepingFailure} from './housekeeping-status.ts'

type Part=[name:string,statements:D1PreparedStatement[]];

// The scheduled run's clean-up, after its checks and alerts. Neither needs it: finding due monitors ignores a lapsed lease,
// and each claim settles its own monitor's lapsed one. A healthy run costs one D1 call. If any statement is refused, the
// whole batch rolls back, so each part then runs alone and only the failing ones are left undone.
// `admission` guards every transaction. A failure is returned, never thrown, so it cannot replace the error of the run itself.
export async function runHousekeeping(db:D1Database,scheduledAt:number,now:number,admission:()=>D1PreparedStatement[],trace?:CronTrace):Promise<HousekeepingFailure[]>{
 const pausedIncidents=closeLeftOpen(db,scheduledAt,now),heldRequests=releaseHeldRequests(db,scheduledAt,now),parts:Part[]=[
  ['cronRun',[recordCronRun(db,now)]],
  ['checkLeases',[expireCheckLeases(db,now)]],
  ['checkClaims',expireCheckClaims(db,now)],
  ['publicRateLimits',cleanupPublicRateLimits(db,now)],
  ...Object.entries(retentionParts(db,now)),
  ...(pausedIncidents.length?[['pausedIncidents',pausedIncidents] as Part]:[]),
  ...(heldRequests.length?[['heldRequests',heldRequests] as Part]:[]),
 ];
 const run=async(selected:Part[])=>{
  const guard=admission(),results=await db.batch([...guard,...selected.flatMap(([,statements])=>statements)]);
  let index=guard.length;
  for(const [part,statements] of selected){
   if(trace&&part==='checkLeases')trace.counts.expiredSlotLeases=results[index].meta.changes;
   if(trace&&part==='checkClaims')trace.counts.expiredHostedClaims=results[index].meta.changes;
   index+=statements.length;
  }
 };
 const attempt=async(operation:()=>Promise<unknown>)=>{
  try{await operation();return null}
  catch(error){
   // Without owner admission nothing may be written, the record included.
   if(classifyStorage(error)?.class==='guard_conflict')throw error;
   return cronErrorClass(error);
  }
 };
 try{
  if(!await attempt(()=>run([...parts,['status',[clearHousekeepingStatus(db)]]])))return [];
  const failures:HousekeepingFailure[]=[];
  for(const part of parts){
   const errorClass=await attempt(()=>run([part]));
   if(errorClass)failures.push({part:part[0],errorClass});
  }
  const status=failures.length?recordHousekeepingFailures(db,now,failures):clearHousekeepingStatus(db);
  const errorClass=await attempt(()=>db.batch([...admission(),status]));
  if(errorClass)failures.push({part:'status',errorClass});
  return failures;
 }catch{return [{part:'all',errorClass:'worker_not_admitted'}]}
}
