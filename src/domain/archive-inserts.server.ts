import type {Bindings} from './control.server.ts'
// D1 takes a value of at most 2 MB, and a Worker a bounded number of statements for each request. Rows travel as one JSON
// value for each statement, so a table of thousands of rows takes a few statements.
const STATEMENT_BYTES=1_000_000
const encoder=new TextEncoder()
/** Values as JSON arrays of at most about a megabyte each. A single larger value stands alone. */
export function jsonChunks(values:unknown[]){
 const chunks:string[]=[];let open:string[]=[],size=0;
 for(const value of values){
  const text=JSON.stringify(value),bytes=encoder.encode(text).byteLength+1;
  if(open.length&&size+bytes>STATEMENT_BYTES){chunks.push(`[${open.join(',')}]`);open=[];size=0}
  open.push(text);size+=bytes;
 }
 if(open.length)chunks.push(`[${open.join(',')}]`);
 return chunks;
}
/** Keep the restore atomic while bounding the statements a large table takes. */
export function archiveInserts(env:Bindings,groups:Map<string,any[]>){
 const statements:D1PreparedStatement[]=[];
 for(const [name,rows]of groups){
  for(let offset=0;offset<rows.length;){
   const keys=Object.keys(rows[offset]),shape=keys.join(','),same=[];
   while(offset<rows.length&&Object.keys(rows[offset]).join(',')===shape)same.push(rows[offset++]);
   const conflict=name==='migrations'?'OR REPLACE ':['uptime_erasure_receipts','archive_history'].includes(name)?'OR IGNORE ':'';
   // Anonymous identities are monotonic across portable copies. Immutable
   // audit content is checked in the same restore batch before this merge.
   const merge=name==='uptime_audit'?` ON CONFLICT(id) DO UPDATE SET actor_kind=excluded.actor_kind,actor_ref=excluded.actor_ref WHERE uptime_audit.actor_kind='operator' AND excluded.actor_kind='anonymized'`:'';
   for(const chunk of jsonChunks(same.map(row=>keys.map(key=>row[key]))))
    statements.push(env.DB.prepare(`INSERT ${conflict}INTO ${name}(${shape}) SELECT ${keys.map((_,i)=>`json_extract(value,'$[${i}]')`).join(',')} FROM json_each(?) WHERE 1${merge}`).bind(chunk));
  }
 }
 return statements;
}
