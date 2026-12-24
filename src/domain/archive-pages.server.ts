import {archive} from './archive.server.ts'
import {assertArchiveInventory} from './archive-inventory.ts'
import {checkOriginals} from './archive-originals.ts'
import {columns,digest,type Tables} from './archive-schema.ts'
import type {Bindings} from './control.server.ts'

// A backup of a store that no single archive can hold, read in pages. `records` is an archive of everything that does not grow
// with each check. The checks and the audit follow by row number, a bounded piece for each request, so checks and alerts go on
// between two pages. Nothing is kept on the server: whoever reads the pages keeps the positions, and may stop and go on at any
// time. archive-pages-restore.server.ts takes the same pages back into an empty installation.
// Version 3 carries an untouched record that a restore made inactive once, as its original (archive-originals.ts). Version 2 holds
// both, and is read as before.
export const PAGES_FORMAT='uptime-archive-pages',PAGES_VERSION=3,READ_VERSIONS=[2,3]
export const PAGE_PARTS=['records','slots','uptime_audit','waiting_checks','packed_checks','end'] as const
export type PagePart=typeof PAGE_PARTS[number]
export type PagesHeader={format:string;version:number;createdAt:number;parts:{part:PagePart;through:number}[];origin?:string}
/** The records are checked, sealed and added in one request each, within the memory of a Worker, so their size is bounded when they are saved. */
export const RECORDS_BYTES=8*1024*1024
const PAGE_ROWS={slots:500,uptime_audit:2000},PAGE_BYTES=1024*1024,PAGE_BUCKETS=2,PAGE_MONITORS=20
export class ArchivePageError extends Error{status=400}

/** Where each part ends now. Later checks belong to a later backup. Reads one row for each part. */
export async function archivePages(env:Bindings):Promise<PagesHeader>{
 await assertArchiveInventory(env.DB)
 if(await env.DB.prepare('SELECT 1 FROM uptime_restores').first())throw new ArchivePageError('A restore is under way: finish or abandon it before a backup')
 const createdAt=Date.now()
 const ends=await env.DB.batch<{through:number|null}>(['slots','uptime_audit'].map(name=>env.DB.prepare(`SELECT MAX(rowid) AS through FROM ${name}`)))
 const [slots,audit]=ends.map(({results})=>results[0]?.through??0)
 // The order matters. A finished check can move from its rows to its bucket while the pages are read (stored-history.server.ts),
 // and one that waits on its monitor moves there soon: with the buckets last, such a check is in the backup twice, under one
 // id, and never missing.
 return {format:PAGES_FORMAT,version:PAGES_VERSION,createdAt,parts:[{part:'records',through:0},{part:'slots',through:slots},
  {part:'uptime_audit',through:audit},{part:'waiting_checks',through:createdAt},{part:'packed_checks',through:createdAt},{part:'end',through:0}]}
}

/** Whether this person's export already left its receipt: one stands for the pages of five minutes, as one second factor does. */
export async function pagesNoted(db:D1Database,operatorId:string,now=Date.now()){
 return !!await db.prepare(`SELECT 1 AS noted FROM (SELECT action,actor_ref,occurred_at FROM uptime_audit ORDER BY rowid DESC LIMIT 200)
  WHERE action='access_export' AND actor_ref=? AND occurred_at>?`).bind(operatorId,now-5*60_000).first()
}

/** One page after position `after`, up to `through`; `next` is where the following page starts, or null at the end. */
export async function archivePage(env:Bindings,part:string,after:number,through:number){
 if(![after,through].every(value=>Number.isSafeInteger(value)&&value>=0))throw new ArchivePageError('Archive page position must be a whole number')
 const page=part==='records'?{tables:{payload:(await archive(env,undefined,{transfer:true,recordsOnly:RECORDS_BYTES})).payload},next:null}
  :part==='slots'?await slots(env.DB,after,through):part==='uptime_audit'?await audit(env.DB,after,through)
  :part==='waiting_checks'?await waiting(env.DB,after,through):part==='packed_checks'?await packed(env.DB,after,through):part==='end'?{tables:{erasure:await erasure(env.DB)},next:null}:null
 if(!page)throw new ArchivePageError('Unknown archive part')
 return {part,after,through,next:page.next,tables:page.tables,sha256:await digest(JSON.stringify(page.tables))}
}

// What was erased up to a moment. When this is no longer what the records began with, something the file holds has been erased
// since, and the file must not bring it back.
const erasure=(db:D1Database)=>db.prepare('SELECT source_identity AS sourceIdentity,epoch FROM rer_portability_state WHERE id=1').first()

const pick=(table:string,row:any)=>Object.fromEntries(columns[table].map(column=>[column,row[column]]))
const bytes=(column:string)=>`COALESCE(length(CAST(${column} AS BLOB)),0)`
const position=(results:any[],through:number)=>{const last=results.at(-1)?._row;return last===undefined||last>=through?null:last as number}

