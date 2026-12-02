import {revisionStatements, type Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'
import {externalCheck, sameSite} from './external-check.server.ts'
import {assignDefinition} from './runner-registration.server.ts'
// @ts-ignore Shared monitor validation is JavaScript.
import {validateDefinition} from './policy.mjs'

export async function firstRunComplete(env:Pick<Bindings,'DB'>){
 return Boolean(await env.DB.prepare('SELECT completed_at FROM uptime_first_run WHERE id=1').first())
}

// The claim supplies authority. Only installation settings supply the target and name.
// A retry must never recreate a monitor that an operator edited or deleted.
export async function finishProvisionedFirstRun(env:Bindings){
 if(await firstRunComplete(env))return
 const now=Date.now(),site=env.UPTIME_START_URL,external=await externalCheck(env)
 const configured=external.url
 const independent=site&&sameSite(site,'https://example.org/')?'https://example.com/':'https://example.org/'
 const url=!configured||configured==='https://example.com/'?independent:configured
 const statements=[
  mutationGuard(env,"EXISTS(SELECT 1 FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id WHERE o.role='owner' AND o.status='active' AND o.email=?)",[env.OWNER_EMAIL!.trim().toLowerCase()]),
  env.DB.prepare('INSERT INTO uptime_first_run(id,completed_at) VALUES(1,?)').bind(now),
  mutationGuard(env,'(SELECT url FROM external_check WHERE id=1) IS ?',[configured]),
 ]
 if(url!==configured)statements.push(env.DB.prepare('INSERT INTO external_check(id,url,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET url=excluded.url,updated_at=excluded.updated_at').bind(url,now))
 if(site){
  const input={name:new URL(site).hostname.slice(0,100),url:site,network:'public'}
  const definition=await assignDefinition(env,validateDefinition(input,[]),input,{...external,url})
  const revision=await revisionStatements(env,definition,null,crypto.randomUUID(),now,{kind:'feature',ref:'installation-setup'})
  statements.push(...revision.statements)
 }
 try{await env.DB.batch(statements)}
 catch(error){if(!await firstRunComplete(env))throw error}
}
