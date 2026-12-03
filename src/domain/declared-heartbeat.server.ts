import type {AuthBindings} from './operator-auth.server.ts'
// @ts-ignore Shared with the Node deploy check.
import {declaredHeartbeats} from './declared-heartbeats.mjs'
// The owner may issue the key of a heartbeat monitor the deploy declares in UPTIME_DECLARED_HEARTBEATS without a fresh
// second factor, while the owner has no factor enrolled: setting that list needs the hosting account, and a factorless
// owner has no factor to prove, so the step-up could only be met by enrolling one. Only POST .../heartbeat-key
// qualifies, only by the owner, only for an existing heartbeat monitor whose exact name is declared. Once any factor
// is enrolled, and for every other monitor, route or person, the fresh step-up applies as before.
export async function ownersDeclaredHeartbeat(env:AuthBindings,request:Request,operatorId:string,baseRole:string,productRole:string){
 const declared=declaredHeartbeats(env.UPTIME_DECLARED_HEARTBEATS)
 const key=/^\/api\/monitors\/([^/]+)\/heartbeat-key$/.exec(new URL(request.url).pathname)
 if(!declared||!key||request.method!=='POST'||baseRole!=='owner'||productRole!=='owner')return false
 let id:string;try{id=decodeURIComponent(key[1])}catch{return false}
 const monitor=await env.DB.prepare("SELECT json_extract(definition,'$.type') type,json_extract(definition,'$.name') name FROM monitors WHERE id=?").bind(id).first<{type:string;name:string}>()
 if(!monitor||monitor.type!=='heartbeat'||!declared.has(monitor.name))return false
 return !await env.DB.prepare('SELECT 1 FROM uptime_mfa_factors WHERE operator_id=?').bind(operatorId).first()
}
