/** A free Cloudflare plan lets one request ask D1 fifty times, and a batch counts once. Reads started together through this
 * database, without waiting for each other, leave as one batch, and what follows from their answers leaves as the next.
 * Only for reads. `most` bounds the batches of one request; `refuse` is what the next one throws. */
export function joinedReads(db:D1Database,most=Infinity,refuse=()=>Error('Too many database reads in one request')):D1Database{
 type Read={statements:D1PreparedStatement[];resolve:(results:D1Result<any>[])=>void;reject:(error:unknown)=>void}
 const plain=new WeakMap<object,D1PreparedStatement>()
 let waiting:Read[]=[],sending=false,sent=0
 async function send(){
  for(;;){
   // Whatever the last answers start gets on board first.
   await new Promise(resolve=>setTimeout(resolve))
   const reads=waiting;waiting=[]
   if(!reads.length){sending=false;return}
   try{
    if(++sent>most)throw refuse()
    const results=await db.batch<any>(reads.flatMap(read=>read.statements))
    let at=0
    for(const read of reads)read.resolve(results.slice(at,at+=read.statements.length))
   }catch(error){for(const read of reads)read.reject(error)}
  }
 }
 const ask=(statements:D1PreparedStatement[])=>new Promise<D1Result<any>[]>((resolve,reject)=>{
  waiting.push({statements,resolve,reject})
  if(!sending){sending=true;void send()}
 })
 const wrap=(statement:D1PreparedStatement):D1PreparedStatement=>{
  const joined={bind:(...values:unknown[])=>wrap(statement.bind(...values)),all:async()=>(await ask([statement]))[0],
   first:async(column?:string)=>{const row=(await ask([statement]))[0].results[0];return row?column===undefined?row:row[column]:null}}
  plain.set(joined,statement)
  return joined as unknown as D1PreparedStatement
 }
 return {prepare:(sql:string)=>wrap(db.prepare(sql)),batch:(statements:D1PreparedStatement[])=>ask(statements.map(s=>plain.get(s)!))} as unknown as D1Database
}
