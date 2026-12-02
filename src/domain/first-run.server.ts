import {installationName,saveInstallationName,validateInstallationName} from './installation-name.server.ts'
import {operatorAuth} from './operator-auth.server.ts'
import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs'
// @ts-ignore Base's shared display-name validation is JavaScript.
import {displayName as validateDisplayName} from '../base/modules/operator-auth/accounts/admin.mjs'
import {ensureFirstRunner} from './runner-registration.server.ts'
import {authenticatedSession,authFailure} from './operator-auth.server.ts'
import {permission,accessResponse} from './access.server.ts'
import {accessDeniedDocument} from './access-document.server.ts'
import {setupDocument,type StartSite} from './setup-document.server.ts'
import {watchWebsite,watchConfiguredWebsite,watchedWebsite,alertOwnerOfFirstWebsite,websiteRefusal,ensureDefaultExternalCheck} from './first-website.server.ts'
import type {Bindings} from './control.server.ts'
// @ts-ignore Edition URL validation is JavaScript.
import {publicTarget} from './public-target.mjs'

export const setupRedirect = () => new Response(null,{status:303,headers:{location:'/setup','cache-control':'no-store'}})
export async function firstRunComplete(env:Pick<Bindings,'DB'>){
 return Boolean(await env.DB.prepare('SELECT completed_at FROM uptime_first_run WHERE id=1').first())
}
const FORM_LIMIT=16384
const BAD_SITE='Use a public website address, such as example.com or https://example.com/shop. An address with a password, or on a private network, cannot be checked.'
// Read the native identity and optional website fields once, retaining the
// existing form-size limit and support for setup completion without a form.
async function typedSite(request:Request){
 if(!(request.headers.get('content-type')??'').toLowerCase().startsWith('application/x-www-form-urlencoded'))return new URLSearchParams()
 const text=await request.text(),form=new URLSearchParams(text);
 return text.length>FORM_LIMIT?null:form
}
const withScheme=(value:string)=>value.includes('://')?value:`https://${value}`
const redirect=(location:string)=>new Response(null,{status:303,headers:{location,'cache-control':'no-store'}})
export async function firstRun(env:Bindings,request:Request){
 try{
  if(!['GET','HEAD','POST'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{allow:'GET, HEAD, POST','cache-control':'no-store'}})
  if(request.method==='POST'&&(request.headers.get('origin')!==env.UPTIME_ORIGIN||request.headers.get('sec-fetch-site')==='cross-site'))return new Response('Same origin required',{status:403,headers:{'cache-control':'no-store'}})
  const owner=await authenticatedSession(env,request)
  if(!owner)return new Response(null,{status:303,headers:{location:'/login?returnTo=%2Fsetup','cache-control':'no-store'}})
  try{await permission(env,request)}catch(error){if(accessResponse(error))return accessDeniedDocument(owner.operator.displayName,request.method==='HEAD');throw error}
  if(await firstRunComplete(env))return redirect('/app/monitors')
  // A website set at deploy is already the first monitor (first-website.server.ts); otherwise the form offers one box, and
  // the owner's answer becomes that monitor, so the first sign-in ends on a watched site rather than an empty list.
  const first=await ensureFirstRunner(env);
  await watchConfiguredWebsite(env);
  // The first location's name shows once its runner has reached Uptime: the place it runs from, or its generated name.
  const place=first.last_contact_at!==null?first.network_label:null;
  // The box is offered while the installation has no monitor yet; an installation without a website reads no first-website row.
  const watching=await watchedWebsite(env),offerSite=!watching&&!(await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first());
  let profile={displayName:owner.operator.displayName,email:owner.operator.email,installationName:await installationName(env)},profileProblem='';
  let site:StartSite=watching?{watching}:{},status=200
  if(request.method==='POST'){
   const form=await typedSite(request),typed=form?.get('skip')?'':(form?.get('start_url')??'').trim(),address=offerSite&&typed?withScheme(typed):undefined;
   let valid=form!==null;
   if(form){
    profile={displayName:form.get('displayName')??profile.displayName,email:form.get('email')??profile.email,installationName:form.get('installationName')??profile.installationName};
    try{validateDisplayName(profile.displayName);normalizeEmail(profile.email);validateInstallationName(profile.installationName)}catch{valid=false;profileProblem='Enter your name, a valid email address and an installation name.'}
   }
   if(valid&&address)try{publicTarget(address)}catch{valid=false}
   if(valid){
    try{
     const auth=operatorAuth(env);
     if(profile.email.trim().toLowerCase()!==owner.operator.email)await auth.changeEmail!(request,{email:profile.email});
     if(profile.displayName.trim()!==owner.operator.displayName)await auth.changeDisplayName!(request,{displayName:profile.displayName});
     await saveInstallationName(env,request,profile.installationName);
    }catch(error){
     const code=(error as {code?:string}).code;
     profileProblem=code==='email_in_use'?'That email already belongs to another account.':code==='step_up_required'?'Confirm your sign-in before changing your email. You can also continue with your current email and change it in Settings › People.':'Your details could not be saved. Check them and try again.';
     const response=setupDocument(profile.displayName,site,400,{place,offerSite,profile,profileProblem});return response;
    }
    if(address)try{await watchWebsite(env,address,{kind:'operator',ref:owner.operator.id})}catch(error){
     // A monitor refusal (Uptime's own address, the external check's site) says why; the owner can change the box or skip.
     if(!websiteRefusal(error))throw error
     return setupDocument(profile.displayName,{entered:typed,problem:error.message},400,{place,offerSite,profile})
    }
    // Alerts go to the address the owner just signed in with; a changed email is not verified yet, so it gets none.
    if((watching||address)&&profile.email.trim().toLowerCase()===owner.operator.email)await alertOwnerOfFirstWebsite(env,owner.operator.email);
    await ensureDefaultExternalCheck(env);
    await env.DB.prepare('INSERT INTO uptime_first_run(id,completed_at) VALUES(1,?) ON CONFLICT(id) DO NOTHING').bind(Date.now()).run()
    // With no monitors yet, setup lands on the new-monitor form ("Add your first monitor") rather than an empty list.
    const empty=!(await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first())
    return redirect(empty?'/app/monitors/new':'/app/monitors')
   }
   site={entered:typed??'',...(profileProblem?{}:{problem:BAD_SITE})};status=400
  }
  const response=setupDocument(owner.operator.displayName,site,status,{place,offerSite,profile,profileProblem})
  return request.method==='HEAD'?new Response(null,{headers:response.headers}):response
 }catch(error){
  // A full job queue is the one plain refusal the owner can act on; everything else keeps the authentication failure shape.
  if((error as {status?:number})?.status===429)return new Response((error as Error).message,{status:429,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}})
  return authFailure(error)
 }
}
