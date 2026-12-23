import type {AuditRow, Evidence} from '../base/modules/agent-door/audit.ts'
import {recoverAudit} from '../base/modules/agent-door/audit.ts'
import type {SavedApproval, ApprovalMark} from '../base/modules/agent-door/approvals.ts'
import {REPLAY_WINDOW_MS} from '../base/modules/agent-door/erasure.ts'
import {preparedBy} from '../base/modules/agent-door/people.ts'
import {retire} from '../base/modules/agent-door/retired-refs.ts'
import {openReview} from '../base/modules/agent-door/reviews.ts'
import type {CallResult, Principal, Runtime, ToolContext, ToolDefinition} from '../base/modules/agent-door/types.ts'

// A claim alone never proves execution. Only an opted-in tool's transactional
// witness may recover a result. The pipeline applies normal completed-call
// classification, authority and current policy before publishing this outcome.
export async function committedResult(rt:Runtime,tool:ToolDefinition,args:Record<string,unknown>,ctx:ToolContext,claim:{decision_id:string;created_at:number;outcome:string|null}){
 if(!tool.committedResult||rt.now()>=claim.created_at+REPLAY_WINDOW_MS)return null
 const cached:CallResult|null=claim.outcome&&JSON.parse(claim.outcome)
 if(cached&&cached.outcome!=='pending'&&!['execution_failed','approval_uncertain'].includes(cached.code??''))return null
 const admission=await rt.options.db.prepare('SELECT row,evidence FROM agent_door_audit WHERE id=?').bind(claim.decision_id).first<{row:string;evidence:string}>()
 if(!admission)return null
 const row:AuditRow=JSON.parse(admission.row)
 if(row.tombstone||row.tool!==tool.name||row.sponsor.id!==ctx.person.id||row.agent.id!==ctx.agent.id||row.consent!==(ctx.consent??null)||row.client_id!==(ctx.clientId??null))return null
 const data=await tool.committedResult(args,{...ctx,operationId:row.operation_id})
 if(data===null)return null
 const decision={id:row.id,revision:row.revision,disposition:row.decision,classes:row.classes.map((c,i)=>({...c,...row.rules[i]})),...(row.company_policy?{company_policy:row.company_policy}:{})}
 const result:CallResult={outcome:'done',decision,result:data,untrusted:tool.untrusted}
 let executionId=row.id, approvalId:string|undefined
 if(row.decision==='approval'){
  const entry=await rt.options.db.prepare(`SELECT id,saved,approvals FROM agent_door_approvals
   WHERE json_extract(saved,'$.decision_id')=? AND json_extract(result,'$.outcome') IS NOT 'done' AND state IN ('executing','executed','refused','uncertain')`).bind(row.id).first<{id:string;saved:string;approvals:string}>()
  const execution=await rt.options.db.prepare("SELECT id FROM agent_door_audit WHERE json_extract(row,'$.decision_id')=? AND json_extract(row,'$.tool')=?").bind(row.id,tool.name).first<{id:string}>()
  if(!entry||!execution)return null
  const saved:SavedApproval=JSON.parse(entry.saved),marks:ApprovalMark[]=JSON.parse(entry.approvals)
  if(!saved.approvers.every(ref=>marks.some(m=>m.ref===ref)))return null
  executionId=execution.id;approvalId=entry.id
  result.approval=saved.result.approval;result.requestState=saved.result.requestState;result.execution_id=executionId
  result.receipt={id:executionId,decision_id:row.id,approval_id:entry.id,prepared_by:preparedBy(saved.principal),approved_by:[...new Set(marks.map(m=>m.person))]}
 }
 return {result,async publish(principal:Principal,key:string){
  if(row.decision==='review'){
   const evidence:Evidence=JSON.parse(admission.evidence)
   result.review=await openReview(rt,tool.name,principal,row.id,evidence,undefined,ctx.door,undefined,row.id)
  }
  const stored=await retire(rt.options.db,result)
  const writes=[rt.options.db.prepare(`UPDATE agent_door_calls SET state='done',outcome=${stored.sql},expires_at=coalesce(expires_at,?)
   WHERE agent=? AND key=? AND decision_id=? AND outcome IS ?`).bind(stored.value,claim.created_at+REPLAY_WINDOW_MS,ctx.agent.id,key,row.id,claim.outcome)]
  if(approvalId)writes.push(rt.options.db.prepare(`UPDATE agent_door_approvals SET state='executed',result=${stored.sql}
   WHERE id=? AND state IN ('executing','refused','uncertain') AND json_extract(saved,'$.tombstone') IS NULL`).bind(stored.value,approvalId))
  await rt.options.db.batch(writes)
  await recoverAudit(rt,executionId,result,true)
 }}
}
