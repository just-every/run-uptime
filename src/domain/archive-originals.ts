import {clock,columns,digest,object,type Tables} from './archive-schema.ts'

// A restore pauses or closes records and keeps the original of each beside its inactive copy. The copy follows from the original
// by one rule, `inactiveRecord`. A backup in pages therefore carries a record that nobody changed since then once, as its
// original, and the next restore makes the same copy and keeps the same original again. So a restored installation needs no more
// room in a backup than the one it came from, however often it is restored. Its database, and every other archive, holds both.
const INACTIVE_STATE=JSON.stringify({state:'Unknown',confirmedFailure:false,notificationOpen:false})

/** A record as a restore leaves it. A monitor that changes this way also gets a revision of its own. */
export function inactiveRecord(name:string,row:any){
 const copy={...row};
 if(name==='monitors'){const definition=JSON.parse(row.definition);definition.enabled=false;copy.definition=JSON.stringify(definition);copy.state=INACTIVE_STATE}
 if(name==='slots'&&['running','queued'].includes(row.status))copy.status='interrupted';
 if(name==='outbox'){copy.status='imported-inactive';copy.lease_until=0;copy.receipt=null}
 if(name==='notification_destinations'){copy.enabled=0;if(row.deleted_at!==null)copy.address=null}
 if(name==='notification_jobs'){copy.state='imported-inactive';copy.code='imported_inactive'}
 if(name==='integration_deliveries'&&['queued','sending'].includes(row.state))copy.state='rejected';
 return copy;
}
export async function originalRecord(name:string,row:any){const record=JSON.stringify(row);return {id:await digest(`${name}\n${record}`),table_name:name,record}}
const pick=(table:string,row:any)=>Object.fromEntries(columns[table].map(column=>[column,row[column]]))
const same=(table:string,a:any,b:any)=>columns[table].every(column=>a[column]===b[column])

/** What the originals do not say about the revisions that restores made. Monitors are named by their place in the records:
 * `untouched` holds [time of the restore, first, last] for monitors that are still as it left them, `changed` holds
 * [monitor, original revision, time of the restore, next_due, state] for the original of one that somebody changed since. */
export type Pauses={untouched:[number,number,number][];changed:[number,number,number,number,string][]}

/** Puts originals in the place of their untouched copies. Returns what else a restore needs, and the revisions it makes again. */
export function leaveOutCopies(t:Tables){
 const names=['monitors','outbox','notification_destinations','notification_jobs','integration_deliveries'],placed=new Set<any>(),made=new Set<any>();
 const rows=new Map(names.map(name=>[name,new Map(t[name].map((row,index)=>[row.id,{row,index}]))]));
 const revisions=new Map(t.revisions.map(row=>[`${row.monitor_id}:${row.revision}`,row])),pauses:Pauses={untouched:[],changed:[]};
 t.archive_history=t.archive_history.filter(({table_name:name,record})=>{
  if(!rows.has(name))return true;
  const original=JSON.parse(record),current=rows.get(name)!.get(original.id);
  if(!current||JSON.stringify(original)!==record)return true;
  const copy=inactiveRecord(name,original);
  if(same(name,copy,original))return true;
  let pause:any;
  if(name==='monitors'){
   pause=revisions.get(`${original.id}:${original.revision+1}`);
   if(!pause||made.has(pause)||pause.definition!==copy.definition)return true;
   copy.revision=pause.revision;
  }
  if(!placed.has(current.row)&&same(name,copy,current.row)){
   placed.add(current.row);t[name][current.index]=original;
   if(pause)pauses.untouched.push([pause.created_at,current.index,current.index]);
  }else if(pause&&revisions.get(`${original.id}:${original.revision}`)?.definition===original.definition&&JSON.stringify(pick(name,original))===record)
   pauses.changed.push([current.index,original.revision,pause.created_at,original.next_due,original.state]);
  else return true;
  if(pause)made.add(pause);
  return false;
 });
 // The original of a second restore can stand on the revision that the first one made.
 pauses.changed.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 pauses.untouched=pauses.untouched.sort((a,b)=>a[1]-b[1]).reduce((ranges:Pauses['untouched'],[at,index])=>{
  const last=ranges.at(-1);
  if(last&&last[0]===at&&last[2]===index-1)last[2]=index;else ranges.push([at,index,index]);
  return ranges;
 },[]);
 return {pauses,made};
}

