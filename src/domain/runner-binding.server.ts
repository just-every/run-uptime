import type {Bindings} from './control.server.ts'
import {same,sign} from './runner-crypto.ts'
import {auditStatement,type AuditActor} from './audit.server.ts'
import {HOSTED_RUNNER_ID} from './hosted-runner.ts'
import type {Runner} from './runner-registration.server.ts'
// @ts-expect-error Base keyed hash; separate product purpose.
import {keyedHash} from '../base/modules/operator-auth/identity/oidc/crypto.mjs'
// @ts-ignore Shared binding vocabulary (PROBE-001).
import {validateBindingInput,bindingPayload} from './region-binding.mjs'
// @ts-ignore Shared egress matching.
import {addressInEgress} from './egress-address.mjs'
// @ts-ignore Shared managed-region vocabulary.
import {contactPlace} from './region.mjs'

// PROBE-001: the operator's region binding and the verdict of each fresh signed contact against it. Only an operator session binds
// (the private door passes the actor); only a signed runner request records contact that can verify. See src/domain/region-binding.mjs.
async function seal(env:Bindings,row:Runner,b:{region:string;network:string;egress:string[];by:string;at:number;until:number}){
 if(!env.SESSION_SECRET||env.SESSION_SECRET.length<32)throw Error('Binding custody unavailable')
 const key=await keyedHash(env.SESSION_SECRET,'uptime-runner-region-binding','hmac-v1')
 return sign(key,bindingPayload(env.UPTIME_ORIGIN,row.runner_id,row.registered_at,b))
}
const active=async(env:Bindings,id:string)=>{
 if(id===HOSTED_RUNNER_ID)throw Error('The hosted Worker has no region of its own to bind')
 const row=await env.DB.prepare('SELECT * FROM runners WHERE runner_id=? AND revoked_at IS NULL').bind(id).first<Runner>()
 if(!row)throw Error('Active location not found')
 return row
}
/** The operator attests where this runner's checks leave from. The change takes effect when its next signed contact verifies it. */
export async function bindRunner(env:Bindings,id:string,input:any,actor:AuditActor){
 const row=await active(env,id),now=Date.now(),b=validateBindingInput(input,now),sealed={...b,by:actor.ref,at:now}
 await env.DB.batch([
  env.DB.prepare('UPDATE runners SET bound_region=?,bound_network=?,bound_egress=?,bound_by=?,bound_at=?,bound_until=?,bound_mac=?,region_state=NULL WHERE runner_id=? AND revoked_at IS NULL')
   .bind(b.region,b.network,JSON.stringify(b.egress),actor.ref,now,b.until,await seal(env,row,sealed),id),
  auditStatement(env,actor,'runner_region_bind','runner',crypto.randomUUID(),'1',[],now)])
 return {runnerId:id,region:b.region,network:b.network,egress:b.egress,boundAt:now,until:b.until}
}
export async function unbindRunner(env:Bindings,id:string,actor:AuditActor){
 await active(env,id)
 const now=Date.now()
 await env.DB.batch([
  env.DB.prepare('UPDATE runners SET bound_region=NULL,bound_network=NULL,bound_egress=NULL,bound_by=NULL,bound_at=NULL,bound_until=NULL,bound_mac=NULL,region_state=NULL WHERE runner_id=?').bind(id),
  auditStatement(env,actor,'runner_region_unbind','runner',crypto.randomUUID(),'1',[],now)])
 return {runnerId:id,unbound:true}
}
/** Judge a signed request against the bound egress without writing anything: the address and contact origin it carried, the
 * verdict, and the region and network this very request verified (or null). Only a signed request is ever judged. */
export async function judgeContact(env:Bindings,row:Runner,request:Request,now=Date.now()){
 const address=request.headers.get('cf-connecting-ip'),place=contactPlace((request as any).cf)
 let state:string|null=null
 if(row.bound_region){
  const sealed=await seal(env,row,{region:row.bound_region,network:row.bound_network!,egress:JSON.parse(row.bound_egress!),by:row.bound_by!,at:row.bound_at!,until:row.bound_until!}).catch(()=>'')
  state=!sealed||!await same(sealed,row.bound_mac??'')?'invalid':!address?'unseen':addressInEgress(address,JSON.parse(row.bound_egress!))?'verified':'relocated'
 }
 return {address,place,state,verified:state==='verified'&&row.bound_until!>now?{region:row.bound_region!,network:row.bound_network!}:null}
}
/** Record a signed contact and judge its address against the bound egress. A claim also counts as the runner's liveness contact; an
 * enrolment does not (a runner that has only enrolled has not been seen working). */
export async function observeContact(env:Bindings,row:Runner,request:Request,{claim=false}:{claim?:boolean}={}){
 const now=Date.now(),judged=await judgeContact(env,row,request,now)
 await env.DB.prepare(`UPDATE runners SET ${claim?'last_contact_at=?,':''}signed_contact_at=?,contact_addr=?,contact_place=?,region_state=? WHERE runner_id=? AND revoked_at IS NULL`)
  .bind(...(claim?[now]:[]),now,judged.address,judged.place?JSON.stringify(judged.place):null,judged.state,row.runner_id).run()
 return judged.verified
}
