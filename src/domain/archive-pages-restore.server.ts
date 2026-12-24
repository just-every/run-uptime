import {RESTORE_NOTES_BYTES,archiveRestoreAvailable,restore,restoreAvailableGuard} from './archive.server.ts'
import {notErased,productFence,rememberErasures,validateJournal} from './archive-fence.server.ts'
import {archiveInserts,jsonChunks} from './archive-inserts.server.ts'
import {assertArchiveInventory} from './archive-inventory.ts'
import {validateChecks} from './archive-monitor-validation.ts'
import {originalRecord,putBackPauses} from './archive-originals.ts'
import {PAGES_FORMAT,PAGE_PARTS,READ_VERSIONS,RECORDS_BYTES,type PagesHeader} from './archive-pages.server.ts'
import {projectRestore} from './archive-restore-projection.ts'
import {clock,columns,digest,object,shape,unique,type Tables} from './archive-schema.ts'
import {validateArchive,validateAudit} from './archive-validation.ts'
import {mutationGuard,type AuditActor} from './audit.server.ts'
import {dayMs} from './availability-backfill.server.ts'
import type {Bindings} from './control.server.ts'
import {hostedAvailabilityRecord} from './hosted-availability.server.ts'
// @ts-expect-error Maintained Base journal exports are portable JavaScript.
import {tombstone} from '@runeditrun/rer/modules/portability/journal'

// Brings a backup in pages back into an empty installation, one bounded piece for each request. The checks and the audit go to
// their own tables as they arrive. No monitor exists yet, so nothing shows them, checks anything or alerts, and nothing that a
// restore needs empty can be created meanwhile (migration 0128). The records wait as text. The last request adds them through the
// ordinary restore, in the one transaction that also ends this state: before it there is no restored installation, after it there
// is a whole one. A piece and the note that it arrived are one transaction too, so a stop at any moment loses nothing.
export class RestorePagesError extends Error{constructor(message:string,public status=409){super(message)}}
const refuse:(message:string,status?:number)=>never=(message,status)=>{throw new RestorePagesError(message,status)}
/** The answer when something is created while a restore is under way (the triggers of migration 0128). */
export const heldByRestore=(error:unknown)=>error instanceof Error&&error.message.includes('restore_under_way')
export const RESTORE_HELD='A restore from a backup in pages is under way. Finish or abandon it first.'
const CHUNK_CHARACTERS=500_000
const ABANDON={checks:2000,buckets:40,auditPages:4}

type Marker={id:string;started_at:number;header:string;later:string|null;source_identity:string|null;epoch:number|null}
type Piece={number:number;part:string;next:number|null;chain:string}
async function current(env:Bindings){
 const [markers,pieces]=await env.DB.batch<any>([env.DB.prepare('SELECT * FROM uptime_restores'),env.DB.prepare('SELECT number,part,next,chain FROM uptime_restore_pages ORDER BY number DESC LIMIT 1')])
 const marker=markers.results[0] as Marker|undefined
 return marker?{marker,last:pieces.results[0] as Piece,header:JSON.parse(marker.header) as PagesHeader}:null
}
type State=NonNullable<Awaited<ReturnType<typeof current>>>
const describe=({marker,last,header}:State)=>({id:marker.id,startedAt:marker.started_at,backup:{createdAt:header.createdAt,origin:header.origin??null},
 pieces:last.number,chain:last.chain,received:last.part==='end',abandoned:last.part==='abandoned'})
/** The restore under way: how many pieces it holds, and the digest of them all in order. */
export async function restoreState(env:Bindings){const state=await current(env);return {restore:state&&describe(state)}}

const link=(chain:string,piece:string)=>digest(chain+'\n'+piece)
/** The same backup always has the same restore id, so a finished restore can say so when its last answer was lost. */
const restoreId=(chain:string)=>[chain.slice(0,8),chain.slice(8,12),chain.slice(12,16),chain.slice(16,20),chain.slice(20,32)].join('-')
const finished=async(env:Bindings,id:string)=>!!await env.DB.prepare("SELECT 1 FROM uptime_audit WHERE id=? AND action='archive_restore'").bind(id).first()

