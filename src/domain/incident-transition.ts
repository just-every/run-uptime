/** What a scheduled result does to its monitor's incident: open one, close it, or nothing. Accepting a result
 * (attempts.server.ts) and a dry run (dry-run/replay.ts) both decide here. `last` is the monitor's newest incident event:
 * 'open', 'closed' by a pause nobody has heard the end of, or null. An open incident keeps `state` Recovering until
 * enough passing checks have run. Maintenance holds back only what begins during it: it opens nothing, and an incident from
 * before it still closes once checks pass. A window that pauses the checks brings no passing check, so it closes nothing. */
export function incidentTransition(definition:any,state:any,last:'open'|'closed'|null):'open'|'close'|null{
 const open=last==='open',recovered=state.recoveryStreak>=definition.recoverSlots
 if(open&&state.targetState==='Healthy'&&!recovered){
  state.targetState=state.underlyingState='Recovering'
  if(!state.maintenance)state.state='Recovering'
  state.confirmedFailure=true
 }
 if(state.targetState==='Failing')return open||state.maintenance?null:'open'
 return state.targetState==='Healthy'&&(open||last==='closed'&&recovered)?'close':null
}
