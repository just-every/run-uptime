// How large the installation's database is, without counting a table: COUNT(*) reads every row, and on a store of months it holds
// the database that checks and alerts wait for. The size comes with every answer of the database. The rows come from the first and
// the last row number of each table, two rows read, so a table that lost rows in between holds fewer than this says.
const names=`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' AND sql NOT LIKE '%WITHOUT ROWID%' ORDER BY name`
const span=(table:string)=>`SELECT (SELECT rowid FROM "${table}" ORDER BY rowid DESC LIMIT 1)-(SELECT rowid FROM "${table}" ORDER BY rowid LIMIT 1)+1 AS rows`
/** The largest D1 database there is. On the free plan a database ends at 500 MB. */
export const DATABASE_LIMIT_BYTES=10_000_000_000

export function databaseSize(meta:D1Meta){
 const size=(meta as {size_after?:number}).size_after
 return typeof size==='number'&&Number.isSafeInteger(size)&&size>0?size:null
}

export async function rowsAtMost(db:D1Database,tables:string[]){
 const found=await db.batch<{rows:number|null}>(tables.map(table=>db.prepare(span(table))))
 return new Map(tables.map((table,index)=>[table,found[index].results[0]?.rows??0]))
}

export async function storageSize(db:D1Database){
 const listed=await db.prepare(names).all<{name:string}>()
 const rows=await rowsAtMost(db,listed.results.map(({name})=>name))
 const databaseBytes=databaseSize(listed.meta)
 return {databaseBytes,limitBytes:DATABASE_LIMIT_BYTES,
  tables:[...rows].filter(([,count])=>count>0).sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).map(([table,count])=>({table,rowsAtMost:count}))}
}

/** Exact counts of small tables; a table that may hold more than `exact` rows is not counted but named in `atMost`. */
export async function boundedCounts(db:D1Database,tables:string[],exact=50_000){
 const most=await rowsAtMost(db,tables),small=tables.filter(table=>most.get(table)!<=exact)
 const counted=small.length?await db.batch<{n:number}>(small.map(table=>db.prepare(`SELECT COUNT(*) n FROM "${table}"`))):[]
 const exactly=new Map(small.map((table,index)=>[table,counted[index].results[0].n]))
 return {counts:Object.fromEntries(tables.map(table=>[table,exactly.get(table)??most.get(table)!])),atMost:tables.filter(table=>!exactly.has(table))}
}
