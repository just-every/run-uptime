import {duration,type Outcome} from './report.ts'
import {nextCheck,type Budget} from './replay.ts'
import {ReportInputError} from '../reports/period.ts'
// @ts-ignore Shared maintenance calendar.
import {activeMaintenance} from '../planned-maintenance.mjs'
// @ts-ignore Shared bounded slow evaluation.
import {slowEvaluation} from '../slow-evaluation.mjs'

/** What an old check can have counted as an outage. Services count more as down than an address that does not answer. */
export const FAILURES=['no_answer','slow','content','journey'] as const
export type Failure=typeof FAILURES[number]
export const failureWords:Record<Failure,string>={no_answer:'it did not answer',slow:'it was only slow',content:'only its text was wrong',journey:'only a step of the journey failed'}
/** What the old check would have counted, as far as it is known. */
export type Failed={failures:Failure[];slowerThanMs:number|null;expected:string|null}

const silent=(why:string):Outcome=>({basis:'replay',seen:false,incidentAt:null,alertAt:null,endedAt:null,today:false,covered:false,why,better:'old'})
const unsure=(why:string):Outcome=>({...silent(why),better:null,unsure:true})

/** What such a failure is to this check: an outage like any other, a slow answer to judge by its slow rule, or an answer already. */
export function met(definition:any,failure:Failure,{slowerThanMs,expected}:Failed):'outage'|'slow'|Outcome{
 if(failure==='no_answer')return 'outage'
 const {type,assertions={},slow,timeoutMs}=definition,steps=['flow','api','pagespeed'].includes(type)
 if(failure==='journey')return steps?unsure('the old journey and this check do not take the same steps'):silent('this check asks for one address and does not go through the journey')
 if(failure==='content'){
  if(expected!==null&&assertions.bodyIncludes===expected)return 'outage'
  if(steps||['bodyIncludes','bodyExcludes','bodyRegex','json','header'].some(rule=>assertions[rule]!==undefined))return unsure('this check has a content rule of its own, and it is not known what the page said')
  return silent('this check does not look at what the page says')
 }
 const limit=Math.min(timeoutMs,assertions.latencyMs??Infinity)
 if(slowerThanMs!==null&&slowerThanMs>=limit)return 'outage'
 if(assertions.latencyMs!==undefined)return unsure(`this check fails above ${duration(limit)}, and how slowly the address answered is not known`)
 if(!slow)return silent(`this check has no rule for slow answers, only its timeout of ${duration(timeoutMs)}`)
 if(slowerThanMs===null||slowerThanMs<slow.thresholdMs)return unsure(`this check calls an answer slow above ${duration(slow.thresholdMs)}, and how slowly the address answered is not known`)
 return 'slow'
}

/** When the live slow rule opens and closes a slow notice for an address that answers fast until `from` and slowly until `to`.
 * Null when it does not open one. */
export function slowNotice(definition:any,timing:number,from:number,to:number,budget:Budget):{startedAt:number;endedAt:number}|null{
 const {slow,probes,intervalMs}=definition,first=nextCheck(definition,timing,from)
 const slots=Array.from({length:slow.slots-1},(_,i)=>({id:-1-i,due_at:first-(i+1)*intervalMs,manual:0,missed_count:0}))
 const answer=(id:number,durationMs:number)=>probes.map((probe:string)=>({slot_id:id,probe,attempt:0,evidence:{attempt:0,outcome:'pass',durationMs}}))
 let answers=slots.flatMap(slot=>answer(slot.id,0))
 for(let due=first,id=1;due<to;due=nextCheck(definition,timing,due+1),id++){
  if((budget.checks-=slow.slots)<0)throw new ReportInputError('This dry run needs more checks than one call can replay. Choose a shorter period.','period_too_long')
  slots.unshift({id,due_at:due,manual:0,missed_count:0});slots.length=Math.min(slots.length,slow.slots)
  answers=[...answer(id,slow.thresholdMs+1),...answers].slice(0,slow.slots*probes.length)
  // A check inside planned maintenance opens no notice.
  if(activeMaintenance(definition,due))continue
  if(slowEvaluation(definition,slots,answers,due)?.slow)return {startedAt:due,endedAt:Math.max(due,nextCheck(definition,timing,to))}
 }
 return null
}
