import type {ClassAndFacts} from '../base/modules/agent-door/index.ts'
import {canonical} from '../base/modules/agent-door/policy/document.ts'
import {hasMonitorCredential} from './monitor-create-effects.server.ts'

// Inspect the submitted keys before validation can discard unknown fields or
// normalize an operational value back to the saved one.
export function runningNameEdit(before:{enabled?:boolean}|undefined,patch:unknown):patch is {name:unknown}{
 return before?.enabled===true&&typeof patch==='object'&&patch!==null&&!Array.isArray(patch)&&
  Object.hasOwn(patch,'name')&&Object.keys(patch).length===1
}

// Compare both complete revisions. Starting an unchanged target still starts
// external work, and a flow can change its requests without changing its URL.
export function monitorUpdateEffects(before:any,next:any):ClassAndFacts[]{
 const risks:ClassAndFacts[]=[]
 if(before.enabled!==false||next.enabled!==false)risks.push({class:'live',facts:{measure:1,service:(before.enabled?before:next).service??'monitoring'}})
 const changed=(key:string)=>canonical(next[key])!==canonical(before[key])
 const startsRequests=!before.enabled||['type','url','method','probes','assignments','canaryUrl','intervalMs','request','api','mail','network','externalCheck','retries'].some(changed)||
  canonical(before.flow?.steps)!==canonical(next.flow?.steps)||canonical(before.flow?.fixtures)!==canonical(next.flow?.fixtures)
 if(next.type!=='heartbeat'&&next.enabled&&startsRequests)risks.push({class:'external',facts:{measure:1,counterparty:'public'}})
 if(changed('network')||before.privateGrantRef!==undefined||next.privateGrantRef!==undefined||changed('tlsTrust')||hasMonitorCredential(before)||hasMonitorCredential(next))risks.push({class:'security',facts:{measure:1,setting:'monitor-request-authority'}})
 return risks.length?risks:[{class:'standard',facts:{measure:1}}]
}
