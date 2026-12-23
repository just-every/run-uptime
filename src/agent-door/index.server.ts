import {issueResponder,installerAuthority} from './installer/receiver.server.ts'
import {ACCESS_REVOCATION_PATH} from '../base/modules/agent-access-revocation/index.ts'
import {INSTALLER_GRANT_PATH} from './installer/installer-grants.ts'
import {finishProvisionedFirstRun} from '../domain/provisioned-first-run.server.ts'
import {initializeImportDoor} from '../domain/business-import/claim-door.server.ts'
import {boundedRequest,POLICY_BODY_LIMIT} from './bounded-body.server.ts'
import {rpcError} from '../base/modules/agent-door/wire.ts'
import {sha256} from '../base/modules/integrations/core/crypto.ts'
import {nativeProof,nativeProofResponse} from './proof.server.ts'
import {createAgentDoor,type ResourceDefinition,type Trust,type ClassAndFacts,type AgentDoorOptions} from '../base/modules/agent-door/index.ts'
import type {CronTrace} from '../domain/cron-telemetry.server.ts'
import type {RunnerClaim} from '../domain/attempt-claims.server.ts'
import type {Bindings} from '../domain/control.server.ts'
import {authenticatedSession} from '../domain/operator-auth.server.ts'
import {checkSecondFactor} from '../domain/mfa/policy.server.ts'
import {ownerFactorDocument} from '../domain/mfa/signin-document.server.ts'
import {loadCredential,admitCredential} from '../domain/api-keys/admission.server.ts'
import {incidentNoteScope} from '../domain/api-keys/model.server.ts'
import {peopleAdapter,businessSettings} from './people.server.ts'
import {agentCredentialScope,agentCredentialScopes,isLocalCredentialClient,localAuthority} from './authority.server.ts'
import {tools,notTools} from './registry.server.ts'
import {pingdomMoveTools,pingdomMoveResponse,PINGDOM_MOVE_PATH} from './pingdom-move.server.ts'
import * as reads from './reads.server.ts'
import {d1OverloadedResponse,isD1Overloaded} from '../domain/d1-overload.ts'
export function installationTrust(env:Bindings):Trust|null{
 const values=[env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,env.RER_OWNER_CLAIM_APP_ORIGIN,env.RER_OWNER_CLAIM_PUBLIC_KEYS]
 if(values.every(value=>!value))return null
 if(values.some(value=>!value)||env.RER_OWNER_CLAIM_APP_ORIGIN!==env.UPTIME_ORIGIN)throw Error('agent_trust_invalid')
 const publicKeys=JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS!)
 if(!publicKeys||Array.isArray(publicKeys)||!Object.keys(publicKeys).length)throw Error('agent_trust_invalid')
 return {issuer:env.RER_OWNER_CLAIM_ISSUER!,installationId:env.RER_OWNER_CLAIM_INSTALLATION_ID!,appOrigin:env.UPTIME_ORIGIN!,publicKeys}
}
export function resourceDefinitions(env:Bindings):ResourceDefinition[]{
 const sources:[string,string,(ctx:any,id:string)=>Promise<any>,boolean?][]=[
  ['monitors/{id}','Monitor',(c,id)=>reads.monitorRead(env,c,id)],
  ['monitors/{id}/history','Immutable observations',(c,id)=>reads.historyRead(env,c,id)],
  ['monitors/{id}/revisions','Immutable revisions',(c,id)=>reads.revisionRead(env,c,id)],
  ['monitors/{id}/uptime','Scheduled uptime evidence',(c,id)=>reads.reportRead(env,c,id)],
  ['monitors/{id}/response-times','Observed response times',(c,id)=>reads.reportRead(env,c,id)],
  ['monitors/{id}/failure-snapshots','Private failure snapshots',(c,id)=>reads.evidenceRead(env,c,id),true],
  ['incidents/{id}','Incident coordination',(c,id)=>reads.incidentRead(env,c,id)],
  ['discoveries/{id}','Discovery outcome',(c,id)=>reads.discoveryRead(env,c,id)],
  ['definition-batches/{id}','Definition batch outcome',(c,id)=>reads.batchRead(env,c,id)],
  ['routes/{id}','Alert route',(c,id)=>reads.routeRead(env,c,id)],
  ['destinations/{id}','Destination metadata',(c,id)=>reads.destinationRead(env,c,id)],
 ]
 return sources.map(([path,name,read,sensitive])=>({uriTemplate:'uptime://'+path,name,mimeType:'application/json',scope:sensitive?'uptime:evidence':'uptime:read',classes:sensitive?['sensitive']:['standard'],classify:()=>[{class:sensitive?'sensitive':'standard',facts:{measure:1,...(sensitive?{kind:'failure-evidence'}:{})}} as ClassAndFacts],async read(uri,ctx){
  const pattern=new RegExp('^uptime://'+path.replace('{id}','([^/]+)')+'$'),match=pattern.exec(uri);if(!match)return null
  try{return {json:await read(ctx,decodeURIComponent(match[1])),untrusted:true}}catch(error){if(error instanceof Error&&'code' in error&&['not_found','native_permission_required','insufficient_scope','sponsor_unavailable','credential_revoked','native_proof_required'].includes(String(error.code)))return null;throw error}
 }}))
}
function agentOptions(env:Bindings,trace?:CronTrace,claim?:RunnerClaim,mcp?:Request,dispatchScope?:string):AgentDoorOptions{
 const people=peopleAdapter(env)
 const options:AgentDoorOptions={seed:'uptime',name:'Uptime',specialist:'monitoring-operator',capabilities:['tools','policy','pause','audit','idempotency'],db:env.DB,origin:env.UPTIME_ORIGIN!,trust:installationTrust(env),people,nativeProof:nativeProof(env),tools:[...tools(env,trace,claim,mcp,dispatchScope),...pingdomMoveTools(env)],resources:resourceDefinitions(env),notTools,
 prompts:[{name:'monitoring-shift',title:'Investigate evidence and coordinate a bounded repair',description:'Read immutable scoped evidence, keep target/network/check hypotheses distinct, coordinate the incident, preview the smallest native change, and inspect independent scheduled evidence. Acknowledgment does not establish recovery.',clauses:['AGENT-002','FOLLOWUP-001'],messages:()=>[{role:'user',content:{type:'text',text:'To ask what is broken now, call uptime.incidents.list with no arguments. For every monitor, page uptime.monitors.list with nextCursor as cursor until null. For setup use uptime.monitors.create with enabled:false in definition to start paused. For browser flows, check flowUsage for active capacity and recorded attempts. Paused flows use no slot. Company authority can cover saving and revising ordinary credential-free public flows while paused. To rename a running monitor, supply only {"name":"New name"} in definition. This live change can use company authority without personal proof. It preserves scheduling, dispatch and evidence, including in-flight results. For other edits to ordinary public flows, pause separately with uptime.monitors.pause. Scheduling stops, but an in-flight check may finish. Enabling, resuming, rewriting running flows and sensitive operations still need personal step-up proof. Read uptime.monitors.read and pass its revision as version with changed definition fields to uptime.monitors.update. Use one idempotency_key per change. Respect company review and approval, then read back the saved revision. For a reported interval call uptime.monitors.history with id, from and to in UTC epoch milliseconds (up to 24 hours). Page windows with nextOffset as offset. Without time bounds, page retained attempts using nextCursor as cursor. Cite slot IDs and confirmation times. Separate coverage gaps, pauses and maintenance from measured failures. Never infer individual impact or delivery. Consider target, network and check hypotheses. Coordinate the incident without asserting recovery. Preview a minimal monitor or alert-route change; respect current native authority, exact revisions and company policy. After an allowed change inspect independently observed scheduled evidence. Missing evidence remains Unknown. Private evidence requires its separate native grant. No remediation, paging, SMS, voice, arbitrary payment or budget enforcement is provided.'}}]}],
 erasure:{secret:env.SESSION_SECRET!,async fenced(_name,_args,ctx){
  return !!ctx.operationId&&!!await env.DB.prepare("SELECT 1 FROM agent_door_audit WHERE id=? AND json_extract(row,'$.tombstone') IS NOT NULL").bind(ctx.operationId).first()
 }},
 async localCredentials(request){
  if(!/^Bearer int_[a-f0-9]{64}$/.test(request.headers.get('authorization')??''))return null
  const issued=await env.DB.prepare('SELECT scopes FROM integration_tokens WHERE token_hash=?').bind(await sha256(request.headers.get('authorization')!.slice(7))).first<{scopes:string}>();const required=issued?agentCredentialScope(JSON.parse(issued.scopes)):incidentNoteScope
  if(!required)return null
  const a=issued?await loadCredential(env,request,required):await installerAuthority(env,request.headers.get('authorization')!.slice(7),options)
  if(!a)return null
  if(a.environment&&request.headers.get('x-uptime-environment')!==a.environment)return null
  await admitCredential(env,a,required===incidentNoteScope?'agent.incident_note':'agent.monitoring.read')
  return {sponsor:{id:a.issuerId},agent:{id:'uptime-key:'+a.id,name:required===incidentNoteScope?'Incident note responder':'Monitoring read client'},scopes:agentCredentialScopes(a),clientId:'uptime-credential:'+a.id}
 },async currentScopes(principal){
  if(!isLocalCredentialClient(principal.clientId))return principal.scopes
  if(principal.source!=='local')return []
  const a=await localAuthority(env,principal.clientId,principal.person.id)
  return a?agentCredentialScopes(a):[]
 },
 }
 return options
}
// `claim` is what the runner's own claim request verified (its region) and asks (wake the Worker's part): only the native runner
// admission (uptime.checks.dispatch) uses it, inside that request. `dispatchScope` is the scope that admission asks for.
export function uptimeAgentDoor(env:Bindings,trace?:CronTrace,claim?:RunnerClaim,dispatchScope?:string){
 return createAgentDoor(agentOptions(env,trace,claim,undefined,dispatchScope))
}
// An owner who followed a sign-in link to an approval still owes the second factor. The agent pages know only a person or
// nobody and would say "Sign in" again, so they show the same step the console shows, at the address the owner opened.
async function owedFactorPage(env:Bindings,request:Request,path:string):Promise<Response|null>{
 if(request.method!=='GET'&&request.method!=='HEAD'||path!=='/agents'&&!path.startsWith('/agents/')||path.startsWith('/agents/api/'))return null
 const session=await authenticatedSession(env,request);if(!session)return null
 try{await checkSecondFactor(env,session);return null}catch(error){return ownerFactorDocument(env,session,error,request.method)}
}
export async function agentDoorResponse(env:Bindings,request:Request):Promise<Response|null>{
 const path=new URL(request.url).pathname
 if(path.startsWith(PINGDOM_MOVE_PATH))return pingdomMoveResponse(env,request,agentOptions(env))
 if(path==='/api/rer/agent-policy'&&request.method==='POST'){const bounded=await boundedRequest(request,POLICY_BODY_LIMIT);if(!bounded)return Response.json({code:'policy_too_large'},{status:413,headers:{'cache-control':'no-store'}});request=bounded}
 // Reject URL credentials before policy or native identity reads. Even a
 // valid header cannot authorize a request carrying a credential in its URL.
 if(path==='/mcp'&&new URL(request.url).searchParams.has('access_token'))return rpcError(null,-32001,'Unauthorized',401,undefined,{'www-authenticate':`Bearer resource_metadata="${env.UPTIME_ORIGIN}/.well-known/oauth-protected-resource/mcp"`})
 if(![ACCESS_REVOCATION_PATH,INSTALLER_GRANT_PATH,'/mcp','/agents','/api/rer/agent-policy','/api/rer/agent-decisions','/api/rer/business-settings','/rer-business-logo','/rer-business.css','/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp'].includes(path)&&!path.startsWith('/agents/'))return null
 try{
  if(path===INSTALLER_GRANT_PATH)return await issueResponder(env,request,agentOptions(env))
  const proof=await nativeProofResponse(env,request);if(proof)return proof
  const settings=await businessSettings(env).handle(request)
  if(settings){
   // An acknowledged delivery or authenticated revision replay can repair an
   // interrupted first run using only the profile already in this installation.
   if(path==='/api/rer/business-settings'&&(settings.ok||settings.status===409)){
    await initializeImportDoor(env,{requireProfile:true})
    await finishProvisionedFirstRun(env,{requireProfile:true})
   }
   return settings
  }
  if(path==='/mcp')return await createAgentDoor(agentOptions(env,undefined,undefined,request)).handle(request)
  return await owedFactorPage(env,request,path)??await uptimeAgentDoor(env).handle(request)
 }catch(error){
  if(isD1Overloaded(error))return d1OverloadedResponse()
  return Response.json({code:'agent_door_unavailable'},{status:503,headers:{'cache-control':'no-store'}})
 }
}
