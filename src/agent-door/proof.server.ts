import type {Bindings} from '../domain/control.server.ts'
import {runningNameEdit} from './monitor-update-effects.server.ts'
import {ordinaryPublicFlow} from './monitor-create-effects.server.ts'
import {requireFreshSecondFactor,mfaCondition,requestNeedsStepUp} from '../domain/mfa/policy.server.ts'
import type {ToolContext,AgentDoorOptions} from '../base/modules/agent-door/index.ts'
import {ToolRefusal} from './refusal.server.ts'
import {canonical} from '../base/modules/agent-door/policy/document.ts'
import {sha} from '../domain/runner-crypto.ts'

// Only Business can delegate a routine flow write. The native transaction
// still checks the consent, policy revision, sponsor and exact monitor version.
function routineFlowWrite(tool:string,before:any,next:any,patch?:Record<string,unknown>){
 if(next.enabled!==false||!ordinaryPublicFlow(next))return false
 if(tool==='monitors.create')return true
 if(!before||!ordinaryPublicFlow(before))return false
 if(tool==='monitors.pause')return true
 // On a running flow, only a pure pause qualifies. A combined rewrite
 // still changes a running definition, even when it ends up disabled.
 return tool==='monitors.update'&&(before.enabled===false||
  patch?.enabled===false&&Object.keys(patch).length===1)
}

export async function monitorProof(env:Bindings,c:ToolContext,tool:string,args:Record<string,unknown>,reference:unknown,before:any,next:any):Promise<ToolContext>{
 // The dedicated name write can only copy the saved check, including any
 // redacted settings. Never extend this exception to a full definition save.
 if(c.consent&&tool==='monitors.update'&&runningNameEdit(before,args.definition))return c
 if(c.consent&&routineFlowWrite(tool,before,next,args.definition as Record<string,unknown>))return c
 const request=new Request(new URL('/api/monitors/'+(args.id??''),c.origin),{method:'PATCH'})
 if(!requestNeedsStepUp(request,before)&&!requestNeedsStepUp(request,next))return c
 const principal={person:c.person,agent:c.agent,scopes:[...c.scopes],clientId:c.clientId}
 if(typeof reference!=='string'||!await nativeProof(env).verify({kind:'step_up',tool:'uptime.'+tool,args,principal,reference})){
  // On a saved monitor's own page the person can make this same change, verifying there.
  const page=typeof args.id==='string'?'/app/monitors/'+encodeURIComponent(args.id):'/app/settings'
  throw new ToolRefusal('native_proof_required','Complete native step-up',{kind:'step_up',handoff:new URL(page,c.origin).href,...(typeof args.id==='string'?{reason:'This change needs a person with a fresh second factor. They can make it themselves on the monitor page at handoff; then read the monitor again.'}:{})})
 }
 return {...c,nativeProof:{kind:'step_up',reference}}
}

export function nativeProof(env:Bindings):NonNullable<AgentDoorOptions['nativeProof']>{return {
 handoff:()=>'/app/settings',
 async verify({tool,args,principal,reference}){
  return !!await env.DB.prepare(`SELECT 1 FROM uptime_agent_native_proof p JOIN oa_sessions s ON s.id=p.session_id JOIN oa_operators o ON o.id=p.operator_id
   WHERE p.id=? AND p.operator_id=? AND p.agent_id=? AND p.tool=? AND p.arguments_sha256=? AND p.expires_at>? AND o.status='active' AND o.version=p.operator_version
   AND s.operator_id=o.id AND s.operator_version=o.version AND s.revoked_at IS NULL AND s.expires_at>? AND ${mfaCondition(true)}`)
   .bind(reference,principal.person.id,principal.agent.id,tool,await sha(canonical(args)),Date.now(),Date.now()).first()
 },
}}
export async function nativeProofResponse(env:Bindings,request:Request){
 if(new URL(request.url).pathname!=='/agents/native-proof')return null
 if(request.method!=='POST')return Response.json({code:'method_not_allowed'},{status:405})
 if(request.headers.get('origin')!==env.UPTIME_ORIGIN||request.headers.get('sec-fetch-site')==='cross-site')return Response.json({code:'same_origin_required'},{status:403})
 try{
  const session=await requireFreshSecondFactor(env,request),input=await request.json() as any
  if(!input||Object.keys(input).sort().join(',')!=='agent_id,arguments,tool'||typeof input.agent_id!=='string'||!input.agent_id||input.agent_id.length>512||typeof input.tool!=='string'||!input.tool.startsWith('uptime.')||!input.arguments||typeof input.arguments!=='object'||Array.isArray(input.arguments)||JSON.stringify(input.arguments).length>65536)return Response.json({code:'invalid_arguments'},{status:400})
  const reference=crypto.randomUUID(),expiresAt=Date.now()+300000
  await env.DB.prepare('INSERT INTO uptime_agent_native_proof(id,operator_id,operator_version,session_id,agent_id,tool,arguments_sha256,expires_at) VALUES(?,?,?,?,?,?,?,?)').bind(reference,session.operator.id,session.operator.version,session.id,input.agent_id,input.tool,await sha(canonical(input.arguments)),expiresAt).run()
  return Response.json({reference,expires_at:expiresAt},{headers:{'cache-control':'no-store'}})
 }catch{return Response.json({code:'fresh_second_factor_required'},{status:403,headers:{'cache-control':'no-store'}})}
}
