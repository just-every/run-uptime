import {installationName,saveInstallationName,validateInstallationName} from './installation-name.server.ts'
import {operatorAuth} from './operator-auth.server.ts'
import {normalizeEmail} from '../base/modules/operator-auth/policy.mjs'
// @ts-ignore Base's shared display-name validation is JavaScript.
import {displayName as validateDisplayName} from '../base/modules/operator-auth/accounts/admin.mjs'
import {classifyStorage} from './storage-error.ts'
import {ensureFirstRunner} from './runner-registration.server.ts'
import {authenticatedSession,authFailure} from './operator-auth.server.ts'
import {permission,accessResponse} from './access.server.ts'
import {accessDeniedDocument} from './access-document.server.ts'
import {setupDocument,type StartSite} from './setup-document.server.ts'
import {configuredWebsite,watchWebsite,watchConfiguredWebsite,firstWebsiteStatus,alertOwnerOfFirstWebsite,initializeExternalCheck,keepWebsiteChoice,websiteCarriesCredentials} from './first-website.server.ts'
import type {Bindings} from './control.server.ts'

export const setupRedirect = () => new Response(null,{status:303,headers:{location:'/setup','cache-control':'no-store'}})
export async function firstRunComplete(env:Pick<Bindings,'DB'>){
 return Boolean(await env.DB.prepare('SELECT completed_at FROM uptime_first_run WHERE id=1').first())
}
const FORM_LIMIT=16384
// Read the native identity and optional website fields once, retaining the
// existing form-size limit and support for setup completion without a form.
async function typedSite(request:Request){
 if(!(request.headers.get('content-type')??'').toLowerCase().startsWith('application/x-www-form-urlencoded'))return new URLSearchParams()
 const text=await request.text(),form=new URLSearchParams(text);
 return text.length>FORM_LIMIT?null:form
}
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
  const address=configuredWebsite(env)
  await watchConfiguredWebsite(env,address);
  // The first location's name shows once its runner has reached Uptime: the place it runs from, or its generated name.
  const place=first.last_contact_at!==null?first.network_label:null;
  const {closed,line}=await firstWebsiteStatus(env);
  let profile={displayName:owner.operator.displayName,email:owner.operator.email,installationName:await installationName(env)},profileProblem='';
  let site:StartSite=closed?{summary:line}:{problem:line,entered:address&&!/[@?#]/.test(address)&&!websiteCarriesCredentials(address)?address:''},status=200
  if(request.method==='POST'){
   const form=await typedSite(request),typed=form?.get('skip')?'':(form?.get('start_url')??'').trim();
   let valid=form!==null;
   if(form){
    profile={displayName:form.get('displayName')??profile.displayName,email:form.get('email')??profile.email,installationName:form.get('installationName')??profile.installationName};
    try{validateDisplayName(profile.displayName);normalizeEmail(profile.email);validateInstallationName(profile.installationName)}catch{valid=false;profileProblem='Enter your name, a valid email address and an installation name.'}
   }
   if(valid){
    if(!closed&&line&&!typed&&!form?.has('skip'))return setupDocument(profile.displayName,site,400,{place,profile});
    if(!closed&&typed){
     const problem=await watchWebsite(env,typed,{kind:'operator',ref:owner.operator.id})
     if(problem)return setupDocument(profile.displayName,{entered:websiteCarriesCredentials(typed)?'':typed,problem},400,{place,profile})
     await alertOwnerOfFirstWebsite(env)
     site={summary:(await firstWebsiteStatus(env)).line}
    }
    try{
     const auth=operatorAuth(env);
     if(profile.email.trim().toLowerCase()!==owner.operator.email)await auth.changeEmail!(request,{email:profile.email});
     if(profile.displayName.trim()!==owner.operator.displayName)await auth.changeDisplayName!(request,{displayName:profile.displayName});
     await saveInstallationName(env,request,profile.installationName);
    }catch(error){
     const code=(error as {code?:string}).code;
     profileProblem=code==='email_in_use'?'That email already belongs to another account.':code==='step_up_required'?'Confirm your sign-in before changing your email. You can also continue with your current email and change it in Settings › People.':'Your details could not be saved. Check them and try again.';
     if(classifyStorage(error))throw error;
     const response=setupDocument(profile.displayName,site,400,{place,profile,profileProblem});return response;
    }
    await initializeExternalCheck(env)
    await env.DB.batch([keepWebsiteChoice(env),env.DB.prepare('INSERT INTO uptime_first_run(id,completed_at) VALUES(1,?) ON CONFLICT(id) DO NOTHING').bind(Date.now())])
    // With no monitors yet, setup lands on the new-monitor form ("Add your first monitor") rather than an empty list.
    const empty=!(await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first())
    return redirect(empty?'/app/monitors/new':'/app/monitors')
   }
   if(!closed)site={entered:websiteCarriesCredentials(typed)?'':typed,problem:form?line:'The setup form is too large.'};status=400
  }
  const response=setupDocument(owner.operator.displayName,site,status,{place,profile,profileProblem})
  return request.method==='HEAD'?new Response(null,{headers:response.headers}):response
 }catch(error){
  return authFailure(error)
 }
}
