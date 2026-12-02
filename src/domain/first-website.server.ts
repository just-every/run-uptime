// @ts-ignore Same credential policy as the setup command's redactor.
import {credentialValue} from '@runeditrun/rer/redaction'
import branding from '../branding.json' with {type:'json'}
import {grants,revisionStatements,type Bindings} from './control.server.ts'
import {assignDefinition} from './runner-registration.server.ts'
import {externalCheck} from './external-check.server.ts'
import {mutationGuard,type AuditActor} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {destinationStatements,singleEmailAddress} from './notification-destinations.server.ts'
import {ensureNotificationCustody} from './notification-credentials.server.ts'
import {sha} from './runner-crypto.ts'
// @ts-ignore Edition policy is JavaScript.
import {validateDefinition} from './policy.mjs'
// @ts-ignore Edition URL validation is JavaScript.
import {isLoopbackHostname,publicTarget} from './public-target.mjs'
// @ts-ignore Shared with the Node setup and deployment commands.
import {websiteReport,websiteReportSql} from './first-website-report.mjs'

const undecided='NOT EXISTS(SELECT 1 FROM uptime_first_website WHERE decided_at IS NOT NULL)'
const empty='NOT EXISTS(SELECT 1 FROM monitors)'
const closeChoice=`INSERT INTO uptime_first_website(id,added,decided_at) VALUES(1,0,?)
 ON CONFLICT(id) DO UPDATE SET added=0,decided_at=excluded.decided_at,problem=NULL,attempt_hash=NULL WHERE decided_at IS NULL`
export const keepWebsiteChoice=(env:Bindings)=>env.DB.prepare(closeChoice).bind(Date.now())

export function configuredWebsite(env:Bindings){
 return env.RER_DEMO==='1'?undefined:env.UPTIME_START_URL || (branding as {contact?:{website?:string}}).contact?.website
}

// The migration's default canary is also a common first website. Preserve a
// customized canary and the effective checks of existing monitors.
export async function initializeExternalCheck(env:Bindings){
 await env.DB.prepare(`INSERT INTO external_check(id,url,updated_at)
 SELECT 1,'https://example.org/',? WHERE ${empty} AND ${undecided}
 ON CONFLICT(id) DO UPDATE SET url=excluded.url,updated_at=excluded.updated_at
 WHERE external_check.url='https://example.com/'`).bind(Date.now()).run()
}

export function websiteCarriesCredentials(address:string){
 if(credentialValue(address))return true
 try{return credentialValue(decodeURIComponent(address))}catch{return false}
}

export async function watchWebsite(env:Bindings,address:string,actor:AuditActor){
 const choice=await env.DB.prepare('SELECT decided_at,attempt_hash,problem FROM uptime_first_website WHERE id=1').first<{decided_at:number|null;attempt_hash:string|null;problem:string|null}>()
 if(choice?.decided_at!=null)return
 if(await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first()){
  await keepWebsiteChoice(env).run()
  return
 }
 const hash=await sha(address)
 if(actor.kind==='feature'&&choice?.problem&&choice.attempt_hash===hash)return choice.problem
 try{
  if(websiteCarriesCredentials(address))throw Error('Use a public website URL without credentials.')
  const url=publicTarget(address.includes('://')?address:`https://${address}`)
  if(isLoopbackHostname(url.hostname))throw Error('The website must have a public address.')
  const input={name:url.hostname,url:url.href,intervalMs:60_000}
  const validated=validateDefinition(input,grants(env))
  await initializeExternalCheck(env)
  const canary=await externalCheck(env)
  const definition=await assignDefinition(env,validated,input,canary)
  const key=crypto.randomUUID(),now=Date.now()
  const {statements}=await revisionStatements(env,definition,null,key,now,actor)
  await env.DB.batch([
   mutationGuard(env,`${undecided} AND ${empty} AND (SELECT url FROM external_check WHERE id=1) IS ?`,[canary.url]),
   ...statements,
   // Until the configured owner is verified there are no recipients. Never
   // inherit other destinations that already exist or are added later.
   env.DB.prepare("INSERT INTO alert_routes(scope_kind,scope_value,mode,destination_ids,revision,updated_at) VALUES('monitor',?,'selected','[]',1,?)").bind(key,now),
   env.DB.prepare(`INSERT INTO uptime_first_website(id,added,monitor_id,decided_at) VALUES(1,1,?,?)
    ON CONFLICT(id) DO UPDATE SET added=1,monitor_id=excluded.monitor_id,decided_at=excluded.decided_at,problem=NULL,attempt_hash=NULL`).bind(key,now),
  ])
 }catch(error){
  const fault=classifyStorage(error)
  if(fault&&fault.class!=='guard_conflict')throw error
  if(fault&&await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first()){
   await keepWebsiteChoice(env).run()
   return
  }
  const problem=fault?'The installation changed while saving the website. Try again.':(error as Error).message
  const saved=await env.DB.prepare(`INSERT INTO uptime_first_website(id,problem,attempt_hash) VALUES(1,?,?)
   ON CONFLICT(id) DO UPDATE SET problem=excluded.problem,attempt_hash=excluded.attempt_hash WHERE decided_at IS NULL`).bind(problem,hash).run()
  if(saved.meta.changes)return problem
 }
}

export async function watchConfiguredWebsite(env:Bindings,website:string|undefined){
 if(website)await watchWebsite(env,website,{kind:'feature',ref:'first-website'})
 // The owner claim and the first readiness check can arrive in either order.
 await alertOwnerOfFirstWebsite(env)
}

export async function firstWebsiteStatus(env:Bindings){
 const row=await env.DB.prepare(websiteReportSql).first()
 return {closed:row?.added!=null,line:websiteReport(row)}
}

export async function alertOwnerOfFirstWebsite(env:Bindings){
 const email=env.OWNER_EMAIL?.trim().toLowerCase()
 if(!email)return
 // Bind only the initial empty route, once, to the account Base admitted.
 const eligible=`FROM uptime_first_website f
 JOIN alert_routes r ON r.scope_kind='monitor' AND r.scope_value=f.monitor_id
 JOIN oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
 WHERE f.id=1 AND r.mode='selected' AND r.revision=1 AND r.destination_ids='[]'
 AND o.email=? AND o.role='owner' AND o.status='active'`
 const row=await env.DB.prepare('SELECT f.monitor_id '+eligible).bind(email).first<{monitor_id:string}>()
 if(!row)return
 if(!singleEmailAddress(email)){
  const warning='Email alerts are unavailable. The configured owner address cannot receive mail.'
  await env.DB.prepare(`UPDATE uptime_first_website SET problem=? WHERE problem IS NOT ?
   AND EXISTS(SELECT 1 ${eligible} AND f.monitor_id=?)`).bind(warning,warning,email,row.monitor_id).run()
  return
 }
 await ensureNotificationCustody(env)
 const destination=await destinationStatements(env,{name:'Owner email',kind:'email',address:email})
 try{
  await env.DB.batch([
   mutationGuard(env,`EXISTS(SELECT 1 ${eligible} AND f.monitor_id=?)`,[email,row.monitor_id]),
   ...destination.statements,
   env.DB.prepare('UPDATE uptime_first_website SET problem=NULL WHERE monitor_id=?').bind(row.monitor_id),
   env.DB.prepare("UPDATE alert_routes SET destination_ids=?,revision=2,updated_at=? WHERE scope_kind='monitor' AND scope_value=?")
    .bind(JSON.stringify([destination.result.id]),Date.now(),row.monitor_id),
  ])
 }catch(error){if(classifyStorage(error)?.class!=='guard_conflict')throw error}
}
