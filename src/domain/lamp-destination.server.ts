import type {AuthBindings} from './operator-auth.server.ts'
import {validateDestination} from '../base/modules/integrations/core/destination.ts'
import {webhookInput} from './notification-webhook.ts'
// @ts-ignore Shared with the Node deploy check.
import {lampIntakeOrigin} from './lamp-intake-origin.mjs'
// Lamp's Connect Uptime address: a source ULID and the 32-byte base64url token Lamp made for it, nothing after.
const lampIntakePath=/^\/api\/intake\/[0-9A-Za-z]{26}\/[A-Za-z0-9_-]{43}$/
// True only for a webhook whose stored endpoint is a Lamp intake address on the origin the deploy names in
// LAMP_INTAKE_ORIGIN, in Uptime's default signed JSON (what Lamp's Connect Uptime asks for). Setting that origin needs
// the hosting account, so whoever passes this can only point alerts at the company's own Lamp.
export function lampIntakeDestination(env:Pick<AuthBindings,'LAMP_INTAKE_ORIGIN'>,input:any){
 const origin=lampIntakeOrigin(env.LAMP_INTAKE_ORIGIN)
 if(!origin||!input||typeof input!=='object'||input.kind!=='webhook'||typeof input.url!=='string')return false
 try{
  // The same parse createDestination stores, so the compare is on the endpoint alerts will actually reach.
  const endpoint=validateDestination(input.url)
  return endpoint.href===origin+endpoint.pathname&&lampIntakePath.test(endpoint.pathname)&&webhookInput(input)===undefined
 }catch{return false}
}
// The owner may connect the company's own Lamp as a new webhook destination without a fresh second factor while the
// owner has no factor enrolled: a factorless owner has no factor to prove, so the step-up could only be met by
// enrolling one. Only a create qualifies, only by the owner, only to lampIntakeDestination. Once any factor is
// enrolled, and for every other URL, format, change, rotate, erase or person, the fresh step-up applies as before.
// The owner's Business agent has its own door for the same address: uptime.destinations.connect_lamp.
export async function ownersLampDestination(env:AuthBindings,request:Request,input:any,operatorId:string,baseRole:string,productRole:string){
 if(baseRole!=='owner'||productRole!=='owner'||request.method!=='POST'||new URL(request.url).pathname!=='/api/notifications/destinations')return false
 if(!lampIntakeDestination(env,input))return false
 return !await env.DB.prepare('SELECT 1 FROM uptime_mfa_factors WHERE operator_id=?').bind(operatorId).first()
}
