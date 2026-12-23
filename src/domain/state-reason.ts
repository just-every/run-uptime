// Why a monitor is not Healthy, for a reader who sees states but not the evidence behind them. It names configured checks by
// their probe ID and gives statuses and transport errors only: never an address, an expected value or a response body.
type Check={outcome:string;status?:number|null;completedAt:number;checks?:{assertion?:string;pass:boolean;reason?:string}[]}
type Observation=Check&{probe:string;retryComplete?:boolean;canary?:Check|null}
export type ExternalCheck={state:'passed'|'failed'|'stale'|'missing';status:number|null;reason:string|null;completedAt:number|null}

const failed=(check:Check)=>check.checks?.filter(row=>!row.pass)??[]
const transport=(check:Check)=>failed(check).map(row=>row.reason).filter(Boolean).join('; ').slice(0,300)
const iso=(at:number)=>new Date(at).toISOString()

/** The outside address a location tries first. It carries no assertion of the monitor's, so its own diagnostics are safe to repeat. */
export function externalCheckResult(canary:Check|null|undefined,freshnessMs?:number,now=0):ExternalCheck{
 if(!canary)return {state:'missing',status:null,reason:null,completedAt:null}
 const stale=freshnessMs!==undefined&&now-canary.completedAt>freshnessMs
 return {state:canary.outcome!=='pass'?'failed':stale?'stale':'passed',status:canary.status??null,
  reason:canary.outcome==='pass'?null:transport(canary)||null,completedAt:canary.completedAt}
}

// Which part of the certificate failed, without its names or dates.
const CERTIFICATE:Record<string,string>={trust:'the certificate is not trusted',hostname:'the certificate does not cover this host name',validity:'the certificate has expired or is not valid yet'}
// What the deadline decided about the job, without the output the job sent along.
const jobResult=(said:string)=>said.replace(/^(Job reported failure(?: \(exit code \d+\))?).*$/s,'$1')
/** The same words for a confirmed failure, of which only the first failed part and its text are kept. */
export const partResult=(assertion:string|null,said:string|null)=>assertion==='heartbeat'&&said?jobResult(said):CERTIFICATE[assertion??'']??(assertion==='refused'?'the connection was refused':null)
function targetResult(type:string,check:Check){
 if(failed(check).some(row=>row.assertion==='timeout'))return 'no answer before the timeout'
 if(type==='tls'){const rows=failed(check).map(row=>CERTIFICATE[row.assertion??'']).filter(Boolean);if(rows.length)return rows.join('; ')}
 if(type==='heartbeat'){const said=jobResult(transport(check));if(said)return said}
 if(!['http','keyword'].includes(type))return failed(check).some(row=>row.assertion==='refused')?'the connection was refused':'it did not pass its checks'
 if(check.status)return check.status<400?`HTTP ${check.status}, but the answer did not pass its checks`:`HTTP ${check.status}`
 // Without an HTTP answer nothing was compared, so only connection errors are left.
 return transport(check)||'no answer'
}

function locationReason(definition:any,probe:string,observation:Observation|undefined,external:ExternalCheck|null,now:number){
 const reasons:string[]=[]
 if(!observation)reasons.push(`${probe} has no result yet for its latest check.`)
 else if(definition.type==='heartbeat'&&transport(observation).startsWith('Waiting for'))reasons.push(`${probe}: ${transport(observation)}.`)
 else if(['runner_error','interrupted'].includes(observation.outcome))reasons.push(`${probe} could not finish the check, so it says nothing about the target.`)
 else{
  const last=observation.outcome==='pass'?'a pass':targetResult(definition.type,observation)
  // Nothing in an old result explains the present, so say only that it is old.
  if(now-observation.completedAt>definition.freshnessMs)return [`${probe} has sent no result since ${iso(observation.completedAt)}, more than ${definition.freshnessMs/1000} s ago. Its last was ${last}.`]
  if(observation.outcome!=='pass')reasons.push(`${probe}: ${last}.`)
  if(observation.retryComplete===false)reasons.push(`${probe} has not reported all its retries.`)
  if(external&&external.state!=='passed'){
   const result=external.state==='failed'?`failed${external.reason||external.status?` (${external.reason??`HTTP ${external.status}`})`:''}`:external.state==='stale'?'has no recent pass':'has no result'
   reasons.push(`The external check from ${probe} ${result}, so this location cannot tell the target's state from its own network's.`)
  }
 }
 return reasons
}

/** `projection` is what policy-evaluation decided and `observations` the results it was shown. Healthy needs no reason. */
export function stateReason(definition:any,state:string,projection:any,observations:Observation[],now:number){
 const locations=projection.regions.map((region:any)=>{
  const observation=observations.find(row=>row.probe===region.probe)
  const external=definition.assignments?.[region.probe]?.canaryUrl||observation?.canary?externalCheckResult(observation?.canary,definition.freshnessMs,now):null
  return {id:region.probe,state:region.state,externalCheck:external,reasons:locationReason(definition,region.probe,observation,external,now)}
 })
 const evidence=locations.flatMap((row:any)=>row.reasons)
 const {failureStreak=0,recoveryStreak=0,candidate}=projection
 const lead=state==='Healthy'?[]:state==='Paused'?['Paused, so nothing is being checked.']:
  state==='Maintenance'?['In a maintenance window.']:
  state==='Recovering'?[`Checks pass again. ${recoveryStreak} of ${definition.recoverSlots} passing checks in a row so far.`]:
  state==='Failing'?['The failure is confirmed.']:
  state==='Degraded'?[candidate==='Failing'?definition.alarm?'Checks are failing. The combined alarm is not met yet.':`Checks are failing. ${failureStreak} of ${definition.confirmSlots} failed checks in a row so far.`:
   'A check failed, but no second network or passing external check confirms it.']:
  ['Uptime cannot tell whether the target is up.']
 return {reason:lead.length?[...lead,...state==='Paused'?[]:evidence].join(' '):null,locations}
}
