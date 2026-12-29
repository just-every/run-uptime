import type {CredentialAuthority} from './api-keys/model.server.ts'
import type {AuthBindings} from './operator-auth.server.ts'
import {auditStatement,mutationGuard} from './audit.server.ts'
import {auditsMutation} from './access-audit.server.ts'
import {accessFence,type Access,type AgentAccess} from './access.server.ts'
// Guard and audit each actual write in its own transaction. This also covers
// delayed import batches: a request-time JS check never authorizes later writes.
// Extra writes can need a receipt of their own. Checks alone do not turn
// assignment setup or other preparatory batches into monitor edits.
// Original statement results and changes() ordering remain unchanged.
// With `oneReceipt` the first committed write leaves the receipt for all that this database commits: the steps of a single
// admitted action, whose receipts would repeat one another. Every step still carries the authority guard and the checks.
export function authorizedDatabase(env:AuthBindings,access:Access|AgentAccess|CredentialAuthority,extra:(statements:{sql:string;values:any[]}[])=>D1PreparedStatement[]=()=>[],checks:D1PreparedStatement[]=[],oneReceipt=false):D1Database{
 let receipted=false
 return fencedDatabase(env.DB,async(statements,details)=>{
  const guard=accessFence(access),additional=extra(details.map(d=>({sql:d?.sql??'',values:d?.values??[]})))
  const audit=()=>auditStatement(env,{kind:'operator',ref:('kind' in access?access.kind==='agent'?access.operatorId:access.issuerId:access.session.operator.id)},`access_${access.action}`,'operator')
  const receipt=!(oneReceipt&&receipted)&&auditsMutation(access.action,details,additional.length>0)
  const result=await env.DB.batch([mutationGuard(env,guard.sql,guard.params),...statements,...additional,...checks,...(receipt?[audit()]:[])])
  // Only a committed batch leaves its receipt: after a refusal the next write still owes one.
  receipted||=receipt
  return result.slice(1,statements.length+1)
 })
}

type StatementInfo={statement:D1PreparedStatement;sql:string;write:boolean;values:any[]}
export function fencedDatabase(db:D1Database,writeBatch:(statements:D1PreparedStatement[],details:(StatementInfo|undefined)[])=>Promise<D1Result[]>):D1Database{
 const originals=new WeakMap<object,StatementInfo>()
 function commit(statements:D1PreparedStatement[]){
  const details=statements.map(s=>originals.get(s))
  return writeBatch(statements.map((s,i)=>details[i]?.statement??s),details)
 }
 function wrap(statement:D1PreparedStatement,write:boolean,sql:string,values:any[]=[]) :D1PreparedStatement{
  const wrapped=new Proxy(statement,{get(target,key){
   if(key==='bind')return (...values:any[])=>wrap(target.bind(...values),write,sql,values)
   if(write&&key==='run')return async()=>(await commit([wrapped]))[0]
   if(write&&key==='all')return async()=>(await commit([wrapped]))[0]
   if(write&&key==='first')return async(column?:string)=>{const row=(await commit([wrapped]))[0].results[0] as Record<string,unknown>|undefined;return row?(column?row[column]:row):null}
   const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
  }});originals.set(wrapped,{statement,write,sql,values});return wrapped
 }
 return new Proxy(db,{get(target,key){
  if(key==='prepare')return (sql:string)=>wrap(target.prepare(sql),!(/^\s*(?:SELECT|PRAGMA|EXPLAIN)\b/i.test(sql)||/^\s*WITH\b/i.test(sql)&&!/\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql)),sql)
  if(key==='batch')return (statements:D1PreparedStatement[])=>statements.length&&statements.every(s=>originals.get(s)?.write===false)?db.batch(statements.map(s=>originals.get(s)!.statement)):commit(statements)
  if(key==='exec')return ()=>{throw Error('Unstructured SQL is not an operator operation')}
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
}
// Exports can be entirely read-only, so explicitly commit an authority receipt
// before building the response. It contains no names, addresses, body or URL.
export async function auditAccess(env:AuthBindings,access:Access|CredentialAuthority){const fence=accessFence(access);await env.DB.batch([mutationGuard(env,fence.sql,fence.params),auditStatement(env,{kind:'operator',ref:('kind' in access?access.issuerId:access.session.operator.id)},`access_${access.action}`,'operator')])}
