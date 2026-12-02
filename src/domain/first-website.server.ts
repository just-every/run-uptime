import {grants,revisionStatements,type Bindings} from './control.server.ts'
import {assignDefinition} from './runner-registration.server.ts'
import {mutationGuard,type AuditActor} from './audit.server.ts'
import {classifyStorage} from './storage-error.ts'
import {createDestination} from './notification-destinations.server.ts'
import {SELF_CHECK_REFUSAL} from './hosted-runner.ts'
// @ts-ignore Edition policy is JavaScript.
import {validateDefinition} from './policy.mjs'
// @ts-ignore Edition URL validation is JavaScript.
import {publicTarget} from './public-target.mjs'

// The company's website becomes the installation's first monitor, once. It is given at deploy as UPTIME_START_URL (the
// first health check after the deploy adds it) or typed by the owner on /setup. The monitor and the uptime_first_website
// row are one batch, so no later deploy, health check or setup adds it again, even after the owner deletes it. An
// installation that already has monitors keeps them exactly as they are and gets nothing added.
export const FIRST_WEBSITE_ACTOR:AuditActor={kind:'feature',ref:'first-website'}
export type FirstWebsite='added'|'kept'|'decided'
const decided=(env:Bindings)=>env.DB.prepare('SELECT added FROM uptime_first_website WHERE id=1').first<{added:number}>()

export async function watchWebsite(env:Bindings,address:string,actor:AuditActor):Promise<FirstWebsite>{
 if(await decided(env))return 'decided'
 if(await env.DB.prepare('SELECT 1 FROM monitors LIMIT 1').first()){
  await env.DB.prepare('INSERT INTO uptime_first_website(id,added,decided_at) VALUES(1,0,?) ON CONFLICT(id) DO NOTHING').bind(Date.now()).run()
  return 'kept'
 }
 // The console's own new-monitor defaults: GET, expect 200 after redirects, every minute. A hosted installation checks it
 // from the Worker; a local one from its first runner.
 const url=publicTarget(address).href,input={name:new URL(url).hostname,url}
 const definition=await assignDefinition(env,validateDefinition(input,grants(env)),input),key=crypto.randomUUID(),now=Date.now()
 const {statements}=await revisionStatements(env,definition,null,key,now,actor)
 try{
  await env.DB.batch([
   mutationGuard(env,'NOT EXISTS(SELECT 1 FROM uptime_first_website) AND NOT EXISTS(SELECT 1 FROM monitors)'),
   ...statements,
   env.DB.prepare('INSERT INTO uptime_first_website(id,added,decided_at) VALUES(1,1,?)').bind(now),
  ])
 }catch(error){
  // A racing health check or setup decided first.
  if(classifyStorage(error)?.class==='guard_conflict')return 'decided'
  throw error
 }
 return 'added'
}

// The deploy's website, from any health check or setup page. The demo seeds its own monitors. A hosted Worker cannot watch
// its own address: that refusal is logged and leaves the decision open, so setup still offers the box.
export async function watchConfiguredWebsite(env:Bindings){
 if(!env.UPTIME_START_URL||env.RER_DEMO==='1')return
 try{await watchWebsite(env,env.UPTIME_START_URL,FIRST_WEBSITE_ACTOR)}
 catch(error){if((error as Error).message!==SELF_CHECK_REFUSAL)throw error;console.error('first website not added: it is this installation\'s own address')}
}

// The deploy's website when a monitor watches it now, for setup to say so.
export async function watchedWebsite(env:Bindings){
 if(!env.UPTIME_START_URL)return undefined
 const url=publicTarget(env.UPTIME_START_URL).href
 return await env.DB.prepare("SELECT 1 FROM monitors WHERE json_extract(definition,'$.url')=? LIMIT 1").bind(url).first()?url:undefined
}

// When the first website was added and no alert destination exists yet, the owner finishing setup is told at the address
// they just signed in with, and nowhere else (MAIL_RECIPIENTS and the mail settings still decide whether mail is sent).
export async function alertOwnerOfFirstWebsite(env:Bindings,email:string){
 if((await decided(env))?.added!==1)return
 if(await env.DB.prepare('SELECT 1 FROM notification_destinations WHERE deleted_at IS NULL LIMIT 1').first())return
 await createDestination(env,{name:'Owner email',kind:'email',address:email})
}