function validateHeader(value:any):PagesHeader{
 if(object(value)&&value.format===PAGES_FORMAT&&!READ_VERSIONS.includes(value.version))refuse('This backup was saved by another version of Uptime. Save it again',400)
 if(!object(value)||value.format!==PAGES_FORMAT||Object.keys(value).some(key=>!['format','version','createdAt','parts','origin'].includes(key))||
  !Array.isArray(value.parts)||value.parts.map((item:any)=>item?.part).join(',')!==PAGE_PARTS.join(',')||
  value.parts.some((item:any)=>Object.keys(item).sort().join(',')!=='part,through'||!Number.isSafeInteger(item.through)||item.through<0)||
  value.origin!==undefined&&(typeof value.origin!=='string'||value.origin.length>300))refuse('This is not an Uptime backup in pages',400)
 clock(value.createdAt,'backup')
 return value
}

/** Begins, or finds the restore of the same backup that is already under way. */
export async function beginRestore(env:Bindings,input:any){
 const header=validateHeader(input.header),text=JSON.stringify(header),chain=await digest(text),id=restoreId(chain)
 const state=await current(env)
 if(state){
  if(state.marker.id!==id)refuse('A restore of another backup is under way. Finish it with its own file, or abandon it')
  if(input.laterJournal!==undefined&&validateJournal(input.laterJournal).epoch!==(state.marker.later&&JSON.parse(state.marker.later).epoch))refuse('This restore began without this erasure journal. Abandon it, and restore again with the journal')
  return {restore:describe(state)}
 }
 if(await finished(env,id))return {restore:null,restored:true}
 const later=input.laterJournal===undefined?null:validateJournal(input.laterJournal)
 await assertArchiveInventory(env.DB)
 if(!await archiveRestoreAvailable(env))refuse('Restore requires empty installation')
 await env.DB.batch([restoreAvailableGuard(env),
  env.DB.prepare('INSERT INTO uptime_restores(singleton,id,started_at,header,later) VALUES(1,?,?,?,?)').bind(id,Date.now(),text,later&&JSON.stringify({sourceIdentity:later.sourceIdentity,epoch:later.epoch})),
  env.DB.prepare("INSERT INTO uptime_restore_pages(number,part,next,chain) VALUES(0,'begin',NULL,?)").bind(chain),
  ...later?rememberErasures(env,later.sourceIdentity,later.journal):[]])
 return restoreState(env)
}

/** Takes the next piece: some of the records' text, or one page. A piece that arrived before is not taken twice. */
export async function restorePiece(env:Bindings,input:any){
 const state=await underWay(env,input),{last}=state,number=input.number
 if(!Number.isSafeInteger(number)||number<1)refuse('A piece has a number',400)
 if(number<=last.number)return {restore:describe(state)}
 if(number!==last.number+1||last.part==='end')refuse('This piece does not follow the last one')
 if(input.records!==undefined)return recordsPiece(env,state,input)
 const page=input.page,expected=following(state)
 if(!object(page)||Object.keys(page).sort().join(',')!=='after,next,part,sha256,tables,through'||!object(page.tables))refuse('Invalid page',400)
 if(!expected||page.part!==expected.part||page.after!==expected.after||page.through!==expected.through||
  page.next!==null&&(!Number.isSafeInteger(page.next)||page.next<=page.after))refuse('This page does not follow the page before it',400)
 if(await digest(JSON.stringify(page.tables))!==page.sha256)refuse('This page was changed after it was saved',400)
 const {part,after,next}=page,chain=await link(last.chain,`${part}:${after}:${next}:${page.sha256}`)
 const tables=(...names:string[])=>{if(Object.keys(page.tables).sort().join(',')!==names.sort().join(',')||names.some(name=>!Array.isArray(page.tables[name])))refuse('Invalid page',400);return page.tables as Tables}
 const statements=part==='slots'?await checkStatements(env,state.marker,tables('slots','observations'))
  :part==='waiting_checks'||part==='packed_checks'?await packedStatements(env,state.marker,tables('packed_checks').packed_checks,state.header.createdAt)
  :part==='uptime_audit'?await auditStatements(env,state.marker,tables('uptime_audit').uptime_audit)
  :endStatements(state.marker,page.tables)
 await arrive(env,state,{number,part,next,chain},statements)
 return restoreState(env)
}
/** Which page comes next. A part that ends is followed by the one after it in the header. */
function following({last,header}:State){
 if(last.part==='begin'||last.part==='records'&&last.next!==null)return null
 const index=header.parts.findIndex(item=>item.part===last.part),part=last.next===null?header.parts[index+1]:header.parts[index]
 return part&&{...part,after:last.next??0}
}
async function underWay(env:Bindings,input:any){
 const state=await current(env)
 if(!state||input.restore!==state.marker.id)return refuse('This restore is not under way')
 if(state.last.part==='abandoned')refuse('This restore is being abandoned')
 return state
}
/** One piece in one transaction with the note that it arrived. Of two requests with the same piece, one is refused. */
async function arrive(env:Bindings,{marker,last}:State,piece:Piece,statements:D1PreparedStatement[]){
 try{
  await env.DB.batch([
   mutationGuard(env,'(SELECT MAX(number) FROM uptime_restore_pages)=? AND EXISTS(SELECT 1 FROM uptime_restores WHERE id=?)',[last.number,marker.id]),
   env.DB.prepare('INSERT INTO uptime_restore_pages(number,part,next,chain,audit_after) VALUES(?,?,?,?,(SELECT COALESCE(MAX(rowid),0) FROM uptime_audit))').bind(piece.number,piece.part,piece.next,piece.chain),
   ...statements,
   env.DB.prepare('UPDATE uptime_restore_pages SET audit_through=(SELECT COALESCE(MAX(rowid),0) FROM uptime_audit) WHERE number=?').bind(piece.number),
  ])
 }catch(error){
  if(error instanceof Error&&/UNIQUE constraint failed: (?:slots|observations)\./.test(error.message))refuse('This page holds a record under an identity that another record already has',400)
  throw error
 }
}

