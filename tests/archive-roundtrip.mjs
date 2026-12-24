import {proveArchiveTransfer} from './archive-transfer-support.mjs';
// One installation-to-installation move through the same archive doors the console uses.
import assert from 'node:assert/strict';
import {proveArchiveSelection} from './archive-selection-support.mjs';
import {appendFile,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {abandonRestore,checkBackup,restoreBackup,saveBackup} from '../scripts/backup.mjs';
import {migratedWorker,runtimeDirectory,cleanupDirectory,ownerAPI} from './notify-acceptance-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import {populateArchiveFixture,populateProtocolArchiveFixture} from './archive-fixture.mjs';

const directory=await runtimeDirectory(),workers=[];
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tables=archive=>({...archive.payload.tables,...archive.payload.productTables});
async function installation(name){
 const bindings={...testAuthBindings,OWNER_EMAIL:name+'@example.test',SESSION_SECRET:crypto.randomUUID()+crypto.randomUUID(),SETUP_TOKEN:crypto.randomUUID(),UPTIME_RUNNER_KEY:crypto.randomUUID()+crypto.randomUUID()};
 let {worker,DB}=await migratedWorker({persist:join(directory,name),bindings});workers.push(worker);
 let origin=(await worker.ready).origin,owner=ownerAPI(origin);await owner.signIn(bindings);
 const ok=async(path,method='GET',body)=>{const response=await owner.api(path,method,body);assert.equal(response.status,200,JSON.stringify(response.data).slice(0,400));return response.data};
 const site={worker,DB,bindings,owner,ok,persist:join(directory,name),async restart(){await worker.dispose();({worker,DB}=await migratedWorker({port:Number(new URL(origin).port),persist:join(directory,name),bindings}));workers.push(worker);origin=(await worker.ready).origin;owner=ownerAPI(origin);await owner.signIn(bindings);Object.assign(site,{worker,DB,owner})}};
 return site;
}
// A store too large for one archive is backed up in pages. Together they hold what the archive holds.
async function provePagedBackup(source,whole){
 const {origin}=await source.worker.ready,file=join(directory,'pages.ndjson'),env={UPTIME_ACCESS_COOKIE:source.owner.cookie};
 // One audit receipt more than a page holds, so that the audit takes two pages.
 await source.DB.prepare(`INSERT INTO uptime_audit(id,actor_kind,actor_ref,occurred_at,action,subject_kind,subject_ref)
  WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<2001) SELECT printf('a11d0000-0000-4000-8000-%012d',x),'feature','cron-maintenance',x,'access_respond','operator',printf('a11d0000-0000-4000-8000-%012d',x) FROM n`).run();
 const receipts=async()=>(await source.DB.prepare("SELECT COUNT(*) AS n FROM uptime_audit WHERE action='access_export'").first()).n,noted=await receipts();
 let left=3;
 const stopping=(...args)=>{if(!left--)throw Error('connection lost');return fetch(...args)};
 await assert.rejects(saveBackup({origin,output:file},{env,fetcher:stopping,pause:0,say(){}}),/connection lost/);
 await assert.rejects(checkBackup({input:file}),/not complete/);
 // The stop may also cut a page in half: the next run reads it again.
 await appendFile(file,'{"part":"sl');
 const asked=[],result=await saveBackup({origin,output:file},{env,pause:0,say(){},fetcher:(url,init)=>{asked.push(new URL(url).pathname);return fetch(url,init)}});
 assert.ok(!asked.includes('/api/archive/pages')&&!asked.includes('/api/archive/pages/records'),'a backup goes on where it stopped');
 assert.equal(asked.filter(path=>path.endsWith('/uptime_audit')).length,2);
 const lines=(await readFile(file,'utf8')).trimEnd().split('\n').map(line=>JSON.parse(line)),pages=lines.slice(1);
 assert.equal(pages.length,result.pages);
 const saved=tables(pages.find(page=>page.part==='records').tables),grown={slots:[],observations:[],uptime_audit:[],packed_checks:[]};
 for(const page of pages)if(!['records','end'].includes(page.part))for(const [name,rows] of Object.entries(page.tables))grown[name].push(...rows);
 // A check and its attempts share a page, and the records hold every check they name.
 for(const page of pages.filter(page=>page.part==='slots'))assert.deepEqual([...new Set(page.tables.observations.map(row=>row.slot_id))].filter(id=>!page.tables.slots.some(slot=>slot.id===id)),[]);
 assert.ok(saved.outbox.length&&saved.outbox.every(event=>saved.slots.some(slot=>slot.id===event.slot_id)));
 const byId=rows=>rows.toSorted((a,b)=>a.id<b.id?-1:1);
 for(const [name,rows] of Object.entries(whole)){
  if(name==='uptime_audit'){const held=new Map(grown[name].map(row=>[row.id,row]));for(const row of rows)assert.deepEqual(held.get(row.id),row)}
  else assert.deepEqual(byId(grown[name]??saved[name]),byId(rows),name+' is in the pages as it is in the archive');
 }
 assert.equal(await receipts(),noted+1,'a backup leaves one audit receipt, not one for each page');
 for(const secret of [source.bindings.SESSION_SECRET,source.bindings.SETUP_TOKEN,source.bindings.UPTIME_RUNNER_KEY,'private-lease','private-destination','fixture-signing-secret'])assert.ok(!JSON.stringify(lines).includes(secret));
 const page=pages.findIndex(({tables})=>tables.observations?.length)+1;lines[page].tables.observations[0].evidence='{}';
 const changed=join(directory,'changed.ndjson');await writeFile(changed,lines.map(line=>JSON.stringify(line)+'\n').join(''));
 await assert.rejects(checkBackup({input:changed}),/changed after it was saved/);
 // The export keeps its door: an owner's own session, and a page that exists.
 assert.equal((await fetch(origin+'/api/archive/pages')).status,401);
 for(const path of ['monitors?after=0&through=9','slots?after=-1&through=9','slots'])assert.equal((await source.owner.api('/api/archive/pages/'+path)).status,400,path);
 // Records that a restore could not hold are refused at the first page, not when the owner needs them back.
 await source.DB.prepare(`INSERT INTO archive_history(id,table_name,record) WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<5) SELECT 'oversized-'||x,'outbox',hex(zeroblob(900000)) FROM n`).run();
 await assert.rejects(saveBackup({origin,output:join(directory,'oversized.ndjson')},{env,pause:0,say(){}}),/more than the 8 MiB/);
 await source.DB.prepare("DELETE FROM archive_history WHERE id LIKE 'oversized-%'").run();
 await source.DB.prepare("DELETE FROM uptime_audit WHERE id LIKE 'a11d0000-%'").run();
 return file;
}
// The way back, against what the ordinary restore of the same history makes of it.
async function provePagedRestore(file,ordinary){
 const target=await installation('paged-owner'),{origin}=await target.worker.ready,env={UPTIME_ACCESS_COOKIE:target.owner.cookie},quiet={env,pause:0,say(){}};
 const count=async table=>(await target.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n;
 const audits=(await target.DB.prepare('SELECT * FROM uptime_audit ORDER BY rowid').all()).results;
 const step=(path,body,method='POST')=>target.owner.api('/api/restore/pages'+path,method,body);
 const lines=(await readFile(file,'utf8')).trimEnd().split('\n').map(line=>JSON.parse(line));
 const write=async(name,rows)=>{const path=join(directory,name);await writeFile(path,rows.map(line=>JSON.stringify(line)+'\n').join(''));return path};
 // A file that is not whole, or was changed, is refused before anything is sent.
 const never=()=>assert.fail('nothing is sent');
 await assert.rejects(restoreBackup({origin,input:await write('short.ndjson',lines.slice(0,-1))},{...quiet,fetcher:never}),/not complete/);
 await assert.rejects(restoreBackup({origin,input:join(directory,'changed.ndjson')},{...quiet,fetcher:never}),/changed after it was saved/);
 const erased=structuredClone(lines);erased.at(-1).tables.erasure.epoch++;erased.at(-1).sha256=digest(erased.at(-1).tables);
 await assert.rejects(restoreBackup({origin,input:await write('erased.ndjson',erased)},{...quiet,fetcher:never}),/erased while this backup was saved/);
 assert.equal((await fetch(origin+'/api/restore/pages')).status,401);
 // Stopped twice, once before and once after the answer to a piece got lost.
 const stop=(after,lose)=>async(...args)=>{if(!after--){if(lose)await fetch(...args);throw Error('connection lost')}return fetch(...args)};
 await assert.rejects(restoreBackup({origin,input:file},{...quiet,fetcher:stop(3,true)}),/connection lost/);
 const held=(await step('',undefined,'GET')).data.restore;assert.ok(held.pieces===3&&!held.received);
 // Until the last step the installation is empty, takes nothing that a restore needs empty, and exports nothing.
 assert.equal((await target.ok('/api/overview')).monitors.length,0);assert.ok(await count('slots')>0);
 const {definition}=ordinary.monitors[0],created=await target.owner.api('/api/monitors','POST',{...JSON.parse(definition),name:'Too early'});
 assert.equal(created.status,409,JSON.stringify(created.data));assert.equal(created.data.code,'restore_under_way');
 assert.deepEqual(await target.ok('/api/archive/restore-status'),{available:false,restoring:true});
 assert.match((await target.owner.api('/api/archive')).data.error,/restore is under way/);
 assert.equal((await target.owner.api('/api/restore','POST',{})).status,400);
 assert.equal((await step('/finish',{restore:held.id})).status,409,'half a backup is never finished');
 // The server checks each piece itself, whatever sent it.
 const next=lines.slice(1)[held.pieces],bad=structuredClone(next);bad.tables[Object.keys(bad.tables)[0]].push({});
 assert.equal((await step('/next',{restore:held.id,number:held.pieces+1,page:bad})).status,400);
 assert.equal((await step('/next',{restore:held.id,number:held.pieces+1,page:{...bad,sha256:digest(bad.tables)}})).status,400);
 assert.equal((await step('/next',{restore:held.id,number:held.pieces+1,page:lines.at(-1)})).status,400);
 assert.equal((await step('/next',{restore:held.id,number:held.pieces+2,page:next})).status,409);
 const other=await write('other.ndjson',[{...lines[0],createdAt:lines[0].createdAt-1},...lines.slice(1)]);
 await assert.rejects(restoreBackup({origin,input:other},quiet),/another backup is under way/);
 // Abandoned, it is as empty as before, and keeps the audit it had.
 await assert.rejects(restoreBackup({origin,input:file},{...quiet,fetcher:stop(5,false)}),/connection lost/);
 assert.deepEqual(await abandonRestore({origin},quiet),{abandoned:true});
 for(const table of ['slots','observations','revisions','archive_history','availability_buckets','uptime_restores','uptime_restore_pages','uptime_restore_records'])assert.equal(await count(table),0,table);
 const left=(await target.DB.prepare('SELECT * FROM uptime_audit ORDER BY rowid').all()).results;
 const imported=new Set(lines.slice(1).filter(page=>page.part==='uptime_audit').flatMap(page=>page.tables.uptime_audit.map(row=>row.id)));
 assert.deepEqual(left.slice(0,audits.length),audits);assert.ok(!left.some(row=>imported.has(row.id)));
 assert.ok(left.filter(row=>row.action==='access_archive_restore').length<8,'a restore leaves a few receipts, not one for each piece');
 assert.equal((await target.ok('/api/archive/restore-status')).available,true);
 await assert.rejects(restoreBackup({origin,input:file},{...quiet,fetcher:stop(4,true)}),/connection lost/);
 // The answer to the last step is lost too: the same command says that the restore is done.
 let finishing=true;
 await assert.rejects(restoreBackup({origin,input:file},{...quiet,fetcher:async(...args)=>{const response=await fetch(...args);if(finishing&&String(args[0]).endsWith('/finish')){finishing=false;throw Error('connection lost')}return response}}),/connection lost/);
 const result=await restoreBackup({origin,input:file},quiet);
 assert.equal(result.restored,true);assert.equal(result.rows.monitors,ordinary.monitors.length);
 for(const table of ['uptime_restores','uptime_restore_pages','uptime_restore_records'])assert.equal(await count(table),0,table);
 const now=tables(await target.ok('/api/archive')),key=row=>row.id??JSON.stringify(row),sorted=rows=>rows.toSorted((a,b)=>key(a)<key(b)?-1:1);
 // Only the times of the restore itself differ from an ordinary one: they are when each was made.
 const timeless=(name,rows)=>sorted(rows.map(row=>name==='revisions'?{...row,created_at:null}:name==='definition_batches'||name==='source_history_batches'?{...row,restored_at:null}:row));
 for(const [name,rows] of Object.entries(ordinary))if(!['uptime_audit','migrations'].includes(name))assert.deepEqual(timeless(name,now[name]),timeless(name,rows),name+' is what an ordinary restore makes of it');
 const audit=new Map(now.uptime_audit.map(row=>[row.id,row])),sent=lines.slice(1).filter(page=>page.part==='uptime_audit').flatMap(page=>page.tables.uptime_audit);
 assert.ok(sent.length>2001);for(const row of sent)assert.deepEqual(audit.get(row.id),row);
 assert.equal((await target.owner.api('/api/runner/claim','POST',{}, {'x-runner-key':target.bindings.UPTIME_RUNNER_KEY})).data.task,null,'restored monitors cannot run');
 // A running installation is never written over.
 await assert.rejects(restoreBackup({origin,input:other},quiet),/requires empty installation/);
 assert.deepEqual(tables(await target.ok('/api/archive')).monitors,now.monitors);
 // What was erased since the backup stays erased: a journal of it refuses the file, and nothing of it is brought in.
 const fresh=await installation('later-owner'),place={origin:(await fresh.worker.ready).origin,input:file};
 const {erasureFence}=lines[1].tables.payload,slot=lines.slice(1).find(page=>page.part==='slots').tables.slots[0];
 const journal=join(directory,'journal.json');await writeFile(journal,JSON.stringify({sourceIdentity:erasureFence.sourceIdentity,epoch:erasureFence.epoch+1,journal:[createHash('sha256').update(JSON.stringify([erasureFence.sourceIdentity,'slots',{id:slot.id}])).digest('hex')]}));
 await assert.rejects(restoreBackup({...place,journal},{...quiet,env:{UPTIME_ACCESS_COOKIE:fresh.owner.cookie}}),/erased/);
 assert.equal((await fresh.ok('/api/overview')).monitors.length,0);
 // Whatever sends them, the server holds no more records than it can check and add.
 const {id,pieces}=(await fresh.ok('/api/restore/pages')).restore,records=' '.repeat(500_000);assert.equal(pieces,0);
 for(let number=1;number<=16;number++)await fresh.ok('/api/restore/pages/next','POST',{restore:id,number,records});
 const over=await fresh.owner.api('/api/restore/pages/next','POST',{restore:id,number:17,records});
 assert.equal(over.status,400);assert.match(over.data.error,/more than the 8 MiB/);
 await fresh.worker.dispose();await target.worker.dispose();
}
try{
 await proveArchiveSelection(installation);
 await proveArchiveTransfer(installation);
 const source=await installation('original-owner');
 // Historical, interrupted and already-sent records have no public manufacture door.
 await populateArchiveFixture({...source.bindings,DB:source.DB});
 await populateProtocolArchiveFixture({...source.bindings,DB:source.DB});
 const archive=await source.ok('/api/archive'),before=tables(archive);
 assert.ok(before.observations.length&&before.integration_attempts.length,'move a populated history, including an interrupted delivery');
 const pages=await provePagedBackup(source,before);
 const text=JSON.stringify(archive);
 for(const secret of [source.bindings.SESSION_SECRET,source.bindings.SETUP_TOKEN,source.bindings.UPTIME_RUNNER_KEY,'private-lease','private-destination','fixture-signing-secret'])assert.ok(!text.includes(secret),'archives carry history without installation authority');
 const receiving=await installation('receiving-owner');
 const corrupt=structuredClone(archive);corrupt.payload.tables.monitors[0].definition='{}';
 assert.equal((await receiving.owner.api('/api/restore','POST',corrupt)).status,400);
 assert.equal((await receiving.ok('/api/overview')).monitors.length,0,'corrupt import writes nothing');
 await receiving.ok('/api/restore','POST',archive);
 const overview=await receiving.ok('/api/overview');
 assert.ok(overview.monitors.length===before.monitors.length&&overview.monitors.every(m=>m.definition.enabled===false&&m.state.state==='Paused'));
 const restored=await receiving.ok('/api/archive'),after=tables(restored);
 for(const name of ['observations','integration_attempts','integration_resolutions','integration_replays'])assert.deepEqual(after[name],before[name],name+' remains exact historical evidence');
 for(const revision of before.revisions)assert.deepEqual(after.revisions.find(r=>r.monitor_id===revision.monitor_id&&r.revision===revision.revision),revision,'immutable revisions survive');
 for(const type of ['tcp','dns','tls','domain']){
  const original=before.monitors.find(m=>JSON.parse(m.definition).type===type),current=after.monitors.find(m=>m.id===original.id);
  assert.deepEqual(JSON.parse(current.definition),{...JSON.parse(original.definition),enabled:false},type+' restores its saved settings paused');
  const slot=after.slots.find(s=>s.monitor_id===original.id);assert.equal(slot.status,'interrupted');assert.equal(slot.definition,original.definition);
 }
 await provePagedRestore(pages,after);
 assert.ok(after.outbox.every(event=>event.status==='imported-inactive'));
 assert.ok(after.notification_destinations.every(destination=>!destination.enabled));
 const notifications=await receiving.ok('/api/notifications');assert.ok(notifications.deliveries.every(d=>['imported-inactive','accepted','failed','uncertain','cancelled'].includes(d.state)));
 assert.equal((await receiving.owner.api('/api/restore','POST',archive)).status,400,'a nonempty destination refuses without replacing history');
 const afterRefusal=tables(await receiving.ok('/api/archive'));
 const {uptime_audit:earlierAudit,...earlierProduct}=after,{uptime_audit:laterAudit,...laterProduct}=afterRefusal;
 assert.deepEqual(laterProduct,earlierProduct,'nonempty refusal changes no product history');
 const auditIds=new Set(earlierAudit.map(row=>row.id));
 assert.deepEqual(laterAudit.filter(row=>auditIds.has(row.id)),earlierAudit,'prior audit remains exact');
 const receipts=laterAudit.filter(row=>!auditIds.has(row.id));
 assert.equal(receipts.length,1,'the subsequent archive read records its own authorization receipt');
 assert.equal(receipts[0].action,'access_export');assert.equal(receipts[0].subject_ref,receipts[0].id);
 await receiving.worker.dispose();
 const repeated=await installation('third-owner');await repeated.ok('/api/restore','POST',restored);
 const third=tables(await repeated.ok('/api/archive'));
 assert.deepEqual(third.observations,after.observations);assert.deepEqual(third.archive_history,after.archive_history,'repeated moves do not multiply original history');
 assert.equal((await repeated.owner.api('/api/runner/claim','POST',{}, {'x-runner-key':repeated.bindings.UPTIME_RUNNER_KEY})).data.task,null,'restored monitors cannot run');
 assert.ok((await repeated.ok('/auth/operators')).some(owner=>owner.email==='third-owner@example.test'),'receiving identity stays local');
 console.log('PASS archive move, corrupt/nonempty refusal, exact history, separate receiving owners and inactive repeated restore');
}finally{for(const worker of workers.toReversed())await worker.dispose();await cleanupDirectory(directory)}
