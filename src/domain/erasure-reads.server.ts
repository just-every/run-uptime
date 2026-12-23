// What an erasure reads while it plans. The commit refuses when any row count of the installation changed since the plan
// began, so a plan that asks the database once per record is refused for as long as anything else writes, and a long history
// passes the number of queries Cloudflare lets one request make.

/** The rows of one batch, unless a single selection holds more by itself. */
const ROWS=500,STATEMENTS=200
type Selection={table:string;where:string;args:unknown[]}
async function batches(db:D1Database,statements:D1PreparedStatement[]):Promise<any[][]>{
 const out:any[][]=[]
 for(let at=0;at<statements.length;at+=STATEMENTS)out.push(...(await db.batch<any>(statements.slice(at,at+STATEMENTS))).map(result=>result.results))
 return out
}
export type Columns=Map<string,any[]>
/** The columns of each table. They stay as they are while a request runs, so they are read before the plan begins. */
export async function readColumns(db:D1Database,tables:string[]):Promise<Columns>{
 const columns=await batches(db,tables.map(table=>db.prepare(`PRAGMA table_info("${table}")`)))
 return new Map(tables.map((table,index)=>[table,columns[index]]))
}
/** The same database for Base's check of the agent tables, which asks for the columns of one table after another. */
export function answeringColumns(db:D1Database,columns:Columns):D1Database{
 return new Proxy(db,{get(target,key){
  if(key==='prepare')return (sql:string)=>{const known=columns.get(/^PRAGMA table_info\("(\w+)"\)$/.exec(sql)?.[1]??'');return known?{all:async()=>({results:known})}:target.prepare(sql)}
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
}
/** The selected rows and the primary key of each selection's table, in the order asked. */
export async function readSelections(db:D1Database,selections:Selection[],columns:Columns):Promise<{rows:any[];key:string[]}[]>{
 const primary=(table:string)=>columns.get(table)!.filter(column=>column.pk).sort((a,b)=>a.pk-b.pk).map(column=>column.name as string)
 const sizes=(await batches(db,selections.map(item=>db.prepare(`SELECT COUNT(*) n FROM ${item.table} WHERE ${item.where}`).bind(...item.args)))).map(([row])=>Number(row.n))
 const read=selections.map(item=>({rows:[] as any[],key:primary(item.table)}))
 let group:number[]=[],size=0
 const flush=async()=>{
  const answers=await batches(db,group.map(index=>db.prepare(`SELECT rowid AS _rowid_,* FROM ${selections[index].table} WHERE ${selections[index].where}`).bind(...selections[index].args)))
  group.forEach((index,at)=>{read[index].rows=answers[at]});group=[];size=0
 }
 for(const [index,n] of sizes.entries())if(n){if(group.length&&size+n>ROWS)await flush();group.push(index);size+=n}
 if(group.length)await flush()
 return read
}
/** Base's journal asks for the installation's source identity again for every erased record. It is one row that stays as it is
 * while the installation holds records, so it is asked once. */
export function rememberSourceIdentity(db:D1Database):D1Database{
 const asked=new Map<string,Promise<unknown>>()
 const once=(key:string,ask:()=>Promise<unknown>)=>{let answer=asked.get(key);if(!answer)asked.set(key,answer=ask());return answer}
 const remembered=(statement:D1PreparedStatement,sql:string):D1PreparedStatement=>new Proxy(statement,{get(target,key){
  if(key==='bind')return (...values:unknown[])=>remembered(target.bind(...values),sql)
  if(key==='run'||key==='first')return ()=>once(sql+key,()=>target[key]() as Promise<unknown>)
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
 return new Proxy(db,{get(target,key){
  if(key==='prepare')return (sql:string)=>/^(?:INSERT OR IGNORE INTO|SELECT \* FROM) rer_portability_state\b/.test(sql)?remembered(target.prepare(sql),sql):target.prepare(sql)
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
}
