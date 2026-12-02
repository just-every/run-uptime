import type {Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'
import {alertOwnerOfFirstWebsite,watchConfiguredWebsite} from './first-website.server.ts'
import {classifyStorage} from './storage-error.ts'

export async function firstRunComplete(env:Pick<Bindings,'DB'>){
 return Boolean(await env.DB.prepare('SELECT 1 FROM uptime_first_run WHERE id=1').first())
}

export async function finishProvisionedFirstRun(env:Bindings,{requireProfile=false}={}){
 if(env.UPTIME_FIRST_RUN==='review'||await firstRunComplete(env))return
 // Base verifies Business profiles against the current primary owner, even
 // when that owner has changed the email in the original setup answers.
 const primaryOwner=`SELECT o.email FROM oa_operators o LEFT JOIN oa_bootstrap b ON b.claim_id=o.id
  WHERE o.role='owner' AND o.status='active' ORDER BY b.claim_id IS NULL,o.created_at,o.id LIMIT 1`
 const admission=requireProfile
  ?`SELECT json_extract(document,'$.email') AS email FROM bs_settings WHERE singleton=1 AND stopped=0
    AND json_extract(document,'$.email')=(${primaryOwner})`
  :`SELECT o.email FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id
    WHERE o.role='owner' AND o.status='active' AND o.email=?`
 const args=requireProfile?[]:[env.OWNER_EMAIL!.trim().toLowerCase()]
 const owner=await env.DB.prepare(admission).bind(...args).first<{email:string}>()
 // An accepted profile can arrive before the owner is admitted or detach the installation.
 if(!owner){
  if(requireProfile)return
  throw Error('Active setup owner required')
 }

 // Use the same first-website decision as health and owner review. A target
 // refusal is logged and leaves the installation usable; storage faults retry.
 await watchConfiguredWebsite(env)
 if(env.UPTIME_START_URL)await alertOwnerOfFirstWebsite(env,owner.email)
 try{
  await env.DB.batch([
   mutationGuard(env,`(${admission})=? AND NOT EXISTS(SELECT 1 FROM uptime_first_run WHERE id=1)`,[...args,owner.email]),
   env.DB.prepare('INSERT INTO uptime_first_run(id,completed_at) VALUES(1,?)').bind(Date.now()),
  ])
 }catch(error){
  if(classifyStorage(error)?.class==='guard_conflict'&&await firstRunComplete(env))return
  throw error
 }
}
