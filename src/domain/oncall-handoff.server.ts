import type {AuthBindings} from './operator-auth.server.ts'
import {validateDestination} from '../base/modules/integrations/core/destination.ts'
import {webhookInput} from './notification-webhook.ts'
// @ts-ignore Shared with the Node deploy check.
import {oncallHandoffUrl} from './oncall-handoff-url.mjs'
// The owner may add the company's own Oncall, the intake the deploy names in ONCALL_HANDOFF_URL, as a new "Oncall
// handoff" destination without a fresh second factor: setting that address needs the hosting account, so a stale
// session cannot aim it anywhere new. Only a create qualifies, only by the owner, only with the stored endpoint equal
// to the setting and the Oncall template's own checks passing (signed, scoped bearer, source naming the same intake
// key). Every other create, any change, rotate or erase still needs a fresh factor.
export function ownersOncallHandoff(env:AuthBindings,request:Request,input:any,baseRole:string,productRole:string){
 const intake=oncallHandoffUrl(env.ONCALL_HANDOFF_URL)
 if(!intake||baseRole!=='owner'||productRole!=='owner'||request.method!=='POST'||new URL(request.url).pathname!=='/api/notifications/destinations')return false
 if(!input||typeof input!=='object'||input.kind!=='webhook'||typeof input.url!=='string')return false
 try{
  // The same parse createDestination stores, so the compare is on the endpoint alerts will actually reach.
  const endpoint=validateDestination(input.url).href,webhook=webhookInput(input)
  return endpoint===intake.href&&webhook?.config.mode==='oncall'&&webhook.config.template.source===intake.pathname.slice('/api/ingress/'.length)
 }catch{return false}
}
