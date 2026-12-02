import {revisionStatements,type Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'
import {externalCheck,sameSite} from './external-check.server.ts'
import {assignDefinition} from './runner-registration.server.ts'
import {classifyStorage} from './storage-error.ts'
// @ts-ignore Shared monitor validation is JavaScript.
import {validateDefinition} from './policy.mjs'

export async function firstRunComplete(env:Pick<Bindings,'DB'>){
 return Boolean(await env.DB.prepare('SELECT 1 FROM uptime_first_run WHERE id=1').first())
}

// The request establishes authority. Only installation settings choose the site.
// Keep an existing monitor (including a paused one) and the company's canary.
async function firstMonitor(env:Bindings,site:string,now:number){
 const url=new URL(site)
 const exists=await env.DB.prepare("SELECT 1 FROM monitors WHERE json_extract(definition,'$.type')='http' AND json_extract(definition,'$.url')=? LIMIT 1").bind(url.href).first()
 if(exists)return []
 const external=await externalCheck(env)
 const needsCanary=!external.url||sameSite(url.href,external.url)
 const intervalMs=5*60_000
 const input={name:url.hostname.slice(0,100),url:url.href,network:'public',intervalMs,freshnessMs:3*intervalMs,
  ...(needsCanary?{canaryUrl:sameSite(url.href,'https://example.org/')?'https://example.com/':'https://example.org/'}:{})}
 const definition=await assignDefinition(env,validateDefinition(input,[]),input,external)
 const revision=await revisionStatements(env,definition,null,crypto.randomUUID(),now,{kind:'feature',ref:'installation-setup'})
 return [mutationGuard(env,'(SELECT url FROM external_check WHERE id=1) IS ?',[external.url]),...revision.statements]
}

export async function finishProvisionedFirstRun(env:Bindings,{requireProfile=false}={}){
 if(env.UPTIME_FIRST_RUN==='review'||await firstRunComplete(env))return
 const email=env.OWNER_EMAIL!.trim().toLowerCase()
 const owner="EXISTS(SELECT 1 FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id WHERE o.role='owner' AND o.status='active' AND o.email=?)"
 const profile="EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=0 AND json_extract(document,'$.email')=?)"
 const admission=requireProfile?owner+' AND '+profile:owner
 const args=requireProfile?[email,email]:[email]
 // A profile may arrive before the owner claim, or detach an installation.
 if(requireProfile&&!await env.DB.prepare('SELECT 1 WHERE '+admission).bind(...args).first())return
 const now=Date.now()
 const monitor=env.UPTIME_START_URL?await firstMonitor(env,env.UPTIME_START_URL,now):[]
 try{
  await env.DB.batch([
   mutationGuard(env,admission+' AND NOT EXISTS(SELECT 1 FROM uptime_first_run WHERE id=1)',args),
   ...monitor,
   env.DB.prepare('INSERT INTO uptime_first_run(id,completed_at) VALUES(1,?)').bind(now),
  ])
 }catch(error){
  if(classifyStorage(error)?.class==='guard_conflict'&&await firstRunComplete(env))return
  throw error
 }
}