// The records are larger than one request may be, so their text comes in several. The last one brings their digest: only then can
// they be read. They are checked completely here, before the rest of the file is sent, and again when they are added.
async function recordsPiece(env:Bindings,state:State,input:any){
 const {marker,last}=state,text=input.records
 if(typeof text!=='string'||!text||text.length>CHUNK_CHARACTERS||!['begin','records'].includes(last.part)||last.part==='records'&&last.next===null)refuse('Invalid records',400)
 const done=input.sha256!==undefined,chain=await link(last.chain,`records:${await digest(text)}`)
 const held=await env.DB.prepare('SELECT COALESCE(SUM(length(CAST(body AS BLOB))),0) AS bytes FROM uptime_restore_records').first<number>('bytes')
 if(held!+text.length>RECORDS_BYTES+RESTORE_NOTES_BYTES)refuse(`The records take more than the ${RECORDS_BYTES/1024/1024} MiB that a restore takes`,400)
 const statements=[env.DB.prepare('INSERT INTO uptime_restore_records(position,body) VALUES(?,?)').bind(input.number,text)]
 if(done)statements.push(...await recordStatements(env,marker,await recordsText(env)+text,input.sha256))
 await arrive(env,state,{number:input.number,part:'records',next:done?null:1,chain},statements)
 return restoreState(env)
}
const recordsText=async(env:Bindings)=>(await env.DB.prepare('SELECT body FROM uptime_restore_records ORDER BY position').all<{body:string}>()).results.map(row=>row.body).join('')
async function readRecords(text:string){
 let payload:any;try{payload=JSON.parse(text)}catch{refuse('The records are not complete',400)}
 if(!object(payload)||!Object.hasOwn(payload,'pauses'))return {input:{payload,sha256:await digest(text)},paused:new Map<string,number>()}
 const {pauses,...rest}=payload,history=rest.productTables?.archive_history
 if(!object(rest.tables)||![rest.tables.monitors,rest.tables.revisions,history].every(Array.isArray))refuse('The records are not complete',400)
 const paused=await putBackPauses(rest.tables,pauses,history)
 return {input:{payload:rest,sha256:await digest(JSON.stringify(rest))},paused}
}
const laterOf=({later}:Marker)=>later===null?undefined:{...JSON.parse(later),journal:[]}
async function recordStatements(env:Bindings,marker:Marker,text:string,sha256:unknown){
 if(await digest(`{"payload":${text}}`)!==sha256)refuse('The records were changed after they were saved',400)
 const {input,paused}=await readRecords(text),tables=await validateArchive(input,{transfer:true}),fence=input.payload.erasureFence
 if(!fence||input.payload.selection||tables.uptime_audit.length)refuse('These are not the records of a backup in pages',400)
 const {archive_history}=await projectRestore(tables,[],Date.now(),{transfer:true,paused})
 await productFence(env,{...tables,archive_history},fence,laterOf(marker))
 const known={...marker,source_identity:fence.sourceIdentity as string,epoch:fence.epoch as number}
 return [env.DB.prepare('UPDATE uptime_restores SET source_identity=?,epoch=?').bind(fence.sourceIdentity,fence.epoch),
  // The revisions stand here from now on: every check that follows is read against the one it ran.
  ...archiveInserts(env,new Map([['revisions',tables.revisions]])),
  ...await checkStatements(env,known,tables,new Map(tables.revisions.map(row=>[`${row.monitor_id}:${row.revision}`,row]))),
  // The records were read against what the source had erased above. It is remembered last: the checks are guarded against a journal
  // that changed since they were read, and this one would look like that.
  ...rememberErasures(env,fence.sourceIdentity,fence.journal)]
}

