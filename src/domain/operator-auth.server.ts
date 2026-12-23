import {checkSecondFactor,MfaError} from './mfa/policy.server.ts'
import {ownerOwesEnrolledFactor,secondFactorDocument} from './mfa/signin-document.server.ts'
import {auditSql} from './audit.server.ts'
import {permission,accessResponse} from './access.server.ts'
import {authorizedDatabase} from './access-database.server.ts'
// Edition wiring only. Credential, session and operator authority belongs to Base.
import {mailReach,mailSender} from './mail.server.ts'
import {authDocument} from './auth-document.server.ts'
import branding from '../branding.json' with {type:'json'}
import {businessOpenProof} from '../base/modules/owner-claim/business-open.mjs'
import {installationTrust} from '../agent-door/trust.server.ts'
import {DOOR_KEY} from './business-import/door-key.ts'
import {createOperatorAuth,createAuthHandler,createSignInHandler,AuthError,isLoopbackHost} from '../base/modules/operator-auth/index.mjs'
import {operatorMailSender} from './operator-mail.server.ts'
export interface AuthBindings {RER_AGENT_INSTALLER_KEYS?:string;UPTIME_INSTALLER_MONITOR_ID?:string;RER_DEPLOY_FINGERPRINT?:string;RER_DEPLOY_VERSION?:string;RER_VERSION?:{id:string};UPTIME_DEPLOY_ENVIRONMENT?:string;ONCALL_HANDOFF_URL?:string;UPTIME_DECLARED_HEARTBEATS?:string;LAMP_INTAKE_ORIGIN?:string;UPTIME_TIME_ZONE?:string;RER_BUSINESS_TRUST?:string;RER_DEMO?:string;RER_DEMO_EXPIRES?:string;DB:D1Database;UPTIME_ORIGIN?:string;UPTIME_LOCAL_REVIEW?:string;OWNER_EMAIL?:string;SESSION_SECRET?:string;SETUP_TOKEN?:string;MAIL_FROM?:string;SENDGRID_API_KEY?:string;MAIL_PROVIDER?:string;MAIL_RECIPIENTS?:string;MAIL_API_KEY?:string;MAIL_RELAY_URL?:string;MAIL_PROVIDER_API_KEY?:string;MAIL_ACCOUNT_ID?:string;CLOUDFLARE_MAIL_API_KEY?:string;RER_OWNER_CLAIM_ISSUER?:string;RER_OWNER_CLAIM_INSTALLATION_ID?:string;RER_OWNER_CLAIM_APP_ORIGIN?:string;RER_OWNER_CLAIM_PUBLIC_KEYS?:string;RER_IMPORT_DOOR?:string;RER_MANAGEMENT_ORIGIN?:string;RER_INSTALLATION_ID?:string;RER_DEV_KEY?:string;RER_DEV_IDENTITY?:string}
export function developmentMail(env:AuthBindings){
 if(env.RER_DEMO==='1'&&env.MAIL_PROVIDER==='development')return true;
 try{const url=new URL(env.UPTIME_ORIGIN!);return env.UPTIME_LOCAL_REVIEW==='true'&&env.MAIL_PROVIDER==='development'&&url.origin===env.UPTIME_ORIGIN&&isLoopbackHost(url.hostname)&&['http:','https:'].includes(url.protocol)}catch{return false}
}
// Presentation metadata only: Base still records the invitation and decides
// whether its sender succeeded. Development success never means mail left.
export function invitationResult(env:AuthBindings,result:{status:'accepted'}){
 return developmentMail(env)?{...result,delivery:'not_sent' as const,local:env.RER_DEMO!=='1'}:result
}
// The operator-auth configuration; the local-only dev entry builds the same one. Its sign-in and confirmation pages wear the
// same theme and mark as the Lobby (src/identity.ts).
export function authConfig(env:AuthBindings){const local=env.UPTIME_LOCAL_REVIEW==='true';return {origin:env.UPTIME_ORIGIN!,local,branding:{productName:branding.name,accentColor:branding.primaryColor,signInPath:'/login',theme:'/rer-theme.css',mark:'/brand/mark.svg'},OWNER_EMAIL:env.OWNER_EMAIL!,SESSION_SECRET:env.SESSION_SECRET!,...(env.SETUP_TOKEN?{SETUP_TOKEN:env.SETUP_TOKEN}:{}),...(env.MAIL_FROM?{MAIL_FROM:env.MAIL_FROM}:{}),...(local?{ipLimit:1000,emailLimit:1000}:{})}}
// `waitUntil` lets a sign-in link leave after the answer, which then takes as long for an unknown address as for a known one.
type WaitUntil=(promise:Promise<unknown>)=>void
export function operatorAuth(env:AuthBindings,waitUntil?:WaitUntil){
 const local=env.UPTIME_LOCAL_REVIEW==='true',development=developmentMail(env);
 // A link that names another address, as after a move, opens nothing here and keeps nobody from signing in.
 const trust=env.RER_OWNER_CLAIM_APP_ORIGIN===env.UPTIME_ORIGIN?installationTrust(env):null;
 if(env.MAIL_PROVIDER==='development'&&!development)throw new AuthError('invalid_configuration',503);
 return createOperatorAuth({db:env.DB,config:authConfig(env),waitUntil,
 hooks:{...mailReach(env),audit:({action,actorId,now})=>action==='sessions.revoke'?[auditSql({kind:'operator',ref:actorId},'session_revoke','session',crypto.randomUUID(),'1',[],now)]:[]},
 ...(trust?{businessOpenProof:businessOpenProof({db:env.DB,trust,doorKey:DOOR_KEY})}:{}),
 ...(mailSender(env)?{mailSender:operatorMailSender(env,development)}:{}),clientIp:(request:Request)=>local?'loopback':request.headers.get('CF-Connecting-IP')??''})
}
// Base validates identity. The shared product policy narrows ordinary access;
// this owner-only helper remains for services with explicit owner contracts.
// Document gates need the authenticated identity to distinguish a refused member from a signed-out visitor.
export async function authenticatedSession(env:AuthBindings,request:Request){return operatorAuth(env).getSession(request)}
export async function operatorSession(env:AuthBindings,request:Request){const session=await authenticatedSession(env,request);return session?.operator.role==='owner'?session:null}
const authPaths=new Set(['/auth/owner-signin','/auth/one-click','/auth/bootstrap','/auth/magic-link','/auth/confirm','/auth/session','/auth/operators','/auth/sessions','/auth/signout','/auth/invite','/auth/invite/cancel','/auth/operator/status','/auth/operator/role','/auth/session/revoke','/auth/setup-complete','/auth/business-open','/auth/step-up','/auth/operator/email']);
const localOwnerVerification='/login?verify=local-owner';
function localOwnerHandoff(env:AuthBindings,url:URL){
 return env.UPTIME_LOCAL_REVIEW==='true'&&env.RER_DEV_IDENTITY===undefined&&env.RER_DEMO!=='1'&&isLoopbackHost(url.hostname);
}
export async function authRoute(env:AuthBindings,request:Request,waitUntil?:WaitUntil){try{
 const url=new URL(request.url),path=url.pathname;
 if(path==='/auth/rer-mail-proof'){
  // Base reserves its signed, single-use proof in oa_limits. Sign-in mail
  // keeps the separate token and step-up authority in operatorMailSender.
  const proof=createOperatorAuth({db:env.DB,config:authConfig(env),mailProofDeployment:env,
   mailSender:mailSender(env)??undefined,clientIp:req=>req.headers.get('CF-Connecting-IP')??''});
  return createAuthHandler(proof)(request);
 }
 if(!authPaths.has(path))return new Response('Not found',{status:404});
 let configured=env;
 if((path==='/auth/operators'&&request.method==='GET')||(['/auth/invite','/auth/invite/cancel','/auth/operator/status','/auth/operator/role','/auth/operator/email'].includes(path)&&request.method==='POST')){
  try{const actor=await permission(env,request);configured={...env,DB:authorizedDatabase(env,actor)}}catch(error){const denied=accessResponse(error);if(denied)return Response.json({error:'forbidden'},{status:403,headers:{'cache-control':'no-store'}});throw error}
 }
 if(path==='/auth/sessions'||path==='/auth/session/revoke'){
  const principal=await authenticatedSession(env,request)
  let own=path==='/auth/sessions'&&(!new URL(request.url).searchParams.get('operatorId')||new URL(request.url).searchParams.get('operatorId')===principal?.operator.id)
  if(path==='/auth/session/revoke'&&principal){
   let input:any;try{const copy=request.clone();input=(copy.headers.get('content-type')??'').startsWith('application/json')?await copy.json():Object.fromEntries(await copy.formData())}catch{}
   const target=typeof input?.sessionId==='string'?await env.DB.prepare('SELECT operator_id FROM oa_sessions WHERE id=?').bind(input.sessionId).first<{operator_id:string}>():null
   own=target?.operator_id===principal.operator.id
  }
  if(!own){try{const actor=await permission(env,request,undefined,{action:'members',workspace:true});configured={...env,DB:authorizedDatabase(env,actor)}}catch(error){if(accessResponse(error))return Response.json({error:'forbidden'},{status:principal?403:401});throw error}}
 }
 // Mail-off invitations perform no lookup or write, after the ordinary owner
 // authorization above. Known and unknown addresses share the same refusal.
 if(path==='/auth/invite'&&request.method==='POST'&&env.MAIL_PROVIDER==='none'){
  if(request.headers.get('origin')!==env.UPTIME_ORIGIN||request.headers.get('sec-fetch-site')==='cross-site')return Response.json({error:'invalid_origin'},{status:403,headers:{'cache-control':'no-store'}});
  return Response.json({error:'mail_unavailable'},{status:503,headers:{'cache-control':'no-store'}});
 }
 const response=await createAuthHandler(operatorAuth(configured,waitUntil))(request)
 if(path==='/auth/owner-signin'&&request.method==='POST'&&response?.status===303&&
    response.headers.get('location')==='/app'&&localOwnerHandoff(env,url)){
  const headers=new Headers(response.headers);
  headers.set('location',localOwnerVerification);
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
 }
 if(path==='/auth/invite'&&request.method==='POST'&&response?.status===202&&developmentMail(env)){
  return Response.json(invitationResult(env,await response.json() as {status:'accepted'}),{status:202,headers:response.headers})
 }
 return response
 }catch(error){return authFailure(error)}}
