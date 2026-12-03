import type {AuthBindings} from './operator-auth.server.ts'
import {validateDestination} from '../base/modules/integrations/core/destination.ts'
import {webhookInput} from './notification-webhook.ts'
// @ts-ignore Shared with the Node deploy check.
import {lampIntakeOrigin} from './lamp-intake-origin.mjs'
// Lamp's Connect Uptime address: a source ULID and the 32-byte base64url token Lamp made for it, nothing after.
const lampIntakePath=/^\/api\/intake\/[0-9A-Za-z]{26}\/[A-Za-z0-9_-]{43}$/
// The owner may connect the company's own Lamp, on the origin the deploy names in LAMP_INTAKE_ORIGIN, as a new
// webhook destination without a fresh second factor while the owner has no factor enrolled: setting that origin needs
// the hosting account, and a factorless owner has no factor to prove, so the step-up could only be met by enrolling
// one. Only a create qualifies, only by the owner, only with the stored endpoint on that origin at a Lamp intake
// address and in Uptime's default signed JSON (what Lamp's Connect Uptime asks for). Once any factor is enrolled, and
// for every other URL, format, change, rotate, erase or person, the fresh step-up applies as before.
export async function ownersLampDestination(env:AuthBindings,request:Request,input:any,operatorId:string,baseRole:string,productRole:string){
 const origin=lampIntakeOrigin(env.LAMP_INTAKE_ORIGIN)
 if(!origin||baseRole!=='owner'||productRole!=='owner'||request.method!=='POST'||new URL(request.url).pathname!=='/api/notifications/destinations')return false
 if(!input||typeof input!=='object'||input.kind!=='webhook'||typeof input.url!=='string')return false
 try{
  // The same parse createDestination stores, so the compare is on the endpoint alerts will actually reach.
  const endpoint=validateDestination(input.url)
  if(endpoint.href!==origin+endpoint.pathname||!lampIntakePath.test(endpoint.pathname)||webhookInput(input)!==undefined)return false
 }catch{return false}
 return !await env.DB.prepare('SELECT 1 FROM uptime_mfa_factors WHERE operator_id=?').bind(operatorId).first()
}