async function revisionsOf(env:Bindings,rows:{monitor_id:string;revision:number}[]){
 const wanted=[...new Map(rows.map(row=>[`${row.monitor_id}:${row.revision}`,[row.monitor_id,row.revision]])).values()]
 const {results}=await env.DB.prepare(`SELECT r.monitor_id,r.revision,r.definition FROM json_each(?) w CROSS JOIN revisions r
  ON r.monitor_id=json_extract(w.value,'$[0]') AND r.revision=json_extract(w.value,'$[1]')`).bind(JSON.stringify(wanted)).all<any>()
 return new Map(results.map(row=>[`${row.monitor_id}:${row.revision}`,row]))
}
/** Refuses records that the source, or whoever holds a later journal, has erased. Most sources have erased nothing. */
async function fenced(env:Bindings,marker:Marker,message:string,keys:[string,Record<string,unknown>][]){
 const source=marker.source_identity!
 if(!await env.DB.prepare('SELECT 1 FROM rer_portability_journal WHERE source=? LIMIT 1').bind(source).first())
  return [mutationGuard(env,'NOT EXISTS(SELECT 1 FROM rer_portability_journal WHERE source=?)',[source])]
 const hashes:string[]=await Promise.all(keys.map(([table,key])=>tombstone(source,table,key)))
 for(const chunk of jsonChunks(hashes))
  if(await env.DB.prepare('SELECT 1 FROM rer_portability_journal WHERE source=? AND tombstone IN (SELECT value FROM json_each(?)) LIMIT 1').bind(source,chunk).first())refuse(message,400)
 return notErased(env,source,hashes)
}
const checkKeys=(slots:any[],observations:any[]):[string,Record<string,unknown>][]=>[...slots.map(row=>['slots',{id:row.id}] as [string,Record<string,unknown>]),...observations.map(row=>['observations',{id:row.id}] as [string,Record<string,unknown>])]
const pick=(table:string,row:any)=>Object.fromEntries(columns[table].map(column=>[column,row[column]]))
const original=(slot:any)=>originalRecord('slots',slot)

// The same check can come twice: the records hold the ones they name, and a check can finish, or move to its bucket, between two
// pages. A finished check stays as it first came. One that was still running then gives way to its later copy.
async function arrived(env:Bindings,ids:string[]){
 const {results}=await env.DB.prepare(`SELECT ${columns.slots.map(column=>'s.'+column).join(',')} FROM json_each(?) i CROSS JOIN slots s ON s.id=i.value`).bind(JSON.stringify(ids)).all<any>()
 const finished=new Set(results.filter(row=>row.status==='complete').map(row=>row.id)),open=results.filter(row=>row.status!=='complete')
 // The database holds a check that was queued or running as interrupted, with its original beside it.
 const originals=(await Promise.all(open.flatMap(row=>['running','queued'].map(status=>original({...row,status}))))).map(row=>row.id)
 const chosen='(SELECT value FROM json_each(?))',each=(rows:string[],sql:string)=>rows.length?[env.DB.prepare(sql).bind(JSON.stringify(rows))]:[]
 return {finished,replaced:[...each(open.map(row=>row.id),`DELETE FROM observations WHERE slot_id IN ${chosen}`),...each(open.map(row=>row.id),`DELETE FROM slots WHERE id IN ${chosen}`),
  ...each(originals,`DELETE FROM archive_history WHERE id IN ${chosen}`)]}
}