export function authFailure(error:unknown){return Response.json({error:error instanceof AuthError?error.code:'auth_unavailable'},{status:error instanceof AuthError?error.status:503,headers:{'cache-control':'no-store'}})}
export async function signOut(env:AuthBindings,request:Request){return operatorAuth(env).signOut(request)}

// The local owner handoff verifies on the sign-in surface. Reloading that
// destination after proof continues to /app through the ordinary console gate.
export async function signedInOwnerRedirect(env:AuthBindings,request:Request){
 if(!['GET','HEAD'].includes(request.method))return null;
 try{
  const session=await authenticatedSession(env,request);
  if(session?.operator.role!=='owner')return null;
  const url=new URL(request.url);
  const verifyHere=session.kind==='native'&&url.pathname+url.search===localOwnerVerification&&localOwnerHandoff(env,url);
  try{await checkSecondFactor(env,session)}catch(error){
   if(!(error instanceof MfaError)||error.code!=='second_factor_required')throw error;
   const owesFactor=await ownerOwesEnrolledFactor(env,session,error);
   if(verifyHere&&owesFactor)return secondFactorDocument(session.operator.displayName,request.method==='HEAD',200);
   if(!owesFactor&&!verifyHere)return null;
  }
  return new Response(null,{status:303,headers:{location:'/app','cache-control':'no-store, private'}});
 }catch(error){return authFailure(error)}
}

// Keep /signin as a browser alias; /login is the declared sign-in and native return path.
// Enabled email renders the alias through Base so validation, escaping and login_hint stay shared.
export async function signInDocument(env:AuthBindings,request:Request,waitUntil?:WaitUntil){
 const forward=await signedInOwnerRedirect(env,request);if(forward)return forward;
 if(env.MAIL_PROVIDER==='none'){
  if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
  const response=authDocument(false,false,false,false,env.UPTIME_DEPLOY_ENVIRONMENT,false,false,'',true);
  return request.method==='HEAD'?new Response(null,response):response;
 }
 const url=new URL(request.url);url.pathname='/login';
 if(!['GET','HEAD'].includes(request.method))return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
 return (await createSignInHandler(operatorAuth(env,waitUntil),{defaultReturnTo:'/setup'})(new Request(url,request)))!;
}
