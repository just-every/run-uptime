import type {Bindings} from './control.server.ts'
import {sampleAlertRoute} from './alert-routes.server.ts'
import {lampIntakePath} from './lamp-receipt.ts'
import {readCredential,type NotificationCredential} from './notification-credentials.server.ts'

/** Lamp's intake and Oncall take confirmed outages only, so no slow notice is sent to them. */
export const takesOutagesOnly=(credential:NotificationCredential)=>credential.webhook?.config.mode==='oncall'||!credential.webhook&&lampIntakePath.test(new URL(credential.endpoint).pathname)
export async function lampDestinations(env:Bindings,ids:string[]){
 if(!ids.length)return new Set<string>()
 const rows=(await env.DB.prepare(`SELECT d.id AS destination,c.* FROM notification_destinations d JOIN notification_credentials c ON c.id=d.credential_id
  WHERE d.id IN(SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<any>()).results
 const lamp=await Promise.all(rows.map(async row=>{
  const credential=await readCredential(env,row,{repairUnavailable:false})
  return takesOutagesOnly(credential)?[row.destination as string]:[]
 }))
 return new Set(lamp.flat())
}
/** Who this monitor's slow notices would reach now, by the route and filters a real notice uses. */
export async function slowRecipients(env:Bindings,monitorId:string,regions:string[]){
 const {recipients}=await sampleAlertRoute(env,monitorId,{kind:'slow',regions,at:Date.now()},{readOnly:true})
 const ready=recipients.filter(contact=>contact.eligible)
 const lamp=await lampDestinations(env,ready.filter(contact=>contact.kind==='webhook'&&!contact.webhookTemplate).map(contact=>contact.id))
 const outagesOnly=ready.filter(contact=>lamp.has(contact.id)||contact.webhookTemplate?.mode==='oncall')
 return {reached:ready.length-outagesOnly.length,outagesOnly:outagesOnly.length}
}
