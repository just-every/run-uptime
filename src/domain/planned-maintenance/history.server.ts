import type {AuthBindings} from '../operator-auth.server.ts'
import {sha} from '../runner-crypto.ts'

type Window={id:string;endsAt?:number}
export type WindowChange={revision:number;at:number;windows:Window[];principal:any}
export type EndMove={windowId:string;at:number;from:number;to:number;by:string;current:boolean}

/** The audit entry of a moved end has an ID that its monitor and revision give back, so the move can be read with its author. */
export async function endMoveReference(monitorId:string,revision:number){
 const hex=await sha(`maintenance-end:${monitorId}:${revision}`)
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-')
}
/** The revisions that changed this monitor's planned windows, oldest first, each with the windows it left. */
export async function windowChanges(env:AuthBindings,id:string):Promise<WindowChange[]>{
 const rows=(await env.DB.prepare(`SELECT c.revision,c.created_at,c.windows,a.principal FROM (
   SELECT revision,created_at,windows,LAG(windows,1,'[]') OVER (ORDER BY revision) AS prior FROM (
    SELECT revision,created_at,COALESCE(json_extract(definition,'$.maintenanceWindows'),'[]') AS windows FROM revisions WHERE monitor_id=?1)
  ) c LEFT JOIN uptime_agent_revisions a ON a.monitor_id=?1 AND a.revision=c.revision WHERE c.windows<>c.prior ORDER BY c.revision`)
  .bind(id).all<{revision:number;created_at:number;windows:string;principal:string|null}>()).results
 return rows.map(row=>({revision:row.revision,at:row.created_at,windows:JSON.parse(row.windows),principal:row.principal?JSON.parse(row.principal):null}))
}
/** Who moved the end of a planned window, when, and from what to what, oldest first, by the revision that did it. */
export async function endMoves(env:AuthBindings,id:string):Promise<Map<number,EndMove[]>>{
 const changes=await windowChanges(env,id),moved=new Map<number,EndMove[]>()
 for(const [index,change] of changes.entries()){
  const moves=change.windows.flatMap(window=>{
   const from=changes[index-1]?.windows.find(prior=>prior.id===window.id)?.endsAt,to=window.endsAt
   return from===undefined||to===undefined||from===to?[]:[{windowId:window.id,at:change.at,from,to,by:change.principal?.attribution?.label??'',
    // A window cancelled since and planned again under the same ID is another window.
    current:changes.slice(index).every(later=>later.windows.some(held=>held.id===window.id))}]
  })
  if(moves.length)moved.set(change.revision,moves)
 }
 const unnamed=new Map<string,EndMove[]>()
 for(const [revision,moves] of moved)if(moves.some(move=>!move.by))unnamed.set(await endMoveReference(id,revision),moves)
 if(unnamed.size){
  const saved=(await env.DB.prepare(`SELECT a.id,a.actor_kind,o.display_name FROM uptime_audit a LEFT JOIN oa_operators o ON a.actor_kind='operator' AND o.id=a.actor_ref
   WHERE a.id IN(SELECT value FROM json_each(?))`).bind(JSON.stringify([...unnamed.keys()])).all<{id:string;actor_kind:string;display_name:string|null}>()).results
  const names=new Map(saved.map(row=>[row.id,row.display_name??(row.actor_kind==='feature'?'An agent':'Former member')]))
  // A restored archive or an edit of the whole definition can leave no author to name.
  for(const [reference,moves] of unnamed)for(const move of moves)move.by=names.get(reference)??'Not recorded'
 }
 return moved
}
