import {foldAttempts,projectAttempts,type ProjectionCheckpoint} from '../attempt-projection.ts'
import {HOSTED_RUNNER_ID,usesHostedMinuteGrid} from '../hosted-runner.ts'
import {incidentTransition} from '../incident-transition.ts'
import {ReportInputError} from '../reports/period.ts'
import {CRON_MINUTE,nextDueAfter} from '../schedule.ts'
import {union,type Span} from '../source-history/segments.server.ts'
// @ts-ignore Shared maintenance calendar.
import {activeMaintenance} from '../planned-maintenance.mjs'

/** One check decided by the live rules: when it ran, what the locations agreed on, and whether maintenance held alerts. */
export type Decision={at:number;candidate:string;maintenance:boolean}
export type Incident={startedAt:number;endedAt:number|null}
/** What one request may still replay. */
export type Budget={checks:number}

/** Most minutes of a check's interval to try. A longer interval is tried at evenly spaced ones. */
const TIMINGS=12
const minuteFrom=(at:number)=>Math.ceil(at/CRON_MINUTE)*CRON_MINUTE

/** Where in its interval a check can fall, first where its saved schedule has it now. A check keeps the rhythm of the
 * moment it was switched on, so an old outage could have met any of them. */
export function timings(definition:any,nextDue:number){
 const {intervalMs}=definition,hosted=usesHostedMinuteGrid(definition,HOSTED_RUNNER_ID)
 const own=hosted?minuteFrom(nextDue):nextDue,count=hosted?intervalMs/CRON_MINUTE:5,stride=Math.ceil(count/TIMINGS)
 return Array.from({length:Math.ceil(count/stride)},(_,i)=>(own+Math.round(i*stride*intervalMs/count))%intervalMs)
}

/** The first check at or after `from`. The live schedule runs a check that a planned pause held back as soon as the pause
 * ends, and then returns to its rhythm. */
export function nextCheck(definition:any,timing:number,from:number){
 let at=nextDueAfter(timing,from-1,definition.intervalMs)
 for(let pause=activeMaintenance(definition,at);pause?.mode==='pause';pause=activeMaintenance(definition,at))at=minuteFrom(pause.endsAt)
 return at
}

/** What each location would have sent for the check due at `due`: every attempt fails after its full timeout while the
 * address is down, and the first attempt after it is back passes. The external check passes throughout. */
function attempts(definition:any,slotId:string,due:number,down:(at:number)=>boolean){
 return definition.probes.flatMap((probe:string)=>{
  const rows=[],watched=Boolean(definition.assignments?.[probe]?.canaryUrl)
  for(let attempt=0,at=due;attempt<=definition.retries;attempt++){
   const failed=down(at),completedAt=failed?at+definition.timeoutMs:at
   rows.push({slot_id:slotId,probe,attempt,received_at:completedAt,evidence:{id:`${slotId}:${probe}:${attempt}`,probe,attempt,startedAt:at,completedAt,
    outcome:failed?'target_failure':'pass',checks:[],...(watched?{canary:{outcome:'pass',completedAt:at}}:{})}})
   if(!failed)break
   at=completedAt
  }
  return rows
 })
}

/** Runs one monitor's schedule over the times its address was down. Its saved definition, the live evidence fold and the
 * live incident rule decide every check; nothing here has a rule of its own. Checks whose answer cannot differ from the
 * one before (an incident already open, or a failure the locations cannot agree on) are passed over, up to the end of
 * the outage or of the maintenance. */
export function replay(definition:any,timing:number,outages:Span[],budget:Budget){
 const spans=union(outages),down=(at:number)=>spans.some(([from,to])=>at>=from&&at<to)
 const incidents:Incident[]=[],decisions:Decision[]=[]
 let checkpoint:ProjectionCheckpoint={state:{},last:[]},open:Incident|null=null,due=0
 for(const [from,to] of spans){
  for(due=nextCheck(definition,timing,Math.max(due,from));;due=nextCheck(definition,timing,due)){
   if(--budget.checks<0)throw new ReportInputError('This dry run needs more checks than one call can replay. Choose a shorter period.','period_too_long')
   const at=due,slot={id:`dry-run:${at}`,due_at:at},rows=attempts(definition,slot.id,at,down)
   const now=Math.max(...rows.map((row:any)=>row.received_at))
   const state=projectAttempts(definition,[slot],rows,now,checkpoint)
   checkpoint=foldAttempts(definition,[slot],rows,checkpoint)
   const change=incidentTransition(definition,state,open?'open':null)
   if(change==='open'){open={startedAt:now,endedAt:null};incidents.push(open)}
   if(change==='close'){open!.endedAt=now;open=null}
   decisions.push({at,candidate:state.candidate,maintenance:state.maintenance})
   const failing=down(at),confirmed=checkpoint.state.confirmedFailure
   due=at+1
   if(!failing&&!open&&!confirmed)break
   const settled=failing?open||confirmed||state.candidate!=='Failing':state.maintenance&&checkpoint.state.recoveryStreak>=definition.recoverSlots
   if(settled){
    const until=[...(failing?[spans.find(([a,b])=>at>=a&&at<b)![1]]:[]),...(state.maintenance?[activeMaintenance(definition,now)!.endsAt]:[])]
    due=Math.max(due,Math.min(...until))
   }
  }
 }
 /** Whether the last check before `at` failed, or null when a pause left none in the last interval. */
 const lastFailed=(at:number)=>{const due=nextCheck(definition,timing,at-definition.intervalMs);return due<at?down(due):null}
 return {incidents,decisions,firstCheck:(at:number)=>nextCheck(definition,timing,at),lastFailed}
}