async function checkStatements(env:Bindings,marker:Marker,tables:Tables,revisions?:Map<string,any>){
 for(const name of ['slots','observations'])for(const row of tables[name])shape(row,columns[name],name)
 validateChecks(tables,revisions??await revisionsOf(env,tables.slots),Date.now())
 const guards=await fenced(env,marker,'The backup holds a check that was erased',checkKeys(tables.slots,tables.observations))
 const {finished,replaced}=await arrived(env,tables.slots.map(row=>row.id))
 const slots=tables.slots.filter(row=>!finished.has(row.id)).map(row=>({...pick('slots',row),lease_owner:'restored-inactive',lease_until:0})) as any[]
 const observations=tables.observations.filter(row=>!finished.has(row.slot_id)).map(row=>pick('observations',row)),originals:any[]=[]
 for(const row of slots)if(['running','queued'].includes(row.status)){originals.push(await original(row));row.status='interrupted'}
 return [...guards,...replaced,...storeChecks(env,slots,observations),...archiveInserts(env,new Map([['archive_history',originals]]))]
}
/** Checks as rows, with the availability records their reports read (hosted-availability.server.ts). */
function storeChecks(env:Bindings,slots:any[],observations:any[]){
 const scheduled=JSON.stringify(slots.filter(row=>!row.manual).map(row=>row.id))
 return [...archiveInserts(env,new Map([['slots',slots],['observations',observations]])),
  env.DB.prepare(`INSERT INTO availability_buckets(monitor_id,starts_at,slots)
   SELECT b.monitor_id,b.starts_at,jsonb_group_object(b.slot_key,b.record) FROM json_each(?) chosen CROSS JOIN availability_bucket_slots b ON b.slot_key=chosen.value
   WHERE EXISTS(SELECT 1 FROM observations WHERE slot_id=b.slot_key) GROUP BY b.monitor_id,b.starts_at
   ON CONFLICT(monitor_id,starts_at) DO UPDATE SET slots=jsonb_patch(slots,excluded.slots),version=excluded.version`).bind(scheduled),
  daysOf(env,`SELECT b.monitor_id,b.starts_at FROM json_each(?) chosen CROSS JOIN availability_bucket_slots b ON b.slot_key=chosen.value`,scheduled)]
}
// Days from before the availability buckets are rebuilt from rows when they are first read. These are complete as they are.
const daysOf=(env:Bindings,buckets:string,value:string)=>env.DB.prepare(`INSERT OR IGNORE INTO availability_bucket_history(monitor_id,day)
 SELECT DISTINCT monitor_id,starts_at-starts_at%?2 FROM (${buckets.replace('?','?1')}) WHERE starts_at<(SELECT day FROM availability_bucket_history WHERE monitor_id='' AND day>=0)`).bind(value,dayMs)

