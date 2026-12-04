import type {Bindings} from './control.server.ts'
import type {ToolContext} from '../base/modules/agent-door/types.ts'
import {sha} from './runner-crypto.ts'

export async function disposableCreatorBinding(env:Bindings,ctx:ToolContext){
 if(!ctx.clientId||ctx.door!=='mcp'||!ctx.consent||!env.RER_OWNER_CLAIM_INSTALLATION_ID||!env.RER_OWNER_CLAIM_ISSUER)return null
 return sha(JSON.stringify([env.RER_OWNER_CLAIM_ISSUER,env.RER_OWNER_CLAIM_INSTALLATION_ID,ctx.origin,ctx.person.id,ctx.agent.id,ctx.clientId,ctx.consent]))
}

// Only a matching grant can attest its own work. Keep the activity ID without
// retaining a second copy of the acting person's identity or consent.
export function disposableActivity(env:Bindings,id:string,kind:'manual'|'route',activityId:string,binding:string){
 return env.DB.prepare(`INSERT INTO uptime_agent_disposable_activity(monitor_id,kind,activity_id)
  SELECT monitor_id,?,? FROM uptime_agent_disposable_monitors WHERE monitor_id=? AND creator_binding=?`)
  .bind(kind,activityId,id,binding)
}
