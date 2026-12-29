// Local measurement after build:app. Full scans only on openShop's small, fresh Miniflare database.
// No database, URL, existing installation or other input can be supplied. Print aggregates only.
import assert from 'node:assert/strict';
import {readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {at,minute,openShop} from './shop-week-support.mjs';

const first=at('2026-11-02 09:00'),day=1440*minute,monitors=8,minutes=30;
const quote=name=>'"'+name.replaceAll('"','""')+'"';
const rows=(point,name)=>point.tables[name]?.[0]??0;
const bytes=(point,name)=>point.tables[name]?.[1]??0;
const audits=['agent_door_audit','uptime_audit'];

// Count each stored column value once. Blobs contribute their bytes, numbers their decimal text,
// strings their UTF-8 bytes and nulls zero. This excludes indexes, implicit rowids and page overhead.
async function inventory(db){
 const tables=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' ORDER BY name").all()).results;
 const info=await db.batch(tables.map(({name})=>db.prepare('PRAGMA table_info('+quote(name)+')')));
 return tables.map(({name},i)=>{
  const lengths=info[i].results.map(column=>'COALESCE(length(CAST('+quote(column.name)+' AS BLOB)),0)');
  return {name,sql:'SELECT COUNT(*) n,COALESCE(SUM('+lengths.join('+')+'),0) bytes FROM '+quote(name)};
 });
}

async function files(directory){
 const names=await readdir(directory,{recursive:true});
 const sizes=async suffix=>(await Promise.all(names.filter(n=>n.endsWith(suffix)).map(async n=>(await stat(join(directory,n))).size))).reduce((a,b)=>a+b,0);
 return {sqlite:await sizes('.sqlite'),wal:await sizes('.sqlite-wal')};
}

function rate(who,phase,before,after,units){
 const changes={};
 for(const table of new Set([...Object.keys(before.tables),...Object.keys(after.tables)])){
  const n=rows(after,table)-rows(before,table),b=bytes(after,table)-bytes(before,table);
  if(n||b)changes[table]=[n,b,Number((b/units).toFixed(2))];
 }
 console.log('RATE',JSON.stringify({who,phase,units,logical:after.logical-before.logical,allocated:after.allocated-before.allocated,changes}));
}

async function measure(who){
 let probes=0;
 const agent=who==='agent';
 const shop=await openShop({
  start:first,certificates:[],people:{owner:{name:'Jo Example',email:'jo@larkspur.example'}},
  world(){probes++;return {status:200,took:0}},
 });
 try{
  const inventoryRows=await inventory(shop.db);
  const point=async phase=>{
   const db=shop.db,records=await db.batch(inventoryRows.map(({sql})=>db.prepare(sql)));
   const tables={};
   let logical=0;
   records.forEach(({results:[{n,bytes}]},i)=>{
    if(n)tables[inventoryRows[i].name]=[n,bytes];
    logical+=bytes;
   });
   const detail=await db.prepare(`SELECT
    (SELECT COUNT(*) FROM availability_buckets b,json_each(b.checks)) packed,
    (SELECT COALESCE(SUM(length(slots)),0) FROM availability_buckets WHERE starts_at<?2) initialRollups,
    (SELECT COALESCE(SUM(length(checks)),0) FROM availability_buckets WHERE starts_at<?2) initialChecks,
    (SELECT COUNT(*) FROM monitors m,json_each(m.hosted_availability_tail) t WHERE json_type(t.value,'$[8]')='array') waiting,
    (SELECT COUNT(*) FROM uptime_agent_handoffs WHERE delivered_at IS NOT NULL AND principal='{}' AND args='{}') emptied,
    (SELECT COUNT(*) FROM agent_door_calls WHERE expires_at-created_at>=?1) replay,
    (SELECT COUNT(*) FROM agent_door_audit WHERE json_extract(row,'$.tool')='uptime.checks.dispatch') dispatch`).bind(30*day,first+day).first();
   const result={who,phase,probes,logical,allocated:records[0].meta.size_after,...await files(shop.stateDirectory),...detail,tableCount:records.length,tables};
   assert.ok(result.allocated>0&&result.sqlite>0);
   assert.equal(rows(result,'slots')+detail.packed+detail.waiting,probes,'each check has exactly one home');
   assert.equal(rows(result,'outbox')+rows(result,'notification_jobs')+shop.alerts.length,0);
   assert.equal(detail.replay,rows(result,'agent_door_calls'));
   assert.equal(detail.dispatch,agent?probes:0);
   console.log('GROWTH',JSON.stringify(result));
   return result;
  };
  const start=await point('start'),ids=[];
  for(let i=0;i<monitors;i++){
   const definition={name:'Lantern '+i,url:'https://paper.larkspur.example/'+i,intervalMs:minute,timeoutMs:10000,retries:0};
   const result=agent?await shop.call('monitors.create',{definition}):await shop.owner('/api/monitors',definition);
   assert.ok(result.id);ids.push(result.id);
  }
  const created=await point('created');
  rate(who,'creates',start,created,monitors);
  const tick=async (d,m)=>{
   const before=probes;
   await shop.tick(first+d*day+m*minute);
   assert.equal(probes-before,monitors,who+' checks at day '+d+' minute '+m);
  };
  const interval=async (phase,before,d,offset)=>{
   for(let m=1;m<=minutes;m++)await tick(d,offset+m);
   const after=await point(phase);
   rate(who,phase,before,after,monitors*minutes);
   for(const name of ['agent_door_audit','agent_door_calls','agent_door_usage','uptime_agent_handoffs'])
    assert.equal(rows(after,name)-rows(before,name),agent?monitors*minutes:0,name);
   return after;
  };
  // Owner creation can start a check immediately. The first Cron turn must complete the same
  // set of eight, with no duplicates. Both measured intervals start after this warm-up.
  await shop.tick(first);
  assert.equal(probes,monitors);
  const a=await interval('A',await point('warm'),0,0);
  for(let i=0;i<monitors;i++)assert.equal((await shop.call('monitors.list')).items.length,monitors);
  const read=await point('reads');
  rate(who,'reads',a,read,monitors);
  assert.equal(rows(read,'agent_door_audit')-rows(a,'agent_door_audit'),monitors);
  assert.equal(rows(read,'agent_door_calls'),rows(a,'agent_door_calls'));
  // Age by advancing the fixture clock only. Each scheduled turn still runs its eight due checks.
  await tick(2,8);
  const full=await point('full');
  await tick(2,9);
  const trimmed=await point('trimmed');
  if(agent){
   assert.equal(trimmed.emptied-full.emptied,a.probes);
   assert.equal(trimmed.packed,0);
  }
  await tick(4,3);
  const history=async()=>{
   const path='/api/monitors/'+ids[0]+'/history';
   const period='period=custom&from='+first+'&to='+(first+(minutes+1)*minute);
   const slots=(await shop.owner(path)).filter(s=>s.due_at<=first+minutes*minute);
   const {availability,latency}=await shop.owner('/api/v1/monitors/'+ids[0]+'/report?'+period);
   assert.equal(slots.length,minutes+1);
   assert.equal(availability.upMs,(minutes+1)*minute);
   return {slots,availability,latency};
  };
  const evidence=await history(),before=await point('before');
  await tick(4,4);
  const packed=await point('packed');
  if(agent){
   assert.equal(packed.packed-before.packed,a.probes);
   assert.equal(packed.emptied,a.probes);
   assert.equal(packed.initialRollups,before.initialRollups);
   assert.ok(packed.initialChecks>0&&before.initialChecks===0);
  }
  await shop.restart();
  const restarted=await point('restart');
  assert.deepEqual(restarted.tables,packed.tables);
  assert.deepEqual(await history(),evidence,'same checks, response times and coverage after packing and restart');
  const b=await interval('B',await point('resumed'),4,4);
  const size=await shop.call('storage.read');
  assert.ok(size.databaseBytes>0);
  for(const row of size.tables)assert.ok(row.rowsAtMost>=rows(b,row.table),row.table);
  console.log('ESTIMATE',JSON.stringify({who,databaseBytes:size.databaseBytes,rowsAtMost:size.tables.map(t=>[t.table,t.rowsAtMost])}));
  const actions=await shop.db.prepare('SELECT action,subject_kind,COUNT(*) n FROM uptime_audit GROUP BY action,subject_kind').all();
  console.log('ACTIONS',JSON.stringify({who,byAction:actions.results}));
  const ends=await Promise.all(audits.map(name=>shop.db.prepare('SELECT MAX(rowid) AS last FROM '+name).first('last')));
  const prefix=async()=>Promise.all(audits.map((name,i)=>shop.db.prepare(inventoryRows.find(t=>t.name===name).sql+' WHERE rowid<=?').bind(ends[i]).first()));
  const original=await prefix();
  let last;
  for(const [d,m] of [[8,4],[30,37],[32,37],[32,39],[36,37],[36,39]]){
   await tick(d,m);
   const p=await point('day'+d+'m'+m);
   last=p;
   assert.deepEqual(await prefix(),original,'original audit row counts and payload lengths survive scheduled maintenance');
   assert.equal(p.initialChecks,packed.initialChecks);
   if(agent&&d===8)assert.equal(p.packed,b.probes);
   if(d===30)assert.equal(await shop.db.prepare('SELECT COUNT(*) n FROM agent_door_calls WHERE created_at<?').bind(first+day).first('n'),0);
   if(agent&&d===32){
    const left=await shop.db.prepare('SELECT COUNT(*) n FROM uptime_agent_handoffs WHERE delivered_at<?').bind(first+day).first('n');
    assert.equal(left,m===37?a.probes:0);
   }
  }
  // All original replay calls and delivered handoffs are now beyond their windows. Measure the
  // manager's history reads and one saved comparison separately from the scheduled intervals.
  await shop.restart();
  const final=await point('final');
  assert.deepEqual(final.tables,last.tables);
  const gap=first+(minutes+1)*minute,to=gap+minute;
  // Who let a check run, under which policy, when and with what result: the door's decision and the check answer it for every one,
  // long after replays and handoffs expired. Uptime's own audit, which travels in backups, names the person once for each.
  const decisions=(await shop.db.prepare("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool')='uptime.checks.dispatch'").all()).results
   .map(d=>({...JSON.parse(d.row),document:JSON.parse(d.evidence).document}));
  assert.equal(decisions.length,agent?probes:0);
  const receipts=(await shop.db.prepare("SELECT actor_kind,actor_ref,occurred_at FROM uptime_audit WHERE action='access_respond'").all()).results;
  const person=await shop.db.prepare('SELECT id FROM oa_operators').first('id'),minutesOf=times=>times.map(t=>Math.floor(t/minute)).sort((a,b)=>a-b);
  assert.ok(receipts.every(r=>r.actor_kind==='operator'&&r.actor_ref===person));
  assert.deepEqual(minutesOf(receipts.map(r=>r.occurred_at)),minutesOf(decisions.map(d=>Date.parse(d.at))),'one receipt for each check');
  for(const id of ids){
   const report=await shop.call('monitors.history',{id,from:first,to});
   assert.equal(report.totalChecks,minutes+1);
   assert.equal(new Set(report.items.map(item=>item.slotId)).size,report.totalChecks);
   assert.equal(report.availability.upMs,(minutes+1)*minute);
   assert.equal(report.availability.unknownMs,minute);
   assert.ok(report.items.every(check=>check.result==='passing'&&check.attempts.length===1));
   if(agent)for(const check of report.items){
    const found=decisions.filter(d=>d.resource.id===id&&Date.parse(d.at)===Number(check.slotId.split(':').at(-1)));
    assert.equal(found.length,1,'one retained decision for each check');
    const [{sponsor,agent:by,revision,outcome,rules}]=found;
    assert.deepEqual([sponsor.name,by.id,outcome],['Jo Example','shop-watch','done']);
    assert.ok(Number.isInteger(revision)&&rules.length&&found[0].document.rules.length,'the policy that decided it');
   }
  }
  const viewed=await point('history');
  rate(who,'history',final,viewed,monitors);
  const comparison=await shop.call('dry_runs.run',{from:first,to,service:'Old pager',events:[{monitorId:ids[0],from:gap,to,alertedAt:gap+20000}]});
  assert.equal(comparison.cases,1);
  assert.match(comparison.examples[0].old,/09:31:20 UTC/);
  const saved=await point('comparison');
  assert.equal(rows(saved,'dry_runs')-rows(viewed,'dry_runs'),1);
  rate(who,'comparison',viewed,saved,1);
  console.log('COMPARISON',JSON.stringify({who,basis:comparison.basis,better:comparison.examples[0].better}));
  assert.equal(shop.alerts.length,0);
 }finally{await shop.close()}
}

// Both by default. The two are independent: name one to run it alone.
const who=process.argv[2]?[process.argv[2]]:['agent','owner'];
for(const creator of who)await measure(creator);
console.log('PASS retained growth ('+who.join(', ')+') for eight monitors, agent reads, two intervals, maintenance, expiry and restart');