/** Adds the revisions and originals that `leaveOutCopies` left out. Returns the revision each untouched monitor was paused with. */
export async function putBackPauses(t:Tables,pauses:Pauses,history:any[]){
 const invalid=():never=>{throw Error('Invalid pauses in the records')},paused=new Map<string,number>();
 if(!object(pauses)||Object.keys(pauses).sort().join(',')!=='changed,untouched'||![pauses.untouched,pauses.changed].every(Array.isArray))invalid();
 const revisions=new Map(t.revisions.map(row=>[`${row.monitor_id}:${row.revision}`,row]));
 const pause=(original:any,at:number)=>{
  const revision=original.revision+1,key=`${original.id}:${revision}`;clock(at,'pause');
  if(revisions.has(key))invalid();
  const row={monitor_id:original.id,revision,definition:inactiveRecord('monitors',original).definition,created_at:at};
  revisions.set(key,row);t.revisions.push(row);
  return revision;
 };
 for(const [index,revision,at,next_due,state]of pauses.changed){
  const id=t.monitors[index]?.id,definition=revisions.get(`${id}:${revision}`)?.definition;
  if(definition===undefined)invalid();
  const original={id,revision,definition,next_due,state};
  history.push(await originalRecord('monitors',original));pause(original,at);
 }
 let next=0;
 for(const [at,first,last]of pauses.untouched){
  if(![first,last].every(Number.isSafeInteger)||first<next||last<first||last>=t.monitors.length)invalid();
  for(let index=first;index<=last;index++){const monitor=t.monitors[index];paused.set(monitor.id,pause(monitor,at))}
  next=last+1;
 }
 return paused;
}

// A check that was queued or running came back as interrupted, and its original is found by its digest. Its page of checks carries
// it as that original, so the records do not name it.
const CHECK_ROW=columns.slots.map(column=>'s.'+column).join(',')
/** The originals of these checks, by check, where a restore closed them. */
export async function checkOriginals(db:D1Database,slots:any[]){
 const originals=new Map<string,any>();
 for(const row of slots)if(row.status==='interrupted')for(const status of ['running','queued']){
  const original={...pick('slots',row),status,lease_owner:'restored-inactive',lease_until:0};
  originals.set((await originalRecord('slots',original)).id,original);
 }
 if(!originals.size)return new Map<string,{history:string;original:any}>();
 const {results}=await db.prepare('SELECT h.id FROM json_each(?) i CROSS JOIN archive_history h ON h.id=i.value').bind(JSON.stringify([...originals.keys()])).all<{id:string}>();
 return new Map(results.map(({id})=>[originals.get(id).id as string,{history:id,original:originals.get(id)}]));
}
/** The originals of checks that no page of checks can carry: the records keep those, and name their checks. */
export async function namedOriginals(db:D1Database){
 const {results}=await db.prepare(`SELECT h.id AS history,json_extract(h.record,'$.id') AS slot,${CHECK_ROW} FROM archive_history h LEFT JOIN slots s ON s.id=json_extract(h.record,'$.id') WHERE h.table_name='slots'`).all<any>();
 const carried=await checkOriginals(db,results.filter(row=>row.id!==null)),kept=results.filter(row=>carried.get(row.slot)?.history!==row.history);
 return {history:JSON.stringify(kept.map(row=>row.history)),slots:JSON.stringify(kept.map(row=>row.slot))};
}

// The event of an alert is the same text in its original, in its copy and in every job it made. The database leaves it out of the
// originals, so that reading a restored installation takes no more memory than reading the one it came from.
const alertOf=(alias:string,table:string)=>`LEFT JOIN ${table} ${alias} ON ${alias}.id=CASE WHEN h.table_name='${table}' THEN json_extract(h.record,'$.id') END AND ${alias}.event=json_extract(h.record,'$.event')`
/** The originals that the records carry; its value names those of checks. */
export const ORIGINALS_READ=`SELECT h.id,h.table_name,CASE WHEN o.id IS NULL AND j.id IS NULL THEN h.record ELSE json_set(h.record,'$.event',NULL) END AS record,o.id IS NOT NULL OR j.id IS NOT NULL AS shared
 FROM archive_history h ${alertOf('o','outbox')} ${alertOf('j','notification_jobs')} WHERE h.table_name<>'slots' OR h.id IN (SELECT value FROM json_each(?)) ORDER BY h.rowid`
/** Gives the originals their events back, each checked against its digest. */
export async function wholeOriginals(db:D1Database,t:Tables,read:any[]){
 const events=new Map(['outbox','notification_jobs'].map(name=>[name,new Map(t[name].map(row=>[row.id,row.event]))])),unlike:string[]=[];
 const originals=await Promise.all(read.map(async({id,table_name,record,shared})=>{
  if(!shared)return {id,table_name,record};
  const row=JSON.parse(record);row.event=events.get(table_name)!.get(row.id);
  const original=await originalRecord(table_name,row);
  if(original.id!==id)unlike.push(id);
  return {...original,id};
 }));
 // A record that was not written the way Uptime writes it is read as it stands.
 const stand=unlike.length?(await db.prepare('SELECT h.id,h.record FROM json_each(?) i CROSS JOIN archive_history h ON h.id=i.value').bind(JSON.stringify(unlike)).all<any>()).results:[];
 const whole=new Map(stand.map(row=>[row.id,row.record]));
 return originals.map(row=>whole.has(row.id)?{...row,record:whole.get(row.id)}:row);
}
