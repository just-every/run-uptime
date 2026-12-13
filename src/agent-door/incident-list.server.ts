import {ToolRefusal} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
import {nativeIncidentPage} from '../domain/incident-list.server.ts'
import {sha} from '../domain/runner-crypto.ts'
import {authority,type Context} from './authority.server.ts'

type Request = {monitorId:string;from:number;to:number;limit?:number;cursor?:string}

export async function listIncidents(env:Bindings,ctx:Context,{monitorId,from,to,limit=50,cursor}:Request){
 const access=await authority(env,ctx,'read',[monitorId])
 const now=Date.now()
 if(from>=to||to>now)throw new ToolRefusal('invalid_range')
 const params=new URLSearchParams({monitor:monitorId,from:String(from),to:String(to),limit:String(limit)})
 // Keep the installation-wide outbox position private. The digest catches a
 // misplaced cursor. It grants no access, even to the anchor itself.
 const continuation=async(id:string)=>await sha(JSON.stringify([ctx.person.id,ctx.agent.id,ctx.clientId,monitorId,from,to,id]))+':'+id
 if(cursor!==undefined){
  const id=cursor.slice(cursor.indexOf(':')+1)
  if(!id||cursor!==await continuation(id))throw new ToolRefusal('invalid_cursor')
  const anchor=await env.DB.prepare("SELECT rowid AS position FROM outbox WHERE id=? AND monitor_id=? AND kind='trigger'")
   .bind(id,monitorId).first<{position:number}>()
  if(!anchor)throw new ToolRefusal('invalid_cursor')
  params.set('cursor',String(anchor.position))
 }
 const {page,more}=await nativeIncidentPage(env,params,now,access)
 const items=page.map(row=>({monitorId,triggerId:row.id,key:row.incidentKey,startedAt:row.startedAt,
  recoveryId:row.recoveryId,endedAt:row.endedAt,restored:row.status==='imported-inactive'}))
 return {from,to,limit,items,nextCursor:more?await continuation(items.at(-1)!.triggerId):null}
}
