import {archive} from './archive.server.ts'
import {assertArchiveInventory} from './archive-inventory.ts'
import {columns,digest,type Tables} from './archive-schema.ts'
import type {Bindings} from './control.server.ts'

/** The tables that grow with every check. */
const PAGED_TABLES=['slots','observations','uptime_audit']
// The archive of a store that no single archive can hold, read in pages. `records` is the ordinary archive without its history
// tables. The history follows by row number, a bounded piece for each request, so checks and alerts go on between two pages.
// Nothing is kept on the server: whoever reads the pages keeps the positions, and may stop and go on at any time.
const PAGE_ROWS={slots:500,observations:500,uptime_audit:2000},PAGE_BYTES=1024*1024,PAGE_BUCKETS=2
export class ArchivePageError extends Error{status=400}

/** Where each part ends now. Later rows belong to a later backup. Reads one row for each part. */
export async function archivePages(env:Bindings){
 await assertArchiveInventory(env.DB)
 const createdAt=Date.now()
 const ends=await env.DB.batch<{through:number|null}>(PAGED_TABLES.map(name=>env.DB.prepare(`SELECT MAX(rowid) AS through FROM ${name}`)))
 // The order matters. A finished check can move from its rows to its bucket while the pages are read (stored-history.server.ts):
 // with the buckets last, and read to their end whenever that is, it is then in the backup twice, under one id, and never missing.
 return {format:'uptime-archive-pages',version:1,createdAt,parts:[{part:'records',through:0},
  ...PAGED_TABLES.map((part,index)=>({part,through:ends[index].results[0]?.through??0})),{part:'packed_checks',through:Number.MAX_SAFE_INTEGER}]}
}

/** Whether this person's export already left its receipt: one stands for the pages of five minutes, as one second factor does. */
export async function pagesNoted(db:D1Database,operatorId:string,now=Date.now()){
 return !!await db.prepare(`SELECT 1 AS noted FROM (SELECT action,actor_ref,occurred_at FROM uptime_audit ORDER BY rowid DESC LIMIT 200)
  WHERE action='access_export' AND actor_ref=? AND occurred_at>?`).bind(operatorId,now-5*60_000).first()
}

/** One page after row number `after`, up to `through`; `next` is where the following page starts, or null at the end. */
export async function archivePage(env:Bindings,part:string,after:number,through:number){
 if(![after,through].every(value=>Number.isSafeInteger(value)&&value>=0))throw new ArchivePageError('Archive page position must be a whole number')
 const page=part==='records'?{tables:await records(env),next:null}:part==='packed_checks'?await packed(env.DB,after,through)
  :part==='slots'||part==='observations'||part==='uptime_audit'?await rows(env.DB,part,after,through):null
 if(!page)throw new ArchivePageError('Unknown archive part')
 return {part,after,through,next:page.next,tables:page.tables,sha256:await digest(JSON.stringify(page.tables))}
}

async function records(env:Bindings){
 const {payload}=await archive(env,undefined,{transfer:true,without:PAGED_TABLES})
 return {payload}
}

// The widest column decides how many rows fit. The database adds the sizes up, so a page never leaves it larger than the bound.
const widest={slots:'length(definition)+COALESCE(length(hosted),0)',observations:'length(evidence)',uptime_audit:'200'}
async function rows(db:D1Database,part:keyof typeof widest,after:number,through:number){
 const {results}=await db.prepare(`SELECT * FROM (SELECT rowid AS _row,*,SUM(${widest[part]}+200) OVER (ORDER BY rowid) AS _bytes
   FROM (SELECT rowid,* FROM ${part} WHERE rowid>?1 AND rowid<=?2 ORDER BY rowid LIMIT ?3))
  WHERE _bytes<=?4 OR _row=(SELECT MIN(rowid) FROM ${part} WHERE rowid>?1) ORDER BY _row`).bind(after,through,PAGE_ROWS[part],PAGE_BYTES).all<any>()
 const tables:Tables=part==='slots'?expand(results):{[part]:results.map(row=>pick(part,row))}
 const last=results.at(-1)?._row
 return {tables,next:last===undefined||last>=through?null:last as number}
}

const pick=(table:string,row:any)=>Object.fromEntries(columns[table].map(column=>[column,row[column]]))
/** Slot rows as an archive carries them, with the attempts that some of them hold in themselves. */
function expand(slots:any[]):Tables{
 const tables:Tables={slots:[],observations:[]}
 for(const slot of slots){
  tables.slots.push({...pick('slots',slot),lease_owner:'restored-inactive',lease_until:0})
  for(const attempt of slot.hosted?JSON.parse(slot.hosted).attempts??[]:[])
   tables.observations.push({id:attempt.id,slot_id:slot.id,probe:attempt.probe,attempt:attempt.attempt,evidence:JSON.stringify(attempt)})
 }
 return tables
}

// Quiet checks (quiet-checks.ts) become the slots and observations they stand for. Those that still wait on their monitor come with
// the first page: the next Cron run may move them into a bucket, and buckets are read after that.
async function packed(db:D1Database,after:number,through:number){
 const page='SELECT rowid AS seq,monitor_id,checks FROM availability_buckets WHERE rowid>?1 AND rowid<=?2 ORDER BY rowid LIMIT ?3'
 const checks=(from:string,id:string,body:string)=>`SELECT ${id} AS id,monitor_id,${body} AS body FROM ${from}`
 const slot=(source:string)=>`SELECT q.id,q.monitor_id,CAST(substr(q.rest,1,instr(q.rest,':')-1) AS INTEGER) AS revision,CAST(substr(q.rest,instr(q.rest,':')+1) AS INTEGER) AS due_at,
   'complete' AS status,json_extract(q.body,'$[1]') AS missed_count,0 AS manual,json_extract(q.body,'$[2]') AS hosted
  FROM (SELECT *,substr(id,length(monitor_id)+2) AS rest FROM (${source})) q`
 const [found,position,definitions,waiting]=await db.batch<any>([
  db.prepare(slot(checks(`(${page}) b CROSS JOIN json_each(b.checks) c`,'c.key','c.value'))).bind(after,through,PAGE_BUCKETS),
  db.prepare(`SELECT MAX(seq) AS seq,COUNT(*) AS buckets FROM (${page})`).bind(after,through,PAGE_BUCKETS),
  db.prepare(`SELECT monitor_id,revision,definition FROM revisions WHERE monitor_id IN (SELECT monitor_id FROM (${page}))
   OR (?1=0 AND monitor_id IN (SELECT id FROM monitors WHERE hosted_availability_tail<>'{}'))`).bind(after,through,PAGE_BUCKETS),
  ...(after===0?[db.prepare(slot(checks(`(SELECT id AS monitor_id,hosted_availability_tail AS tail FROM monitors) m CROSS JOIN json_each(m.tail) t WHERE json_type(t.value,'$[8]')='array'`,'t.key',"json_extract(t.value,'$[8]')")))]:[]),
 ])
 const definition=new Map(definitions.results.map(row=>[row.monitor_id+':'+row.revision,row.definition]))
 const tables=expand([...waiting?.results??[],...found.results].map(row=>({...row,definition:definition.get(row.monitor_id+':'+row.revision)})))
 const {seq,buckets}=position.results[0]
 return {tables,next:buckets<PAGE_BUCKETS||seq>=through?null:seq as number}
}
