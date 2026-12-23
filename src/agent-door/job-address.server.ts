import type {Bindings} from '../domain/control.server.ts'

/** A running or paused job check whose check-in address does not exist (any more). An agent cannot make one, and the job
 * that calls an old address only sees a refusal, so the answer to every change says it. */
export async function jobAddressWarning(env:Bindings,id:string,definition:any):Promise<{code:string;reason:string}[]>{
 if(definition.type!=='heartbeat')return []
 const live=await env.DB.prepare('SELECT 1 FROM heartbeat_authority a JOIN checking_monitors m ON m.id=a.monitor_id AND m.revision=a.revision WHERE a.monitor_id=?').bind(id).first()
 if(live)return []
 const page=new URL('/app/monitors/'+encodeURIComponent(id),env.UPTIME_ORIGIN).href
 return [{code:'job_has_no_address',reason:`No job can check in here: this check has no check-in address, and any address it had before stopped working. Only the owner can make one. Ask the owner to open ${page}, choose Create or replace check-in URL… and confirm with their second factor. The address is shown once and goes at the end of the job. ${
  definition.enabled?'Until a job checks in, the state is Unknown, and once the expected period and grace are over Uptime alerts that the job was missed.':''}`.trim()}]
}
