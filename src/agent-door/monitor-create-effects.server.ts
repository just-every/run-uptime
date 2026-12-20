import type {ClassAndFacts} from '../base/modules/agent-door/index.ts'

// Inspect native definitions, including the saved one on replacement. A fill
// names a runner credential even when the enclosing request has none.
export function hasMonitorCredential(d:any):boolean{
 return d.request?.credentialRef!==undefined||d.mail?.credentialRef!==undefined||
  d.mail?.transaction?.receive?.credentialRef!==undefined||
  d.flow?.steps.some((step:any)=>step.kind==='fill'||step.credentialRef!==undefined)===true
}

export function ordinaryPublicFlow(d:any){
 return d.type==='flow'&&d.network==='public'&&d.privateGrantRef===undefined&&
  d.tlsTrust===undefined&&d.slow===undefined&&!hasMonitorCredential(d)&&
  d.flow.fixtures===undefined&&d.flow.source===undefined
}

export function monitorCreateEffects(next:any):ClassAndFacts[]{
 const risks:ClassAndFacts[]=[]
 const ordinaryHttp=next.type==='http'&&next.network==='public'&&next.privateGrantRef===undefined&&next.request?.credentialRef===undefined&&next.tlsTrust===undefined&&next.slow===undefined
 if(next.enabled!==false||!(ordinaryHttp||ordinaryPublicFlow(next)))risks.push({class:'live',facts:{measure:1,service:next.service??'monitoring'}})
 if(next.type!=='heartbeat'&&next.enabled!==false)risks.push({class:'external',facts:{measure:1,counterparty:'public'}})
 if(next.network!=='public'||next.privateGrantRef!==undefined||hasMonitorCredential(next)||next.tlsTrust!==undefined)risks.push({class:'security',facts:{measure:1,setting:'monitor-request-authority'}})
 return risks.length?risks:[{class:'standard',facts:{measure:1}}]
}
