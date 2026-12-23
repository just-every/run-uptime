import type {Bindings} from './control.server.ts'
import {heldRequestFile} from './pingdom-move/held-requests.ts'
import {HOSTED_RUNNER_ID,hostedHttp} from './hosted-runner.ts'

// A hosted installation starts with one private location in its list, for the deployment runner its owner may start. Until a
// runner has used it, it stands for no machine: a check there never runs, and nobody can be asked to look after it.
// A local installation's own location is this computer, so it always counts.
export const unstartedRunner=(rows:{runner_id:string;legacy_key:number;last_contact_at:number|null}[])=>
 rows.some(row=>row.runner_id===HOSTED_RUNNER_ID)?rows.find(row=>row.legacy_key===1&&row.last_contact_at===null)?.runner_id:undefined
/** The same for listRunners' rows. */
export const unstartedListed=(runners:any[]):string|undefined=>
 runners.some(r=>r.hosted)?runners.find(r=>r.builtIn&&!r.hosted&&r.lastContactAt===null)?.runnerId:undefined
/** The same as SQL on a `runners` row `r`. */
export const unstartedRunnerSql=`(r.legacy_key=1 AND r.last_contact_at IS NULL AND EXISTS(SELECT 1 FROM runners WHERE runner_id='${HOSTED_RUNNER_ID}'))`

/** Whether no machine is chosen for this check. A revision from before assignments ran on the installation's own location. */
export const unplaced=(definition:any,unstarted?:string)=>Boolean(definition.assignments)&&
 Object.values(definition.assignments).every((a:any)=>(a?.runnerId??a)===unstarted)

// Why a check does not run yet and the one thing to do, in the words the agent, the console and a refused switch-on share.
// It names the file the value belongs in (docs/runner.md, Request secrets stay with the runner), never a header or its value.
export function setupReason(definition:any,places:string[]=[]){
 const then=definition.enabled?'choose that location for this check':'switch the check on'
 if(hostedHttp(definition))return 'This check is not running. No runner has ever used the location chosen for it. Choose another one for this check, such as Cloudflare Worker.'
 return definition.request
  ?`This check is not running. It sends a private header, login or body, and Uptime never stores its value. Enter the value in ${definition.request.credentialRef}.json on ${places.length?places.join(' and '):'a location you run (add one under Locations)'}, then ${then}.`
  :`This check is not running. It runs only from a location of your own, and none is chosen for it. Add one under Locations, then ${then}.`
}

/** The reason for one stored check, or null when nothing is left to set up. `runners` are listRunners' rows. */
export async function setupNeeded(env:Bindings,id:string,definition:any,runners:any[]):Promise<string|null>{
 if(unplaced(definition,unstartedListed(runners))){
  const file=hostedHttp(definition)?await heldRequestFile(env.DB,id):null
  return setupReason(file?{...definition,request:{credentialRef:file}}:definition)
 }
 // A paused check that never ran still waits for its value, also when its location is known.
 if(!definition.request||definition.enabled||!definition.assignments||await env.DB.prepare('SELECT 1 FROM slots WHERE monitor_id=? LIMIT 1').bind(id).first())return null
 return setupReason(definition,[...new Set(Object.values(definition.assignments).map((a:any)=>runners.find(r=>r.runnerId===a.runnerId)?.networkLabel??a.networkLabel))])
}