// Quiet checks go back to their buckets as they were, so a restored store is no larger than its source.
async function packedStatements(env:Bindings,marker:Marker,checks:any[],createdAt:number){
 for(const row of checks)shape(row,['id','monitor_id','revision','due_at','missed_count','attempts'],'packed check')
 unique(checks,row=>row.id,'packed check')
 const revisions=await revisionsOf(env,checks),definitions=new Map<string,any>(),slots:any[]=[],observations:any[]=[]
 for(const row of checks){
  const key=`${row.monitor_id}:${row.revision}`,definition=revisions.get(key)?.definition
  if(row.id!==`${key}:${row.due_at}`||definition===undefined||!Array.isArray(row.attempts))refuse('Invalid packed check',400)
  if(!definitions.has(key))definitions.set(key,JSON.parse(definition))
  if(row.attempts.length!==definitions.get(key).probes.length||row.attempts.some((o:any)=>!object(o)||o.attempt!==0||o.outcome!=='pass'||Object.hasOwn(o,'failureSnapshot')||!(o.startedAt<=createdAt)))refuse('Invalid packed check',400)
  slots.push({id:row.id,monitor_id:row.monitor_id,revision:row.revision,due_at:row.due_at,status:'complete',definition,lease_owner:'restored-inactive',lease_until:0,missed_count:row.missed_count,manual:0})
  observations.push(...row.attempts.map((o:any)=>({id:o.id,slot_id:row.id,probe:o.probe,attempt:o.attempt,evidence:JSON.stringify(o)})))
 }
 validateChecks({slots,observations},revisions,Date.now())
 const guards=await fenced(env,marker,'The backup holds a check that was erased',checkKeys(slots,observations))
 const {finished,replaced}=await arrived(env,slots.map(row=>row.id)),left=slots.filter(row=>!finished.has(row.id))
 // A reader finds a monitor's newest quiet check through a checkpoint that only a running installation has. The newest one is
 // therefore a row, which every reader looks at first.
 const newest=new Map<string,any>()
 for(const row of left)if(!(newest.get(row.monitor_id)?.due_at>=row.due_at))newest.set(row.monitor_id,row)
 const {results}=await env.DB.prepare(`SELECT i.value AS monitor_id,(SELECT MAX(due_at) FROM slots WHERE monitor_id=i.value) AS due_at FROM json_each(?) i`).bind(JSON.stringify([...newest.keys()])).all<any>()
 for(const row of results)if(row.due_at!==null&&row.due_at>=newest.get(row.monitor_id).due_at)newest.delete(row.monitor_id)
 const rows=[...newest.values()],apart=new Set(rows.map(row=>row.id)),attempts=new Map(checks.map(row=>[row.id,row.attempts]))
 const buckets=new Map<string,{monitor:string;starts:number;slots:Record<string,unknown>;checks:Record<string,unknown>}>()
 for(const slot of left)if(!apart.has(slot.id)){
  const definition=definitions.get(`${slot.monitor_id}:${slot.revision}`),width=bucketMs(definition.intervalMs),starts=Math.floor(slot.due_at/width)*width,key=`${starts}:${slot.monitor_id}`
  const bucket=buckets.get(key)??buckets.set(key,{monitor:slot.monitor_id,starts,slots:{},checks:{}}).get(key)!
  bucket.slots[slot.id]=hostedAvailabilityRecord(slot,{...definition,assignments:definition.assignments??{}},attempts.get(slot.id))
  // The claim it ran under is authority of its own installation, and stays there.
  bucket.checks[slot.id]=[0,slot.missed_count,{runnerId:'restored-inactive',deliveredAt:null,assignments:{},cronNextDueAt:null,attempts:attempts.get(slot.id),receivedTimes:{}}]
 }
 const full=[...buckets.values()]
 return [...guards,...replaced,
  ...jsonChunks(full.map(bucket=>[bucket.monitor,bucket.starts,bucket.slots,bucket.checks])).map(chunk=>env.DB.prepare(`INSERT INTO availability_buckets(monitor_id,starts_at,slots,checks)
   SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),jsonb(json_extract(value,'$[2]')),jsonb(json_extract(value,'$[3]')) FROM json_each(?) WHERE 1
   ON CONFLICT(monitor_id,starts_at) DO UPDATE SET slots=jsonb_patch(slots,excluded.slots),checks=CASE WHEN checks IS NULL THEN excluded.checks ELSE jsonb_patch(checks,excluded.checks) END,version=excluded.version`).bind(chunk)),
  daysOf(env,`SELECT json_extract(value,'$[0]') AS monitor_id,json_extract(value,'$[1]') AS starts_at FROM json_each(?)`,JSON.stringify(full.map(bucket=>[bucket.monitor,bucket.starts]))),
  ...rows.length?storeChecks(env,rows,observations.filter(row=>apart.has(row.slot_id))):[]]
}
/** bucketWidth of quiet-checks.ts, for a definition at hand. */
const bucketMs=(interval:number)=>interval<10_000?1_800_000:interval<20_000?3_600_000:interval<30_000?7_200_000:interval<60_000?10_800_000:21_600_000

async function auditStatements(env:Bindings,marker:Marker,rows:any[]){
 for(const row of rows)shape(row,columns.uptime_audit,'uptime_audit')
 validateAudit(rows)
 const people=[...new Set(rows.filter(row=>row.actor_kind==='operator').map(row=>row.actor_ref as string))]
 const guards=await fenced(env,marker,'The backup names a person who was erased',people.map(id=>['oa_operators',{id}]))
 // As in an ordinary restore: a row that is here already must say the same, except that a person may have been made anonymous.
 const same=(await Promise.all(jsonChunks(rows.map(row=>columns.uptime_audit.map(column=>row[column]))).map(async chunk=>{
  const differs=`SELECT 1 FROM json_each(?) v CROSS JOIN uptime_audit a ON a.id=json_extract(v.value,'$[0]') WHERE NOT (${columns.uptime_audit.map((column,index)=>['actor_kind','actor_ref'].includes(column)?null:`a.${column} IS json_extract(v.value,'$[${index}]')`).filter(Boolean).join(' AND ')}
   AND (a.actor_kind IS json_extract(v.value,'$[1]') AND a.actor_ref IS json_extract(v.value,'$[2]') OR a.actor_kind IN ('operator','anonymized') AND json_extract(v.value,'$[1]') IN ('operator','anonymized') AND 'anonymized' IN (a.actor_kind,json_extract(v.value,'$[1]'))))`
  if(await env.DB.prepare(differs+' LIMIT 1').bind(chunk).first())refuse('The backup contradicts the audit of this installation',400)
  return mutationGuard(env,`NOT EXISTS(${differs})`,[chunk])
 })))
 return [...guards,...same,...archiveInserts(env,new Map([['uptime_audit',rows.map(row=>pick('uptime_audit',row))]]))]
}

