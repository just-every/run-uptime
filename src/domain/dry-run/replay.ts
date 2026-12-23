import {foldAttempts,projectAttempts,type ProjectionCheckpoint} from '../attempt-projection.ts'
import {incidentTransition} from '../incident-transition.ts'
import {ReportInputError} from '../reports/period.ts'
import {union,type Span} from '../source-history/segments.server.ts'
// @ts-ignore Shared maintenance calendar.
import {activeMaintenance} from '../planned-maintenance.mjs'

/** One check decided by the live rules: when it ran, what the locations agreed on, and whether maintenance held alerts. */
export type Decision={at:number;candidate:string;maintenance:boolean}
export type Incident={startedAt:number;endedAt:number|null}
/** What one request may still replay or look up. */
export type Budget={checks:number;lookups:number}

const grid=(at:number,interval:number)=>Math.ceil(at/interval)*interval
/** The first check at or after `from` that a planned pause does not stop. */
function nextCheck(definition:any,from:number){
 let due=grid(from,definition.intervalMs)
 for(let pause=activeMaintenance(definition,due);pause?.mode==='pause';pause=activeMaintenance(definition,due))due=grid(pause.endsAt,definition.intervalMs)
 return due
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
export function replay(definition:any,outages:Span[],budget:Budget){
 const spans=union(outages),down=(at:number)=>spans.some(([from,to])=>at>=from&&at<to)
 const incidents:Incident[]=[],decisions:Decision[]=[]
 let checkpoint:ProjectionCheckpoint={state:{},last:[]},open:Incident|null=null,due=0
 for(const [from,to] of spans){
  for(due=nextCheck(definition,Math.max(due,from));;due=nextCheck(definition,due)){
   if(--budget.checks<0)throw new ReportInputError('This dry run needs more checks than one call can replay. Choose a shorter period.','period_too_long')
   const slot={id:`dry-run:${due}`,due_at:due},rows=attempts(definition,slot.id,due,down)
   const now=Math.max(...rows.map((row:any)=>row.received_at))
   const state=projectAttempts(definition,[slot],rows,now,checkpoint)
   checkpoint=foldAttempts(definition,[slot],rows,checkpoint)
   const change=incidentTransition(definition,state,open?'open':null)
   if(change==='open'){open={startedAt:now,endedAt:null};incidents.push(open)}
   if(change==='close'){open!.endedAt=now;open=null}
   decisions.push({at:due,candidate:state.candidate,maintenance:state.maintenance})
   const failing=down(due),confirmed=checkpoint.state.confirmedFailure
   due+=definition.intervalMs
   if(!failing&&!open&&!confirmed)break
   const settled=failing?open||confirmed||state.candidate!=='Failing':state.maintenance&&checkpoint.state.recoveryStreak>=definition.recoverSlots
   if(settled){
    const until=[...(failing?[spans.find(([a,b])=>due-definition.intervalMs>=a&&due-definition.intervalMs<b)![1]]:[]),...(state.maintenance?[activeMaintenance(definition,now)!.endsAt]:[])]
    due=Math.max(due,Math.min(...until))
   }
  }
 }
 return {incidents,decisions,firstCheck:(at:number)=>nextCheck(definition,at)}
}
