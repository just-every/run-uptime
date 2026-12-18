// PROBE-001 through the public doors: a hosted installation with no runner checks public monitors from North America, Europe and
// Asia-Pacific itself. The emitted Worker runs under Miniflare with its RegionProbe Durable Object (location hints do nothing
// locally); only the network edge is faked: public DNS, the targets, and Cloudflare's trace, which answers the data center (colo) this
// test chooses for the next check. Each result is stamped with the colo its object measured; a colo outside the region, or none, is
// refused at once in that check's own history (Unknown with the reason, never Healthy, no recovery, a fresh object generation next).
// Restored history must carry a colo of its own region. Console kicks, mixed operator/hosted monitors and manual Run reach the
// regions; pausing and importing keep a bound location; a local installation still needs a bound location.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings,definitionDoor} from './auth-test-support.mjs';
import {splitSql} from './migration-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';

const origin='https://uptime.example.test',HOSTED='self-00000000-0000-4000-8000-000000000019';
const LABEL={na:'North America',eu:'Europe',apac:'Asia-Pacific'},COLO={na:'IAD',eu:'LHR',apac:'HKG'};
const edge={colo:'IAD',status:200,traces:0,hooks:[]};
const outbound=async request=>{
 const url=new URL(request.url);
 if(url.origin==='https://cloudflare-dns.com'){const a=url.searchParams.get('type')==='A';return Response.json({Status:0,Answer:[{type:a?1:28,data:a?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]})}
 // Cloudflare's trace as a Durable Object sees it: loc is the caller's country, colo the object's data center.
 if(url.href==='https://www.cloudflare.com/cdn-cgi/trace'){edge.traces++;return new Response(`fl=0f0\nh=www.cloudflare.com\nip=2a06:98c0:3600::103\nts=1\nvisit_scheme=https\ncolo=${edge.colo}\nloc=AU\n`,{headers:{'content-type':'text/plain'}})}
 if(url.origin==='https://hooks.example.com'){edge.hooks.push(JSON.parse(await request.text()));return new Response('ok')}
 if(url.origin==='https://status.example.org')return new Response('ok',{status:200});
 assert.equal(url.origin,'https://shop.example.test','only declared targets leave the Worker');
 return new Response(edge.status===200?'open':'down',{status:edge.status,headers:{'content-type':'text/plain'}});
};
const directory=await mkdtemp(join(tmpdir(),'uptime-hosted-regions-'));
const runtimes=[];
try{
 const start=async(name,bindings)=>{
  const origin=bindings.UPTIME_ORIGIN,host=new URL(origin).host;
  await mkdir(join(directory,name));
  const worker=await hostedRuntime(join(directory,name),bindings,outbound,{regionProbe:true});runtimes.push(worker);
  const db=await worker.getD1Database('DB');
  for(const file of (await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run();
  let cookie;
  // `send` is fetch through the test envelope, for the shared import-door transport (definitionDoor).
  const send=(url,init={})=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url,method:init.method??'GET',headers:{host,'cf-connecting-ip':'192.0.2.1',...init.headers},...(init.body===undefined?{}:{body:init.body})})});
  const call=(path,body,method=body===undefined?'GET':'POST')=>send(origin+path,{method,headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const owner=await call('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(owner.status,303,await owner.clone().text());
  cookie=owner.headers.get('set-cookie').split(';')[0];
  await completeSecondFactor(origin,cookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body)));
  const json=async response=>{assert.ok(response.ok,await response.clone().text());return response.json()};
  const scheduled=async()=>{const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204,await response.text())};
  return {db,call,json,scheduled,send,cookie:()=>cookie};
 };
 // A hosted installation, mail off, no runner anywhere.
 const hosted=await start('hosted',{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'none'});
 const {db,call,json,scheduled,send}=hosted;
 await json(await call('/api/overview'));// The first console read registers the installation's own Worker location.
 const worker=(await json(await call('/api/runners'))).find(r=>r.runnerId===HOSTED);
 assert.deepEqual(worker.hostedRegions.map(r=>[r.region,r.live]),[['na',true],['eu',true],['apac',true]],'the Worker offers its own three regions, and no others');

 const spec=region=>({name:`Shop from ${LABEL[region]}`,url:'https://shop.example.test/health',regions:[region],canaryUrl:'https://status.example.org/ok',intervalMs:300000,retries:0,confirmSlots:1,recoverSlots:1});
 const history=async id=>(await json(await call(`/api/monitors/${id}/history`))).filter(slot=>slot.observations.length);
 const monitorOf=async id=>(await json(await call('/api/overview'))).monitors.find(m=>m.id===id);
 const alerts=async(id,kind)=>(await json(await call('/api/overview'))).alerts.filter(a=>a.monitor_id===id&&a.kind===kind).length;
 const settle=async(id,count)=>{for(let i=0;i<200;i++){const rows=await history(id);if(rows.length>=count&&rows[0].status==='complete')return rows;await new Promise(r=>setTimeout(r,50))}assert.fail(`check ${count} of ${id} did not complete: ${edge.traces} traces, placements ${JSON.stringify((await db.prepare('SELECT * FROM region_probes').all()).results)}`)};
 const wait=async(what,ready)=>{for(let i=0;i<200;i++){const value=await ready();if(value)return value;await new Promise(r=>setTimeout(r,50))}assert.fail(what)};
 // One region's check at a time, with the trace answering the data center chosen for it.
 const check=async(id,colo)=>{edge.colo=colo;await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,id).run();const traces=edge.traces;await scheduled();for(let i=0;i<200&&edge.traces===traces;i++)await new Promise(r=>setTimeout(r,50));assert.ok(edge.traces>traces,'the region object measured its data center');};
 const regionState=(m,region)=>m.state.regions.find(r=>r.region===region).state;
 const refusal=(o,pattern)=>{assert.equal(o.outcome,'runner_error');assert.equal(o.placement,undefined,'a refused part carries no placement');assert.equal(o.checks.length,1);assert.equal(o.checks[0].assertion,'vantage');assert.match(o.checks[0].reason,pattern)};

 // 1. Three monitors, one region each, save with no location anywhere: each region is the Worker's own.
 const monitors={};
 for(const region of Object.keys(LABEL)){
  edge.colo=COLO[region];
  const saved=await call('/api/monitors',spec(region));assert.equal(saved.status,201,await saved.clone().text());
  monitors[region]=await saved.json();
  const a=monitors[region].definition.assignments['local-a'];
  assert.deepEqual([a.runnerId,a.region,a.networkLabel],[HOSTED,region,LABEL[region]]);
  // Saving starts its first check; let it finish before the trace answers for the next region.
  await scheduled();await settle(monitors[region].id,1);
 }
 // 2. Each check reads back with the region and the data center its object measured.
 for(const region of Object.keys(LABEL)){
  const [slot]=await history(monitors[region].id),[seen]=slot.observations;
  assert.equal(seen.outcome,'pass');
  assert.deepEqual({...seen.placement,observedAt:0},{region,network:`Cloudflare ${COLO[region]}`,colo:COLO[region],observedAt:0},`${region} records where it ran`);
  const m=await monitorOf(monitors[region].id);assert.equal(m.state.state,'Healthy');assert.deepEqual(m.checking.missing,[]);
 }
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM region_probes').first()).n,3,'each region recorded the data center it ran in');

 // 3. A Healthy Europe whose next check runs in ORD: refused at once, in that check's own history. Europe and the monitor read
 // Unknown straight away (not after the claim's window), the region moves to a new object generation, and the others are untouched.
 const eu=monitors.eu.id;
 let count=(await history(eu)).length;
 await check(eu,'ORD');let [latest]=await settle(eu,++count);
 refusal(latest.observations[0],/Cloudflare's ORD data center, outside Europe/);
 let seen=await monitorOf(eu);
 assert.equal(seen.state.state,'Unknown','a refused check never leaves the monitor Healthy');assert.equal(regionState(seen,'eu'),'Unknown');
 assert.deepEqual(seen.checking.missing.map(m=>[m.region,m.reason]),[['eu','refused']]);
 assert.match(seen.checking.missing[0].detail,/Cloudflare's ORD data center, outside Europe/);
 assert.deepEqual({...await db.prepare("SELECT generation,colo,refused FROM region_probes WHERE region='eu'").first()},{generation:1,colo:'ORD',refused:'outside'},'the next European check goes to a fresh object');
 const listed=(await json(await call('/api/runners'))).find(r=>r.runnerId===HOSTED).hostedRegions.find(r=>r.region==='eu');
 assert.equal(listed.live,false);assert.match(listed.reason,/outside Europe/);
 for(const region of ['na','apac'])assert.deepEqual((await monitorOf(monitors[region].id)).checking.missing,[],`${region} is untouched`);
 // Europe's target fails from LHR: one incident. The target recovers, but Cloudflare gives no data center: refused the same way,
 // and nothing recovers. The fresh object then lands in AMS: accepted, and the one incident recovers once.
 await json(await call('/api/notifications/destinations',{name:'Receiver',kind:'webhook',url:'https://hooks.example.com/uptime'}));
 edge.status=503;await check(eu,'LHR');await settle(eu,++count);
 assert.equal((await monitorOf(eu)).state.state,'Failing');assert.equal(await alerts(eu,'trigger'),1);
 edge.status=200;await check(eu,'');[latest]=await settle(eu,++count);
 refusal(latest.observations[0],/gave no data center/);
 seen=await monitorOf(eu);
 assert.notEqual(seen.state.state,'Healthy','the refused check recovered nothing');assert.equal(regionState(seen,'eu'),'Unknown');assert.equal(await alerts(eu,'recovery'),0);
 assert.match(seen.checking.missing[0].detail,/gave no data center/);
 assert.equal((await db.prepare("SELECT generation FROM region_probes WHERE region='eu'").first()).generation,2);
 await check(eu,'AMS');[latest]=await settle(eu,++count);
 assert.equal(latest.observations[0].placement.colo,'AMS');
 const recovered=await monitorOf(eu);assert.equal(recovered.state.state,'Healthy');assert.deepEqual(recovered.checking.missing,[]);
 assert.equal(await alerts(eu,'trigger'),1);assert.equal(await alerts(eu,'recovery'),1);
 assert.deepEqual({...await db.prepare("SELECT generation,colo,refused FROM region_probes WHERE region='eu'").first()},{generation:2,colo:'AMS',refused:null});

 // 4. Restored history must say where it ran: a regional result's data center must be one of its region's, it belongs only to the
 // Worker's own regional check (never a runner's), it is a string, and such a result always has one. The installation's own export,
 // resealed unchanged, passes validation (it is then refused only because this installation is not empty).
 const exported=await json(await call('/api/archive'));
 const reseal=payload=>({payload,sha256:createHash('sha256').update(JSON.stringify(payload)).digest('hex')});
 const rows=payload=>[...Object.values(payload.tables),...Object.values(payload.productTables??{})].flat().filter(row=>typeof row?.evidence==='string');
 const target=payload=>rows(payload).find(row=>{const o=JSON.parse(row.evidence);return o.outcome==='pass'&&o.placement?.region==='eu'&&o.placement.colo==='LHR'});
 assert.ok(target(exported.payload),'the export carries a European pass placed in LHR');
 const restore=async change=>{
  const payload=structuredClone(exported.payload),row=target(payload),o=JSON.parse(row.evidence);change(o);row.evidence=JSON.stringify(o);
  const response=await call('/api/restore',reseal(payload));assert.notEqual(response.status,200);return (await response.json()).error;
 };
 assert.doesNotMatch(await restore(()=>{}),/placement/i,'unchanged regional history validates');
 for(const [label,change,pattern] of [
  ['a European result placed in ORD',o=>{o.placement={...o.placement,network:'Cloudflare ORD',colo:'ORD'}},/Unexpected placement evidence/],
  ['a Node runner attempt carrying a Cloudflare data center',o=>{o.runnerVersion='uptime-node/0.1.0'},/Unexpected placement evidence/],
  ['a data center that is not a string',o=>{o.placement={...o.placement,colo:['LHR']}},/Unexpected placement evidence/],
  ['a regional pass without placement',o=>{delete o.placement},/Regional evidence requires its placement/],
 ])assert.match(await restore(change),pattern,label);

 // 5. A console kick (saving) runs a two-region check with two retries: one Durable Object request per region, not a local fetch's
 // worst case, so it fits the kick's budget. Placed in LHR, Europe passes and North America is refused in the same check.
 await db.prepare("DELETE FROM monitoring_watch WHERE id='console-worker-kick'").run();
 edge.colo='LHR';
 const both=await json(await call('/api/monitors',{...spec('na'),name:'Shop from two regions',regions:['na','eu'],retries:2}));
 assert.deepEqual(Object.values(both.definition.assignments).map(a=>[a.runnerId,a.region]),[[HOSTED,'na'],[HOSTED,'eu']]);
 const kicked=await wait('the console kick ran the two-region check',async()=>(await history(both.id)).find(slot=>slot.status==='complete'));
 const byProbe=Object.fromEntries(kicked.observations.map(o=>[o.probe,o]));
 refusal(byProbe['local-a'],/Cloudflare's LHR data center, outside North America/);
 assert.equal(byProbe['local-b'].outcome,'pass');assert.equal(byProbe['local-b'].placement.colo,'LHR');
 seen=await monitorOf(both.id);assert.equal(regionState(seen,'na'),'Unknown');assert.equal(regionState(seen,'eu'),'Healthy');assert.notEqual(seen.state.state,'Healthy');

 // 6. A location an operator bound to North America, verified by fresh signed contact (its binding as Locations › Bind region
 // stores it). A monitor of North America and Europe uses it for North America and the Worker's own Europe; the Worker's dispatcher
 // delivers Europe although the operator's part is still out. Manual Run on an all-hosted monitor reaches its region too.
 const operator=`self-${randomUUID()}`,contact=at=>db.prepare('UPDATE runners SET signed_contact_at=? WHERE runner_id=?').bind(at,operator).run();
 await db.prepare(`INSERT INTO runners(runner_id,registered_at,network_label,legacy_key,named_by,signed_contact_at,bound_region,bound_network,bound_egress,bound_by,bound_at,bound_until,region_state)
  VALUES(?,?,'Ops New York',0,'owner',?,'na','Ops network','["192.0.2.0/24"]','operator',?,?,'verified')`).bind(operator,Date.now(),Date.now(),Date.now(),Date.now()+86400000).run();
 edge.colo='LHR';
 const mixed=await json(await call('/api/monitors',{...spec('na'),name:'Shop mixed',regions:['na','eu']}));
 assert.deepEqual(Object.values(mixed.definition.assignments).map(a=>[a.runnerId,a.region]),[[operator,'na'],[HOSTED,'eu']]);
 await scheduled();
 const delivered=await wait('the Worker delivered Europe of a mixed monitor',async()=>(await history(mixed.id))[0]);
 assert.deepEqual(delivered.observations.map(o=>[o.probe,o.outcome,o.placement.colo]),[['local-b','pass','LHR']],'Europe ran; North America waits for its operator');
 edge.colo='HKG';
 const apac=monitors.apac.id,ran=await json(await call(`/api/monitors/${apac}/run`,{}));assert.equal(ran.queued,true);
 await scheduled();
 const manual=await wait('manual Run reached Asia-Pacific',async()=>(await history(apac)).find(slot=>slot.id===ran.slotId&&slot.observations.length));
 assert.deepEqual(manual.observations.map(o=>[o.outcome,o.placement.colo]),[['pass','HKG']]);

 // 7. Pausing a 30-second operator monitor saves with the Worker's regions on (the Worker cannot run a 30-second check), and a paused
 // monitor keeps its bound location while that location is silent, also at an interval the Worker could run.
 await contact(Date.now());
 const fast=await json(await call('/api/monitors',{...spec('na'),name:'Shop every 30 seconds',intervalMs:30000}));
 assert.equal(fast.definition.assignments['local-a'].runnerId,operator);
 await contact(Date.now()-180000);
 for(const intervalMs of [30000,60000]){
  const paused=await call(`/api/monitors/${fast.id}`,{...fast.definition,intervalMs,enabled:false},'PATCH');assert.equal(paused.status,200,await paused.clone().text());
  assert.equal((await paused.json()).definition.assignments['local-a'].runnerId,operator,`pausing at ${intervalMs} ms keeps the bound location`);
 }

 // 8. A definition file importing a North America monitor (it arrives paused) keeps the verified bound location through planning
 // and the Business import guard's write check.
 await contact(Date.now());
 const imports=definitionDoor({origin,cookie:hosted.cookie(),fetcher:send});
 const view=await imports.preview(JSON.stringify({format:'uptime.monitors',version:8,monitors:[{name:'Imported from North America',url:'https://shop.example.test/imported',regions:['na']}]}));
 assert.equal(view.status,200,JSON.stringify(view.body));assert.equal(view.body.counts.create,1,JSON.stringify(view.body.entries));
 const applied=await imports.apply(view.body);assert.equal(applied.status,200,JSON.stringify(applied.body));
 const imported=(await json(await call('/api/overview'))).monitors.find(m=>m.definition.name==='Imported from North America');
 assert.equal(imported.definition.enabled,false);assert.equal(imported.definition.assignments['local-a'].runnerId,operator,'the import keeps the operator');

 // 9. A local installation (rer dev) has no hosted regions, even with the object bound: a region needs a bound location.
 await runtimes.pop().dispose();
 const local=await start('local',{...testAuthBindings,UPTIME_ORIGIN:'http://127.0.0.1:15504',MAIL_PROVIDER:'none'});
 assert.equal((await local.json(await local.call('/api/runners'))).some(r=>r.hostedRegions),false);
 const refusedLocally=await local.call('/api/monitors',spec('eu'));
 assert.equal(refusedLocally.status,400);assert.match((await refusedLocally.json()).error,/No location is bound to Europe/);
 console.log('PROBE-001 hosted regions passed: three monitors checked from North America (IAD), Europe (LHR) and Asia-Pacific (HKG) with no runner, each result stamped with its measured data center; ORD and no data center refused at once in their own checks (Unknown, never Healthy, no recovery, fresh object generation), AMS accepted and recovered the one incident; restored placement must match its region and the Worker; a console kick, a mixed operator/hosted monitor and manual Run reach the regions; pausing and importing keep the bound location; a local installation still refuses');
}finally{
 for(const worker of runtimes)await worker.dispose();
 await rm(directory,{recursive:true,force:true});
}