// Each check with all its attempts, read in one transaction: a page never holds half a check. The database adds the sizes up, so
// a page never leaves it larger than the bound, unless a single check is.
async function slots(db:D1Database,after:number,through:number){
 const page=`SELECT * FROM (SELECT p.*,SUM(${bytes('definition')}+${bytes('hosted')}+200
    +(SELECT COALESCE(SUM(${bytes('o.evidence')}+200),0) FROM observations o WHERE o.slot_id=p.id)) OVER (ORDER BY _row) AS _bytes
   FROM (SELECT rowid AS _row,* FROM slots WHERE rowid>?1 AND rowid<=?2 ORDER BY rowid LIMIT ?3) p)
  WHERE _bytes<=?4 OR _row=(SELECT MIN(rowid) FROM slots WHERE rowid>?1)`
 const bind=[after,through,PAGE_ROWS.slots,PAGE_BYTES]
 const [found,made]=await db.batch<any>([db.prepare(`${page} ORDER BY _row`).bind(...bind),
  db.prepare(`SELECT o.* FROM (${page}) s CROSS JOIN observations o ON o.slot_id=s.id ORDER BY s._row,o.rowid`).bind(...bind)])
 const tables:Tables={slots:[],observations:made.results.map(row=>pick('observations',row))}
 for(const slot of found.results){
  tables.slots.push({...pick('slots',slot),lease_owner:'restored-inactive',lease_until:0})
  // Some rows hold their attempts in themselves.
  for(const attempt of slot.hosted?JSON.parse(slot.hosted).attempts??[]:[])
   tables.observations.push({id:attempt.id,slot_id:slot.id,probe:attempt.probe,attempt:attempt.attempt,evidence:JSON.stringify(attempt)})
 }
 const originals=await checkOriginals(db,tables.slots)
 tables.slots=tables.slots.map(row=>originals.get(row.id)?.original??row)
 return {tables,next:position(found.results,through)}
}

async function audit(db:D1Database,after:number,through:number){
 const {results}=await db.prepare('SELECT rowid AS _row,* FROM uptime_audit WHERE rowid>? AND rowid<=? ORDER BY rowid LIMIT ?').bind(after,through,PAGE_ROWS.uptime_audit).all<any>()
 return {tables:{uptime_audit:results.map(row=>pick('uptime_audit',row))} as Tables,next:position(results,through)}
}

// Quiet checks (quiet-checks.ts) as they are stored, without the definition of their revision, which is among the records: those
// that wait on their monitor, then those in the buckets. `through` is when the backup began. A check that started later is left
// out here as its row is left out of `slots`: otherwise the passing checks since then would be in the backup, and the failed
// ones between them not.
const waiting=(db:D1Database,after:number,through:number)=>quiet(db,after,through,PAGE_MONITORS,
 'SELECT rowid AS seq,id AS monitor_id,hosted_availability_tail AS held FROM monitors WHERE rowid>?1 ORDER BY rowid LIMIT ?2',"json_extract(c.value,'$[8]')","WHERE json_type(c.value,'$[8]')='array'")
const packed=(db:D1Database,after:number,through:number)=>quiet(db,after,through,PAGE_BUCKETS,
 'SELECT rowid AS seq,monitor_id,checks AS held FROM availability_buckets WHERE rowid>?1 AND starts_at<=?3 AND checks IS NOT NULL ORDER BY rowid LIMIT ?2','c.value')
async function quiet(db:D1Database,after:number,through:number,limit:number,page:string,body:string,where=''){
 const [found,end]=await db.batch<any>([
  db.prepare(`SELECT id,monitor_id,CAST(substr(rest,1,instr(rest,':')-1) AS INTEGER) AS revision,CAST(substr(rest,instr(rest,':')+1) AS INTEGER) AS due_at,
    json_extract(body,'$[1]') AS missed_count,json_extract(body,'$[2].attempts') AS attempts
   FROM (SELECT c.key AS id,b.monitor_id,substr(c.key,length(b.monitor_id)+2) AS rest,${body} AS body FROM (${page}) b CROSS JOIN json_each(b.held) c ${where}) WHERE ?3>=0`).bind(after,limit,through),
  db.prepare(`SELECT MAX(seq) AS seq,COUNT(*) AS rows FROM (${page}) WHERE ?3>=0`).bind(after,limit,through),
 ])
 const checks=found.results.map(row=>({...row,attempts:JSON.parse(row.attempts)})).filter(row=>row.attempts.every((attempt:any)=>attempt.startedAt<=through))
 return {tables:{packed_checks:checks} as Tables,next:end.results[0].rows<limit?null:end.results[0].seq as number}
}
