/** What a scheduled result does to its monitor's incident: open one, close it, or nothing. Accepting a result
 * (attempts.server.ts) and a dry run (dry-run/replay.ts) both decide here. `last` is the monitor's newest incident event:
 * 'open', 'closed' by a pause nobody has heard the end of, or null. An open incident keeps `state` Recovering until
 * enough passing checks have run. */
export function incidentTransition(definition:any,state:any,last:'open'|'closed'|null):'open'|'close'|null{
 const open=last==='open',recovered=state.recoveryStreak>=definition.recoverSlots
 if(open&&state.targetState==='Healthy'&&!recovered){
  state.targetState=state.underlyingState='Recovering'
  if(!state.maintenance)state.state='Recovering'
  state.confirmedFailure=true
 }
 if(state.maintenance)return null
 if(state.targetState==='Failing')return open?null:'open'
 return state.targetState==='Healthy'&&(open||last==='closed'&&recovered)?'close':null
}