const ERASED='Something was erased while this backup was saved, and the file may still hold it. Save a new backup'
function endStatements(marker:Marker,tables:any):D1PreparedStatement[]{
 const {erasure}=tables
 if(Object.keys(tables).join(',')!=='erasure'||!object(erasure)||Object.keys(erasure).sort().join(',')!=='epoch,sourceIdentity')refuse('Invalid page',400)
 if(erasure.sourceIdentity!==marker.source_identity||erasure.epoch!==marker.epoch)refuse(ERASED,400)
 return []
}

/** Adds the records to the checks and the audit that arrived, and ends the restore, in one transaction. */
export async function finishRestore(env:Bindings,input:any,actor:AuditActor){
 const inactive={restored:true,enabled:false,executionReauthorizationRequired:true}
 if(typeof input.restore==='string'&&!await current(env)&&await finished(env,input.restore))return inactive
 const {marker,last}=await underWay(env,input)
 if(last.part!=='end')refuse('The backup has not arrived completely')
 const {input:records,paused}=await readRecords(await recordsText(env))
 return restore(env,records,undefined,{actor,transfer:true,laterJournal:laterOf(marker),pages:{id:marker.id,paused,
  brought:['revisions','slots','observations','archive_history','uptime_restores'],
  end:[mutationGuard(env,"(SELECT part FROM uptime_restore_pages ORDER BY number DESC LIMIT 1)='end' AND EXISTS(SELECT 1 FROM uptime_restores WHERE id=?)",[marker.id]),
   ...['uptime_restores','uptime_restore_pages','uptime_restore_records','revisions'].map(table=>env.DB.prepare('DELETE FROM '+table))]}})
}

/** Removes what a restore brought, a bounded piece for each request, and then the restore itself. Erasures stay remembered. */
export async function abandonRestore(env:Bindings){
 const state=await current(env)
 if(!state)return {abandoned:true}
 const guard=mutationGuard(env,'EXISTS(SELECT 1 FROM uptime_restores WHERE id=?)',[state.marker.id])
 if(state.last.part!=='abandoned')await env.DB.batch([guard,mutationGuard(env,'(SELECT MAX(number) FROM uptime_restore_pages)=?',[state.last.number]),
  env.DB.prepare("INSERT INTO uptime_restore_pages(number,part,next,chain) VALUES(?,'abandoned',NULL,?)").bind(state.last.number+1,state.last.chain)])
 const page=`SELECT number,audit_after,audit_through FROM uptime_restore_pages WHERE audit_through>audit_after ORDER BY number LIMIT ${ABANDON.auditPages}`,one=(table:string,limit:number,where='1')=>
  env.DB.prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE ${where} LIMIT ${limit})`)
 const results=await env.DB.batch([guard,
  one('observations',ABANDON.checks),one('slots',ABANDON.checks),one('archive_history',ABANDON.checks),one('revisions',ABANDON.checks),
  one('availability_buckets',ABANDON.buckets),one('availability_bucket_history',ABANDON.checks,"monitor_id<>''"),one('uptime_restore_records',4),
  env.DB.prepare(`DELETE FROM uptime_audit WHERE rowid IN (SELECT a.rowid FROM (${page}) p CROSS JOIN uptime_audit a ON a.rowid>p.audit_after AND a.rowid<=p.audit_through)`),
  env.DB.prepare(`DELETE FROM uptime_restore_pages WHERE number IN (SELECT number FROM (${page}))`),
 ])
 if(results.slice(1).some(result=>result.meta.changes>0))return {abandoned:false}
 await env.DB.batch([guard,env.DB.prepare('DELETE FROM uptime_restore_pages'),env.DB.prepare('DELETE FROM uptime_restores')])
 return {abandoned:true}
}
