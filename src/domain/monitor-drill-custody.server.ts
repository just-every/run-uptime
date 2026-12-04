import type {Bindings} from './control.server.ts'
import {notificationKeyPresent} from './notification-credentials.server.ts'
// @ts-expect-error Maintained Base encryption primitive.
import {keyedHash,seal,unseal} from '../base/modules/operator-auth/identity/oidc/crypto.mjs'
import {equalSignature,sha256} from '../base/modules/integrations/core/crypto.ts'

const purpose='uptime-monitor-drill-bearer-v1'
const invalid=()=>Error('Drill credential unavailable')

async function key(env:Bindings){
 if(!notificationKeyPresent(env))throw invalid()
 return keyedHash(env.SESSION_SECRET,purpose,'aes-gcm')
}

export async function sealDrillCredential(env:Bindings,monitorId:string,bearer:string){
 if(!/^[a-f0-9]{64}$/.test(bearer))throw invalid()
 return seal(await key(env),JSON.stringify([purpose,monitorId]),bearer)
}

export async function readDrillCredential(env:Bindings,row:{monitor_id:string;ciphertext:string;credential_sha256:string}):Promise<string>{
 try{
  const bearer=await unseal(await key(env),JSON.stringify([purpose,row.monitor_id]),row.ciphertext)
  if(typeof bearer!=='string'||!/^[a-f0-9]{64}$/.test(bearer)||!equalSignature(await sha256(bearer),row.credential_sha256))throw invalid()
  return bearer
 }catch{throw invalid()}
}

export interface DrillBinding {
 monitor_id:string
 origin:string
 service:string
 environment:string
 route_id:string|null
 alert_id:string|null
 credential_sha256:string
 ciphertext:string
 parent_credential_id:string
}
