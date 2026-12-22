import type {Bindings} from '../domain/control.server.ts'
import {slowRecipients} from '../domain/slow-recipients.server.ts'
import {authority,type Context} from './authority.server.ts'
// @ts-ignore Shared native role vocabulary.
import {permitted} from '../domain/role-permissions.mjs'

/** A saved slow policy that would tell nobody. Only a caller who can read alert routes learns where they lead. */
export async function slowWarning(env:Bindings,ctx:Context,id:string,definition:any){
 if(!definition.slow)return {}
 const access=await authority(env,ctx,'read',[id])
 if(access.kind==='credential'||access.scopes.length||!permitted(access.role,'settings_write'))return {}
 const {slow,probes}=definition,{reached,outagesOnly}=await slowRecipients(env,id,!slow.locations||slow.locations==='all'?probes:slow.locations)
 if(reached)return {}
 const why=outagesOnly?'The only destinations its notices could go to are Lamp and Oncall, and those take outages only.':'No destination that is switched on and usable takes its slow notices.'
 return {warnings:[{code:'slow_reaches_nobody',reason:`The slow policy is saved, but its notices will reach nobody. ${why} Add an email, Slack or other webhook destination in Settings › Alerts. An open slow event still shows as current.slow.`}]}
}
