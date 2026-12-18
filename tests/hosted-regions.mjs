// PROBE-001 through the public doors: a hosted installation with no runner checks public monitors from North America, Europe and
// Asia-Pacific itself. The emitted Worker runs under Miniflare with its RegionProbe Durable Object (location hints do nothing
// locally); only the network edge is faked: public DNS, the targets, and Cloudflare's trace, which answers the data center (colo) this
// test chooses for the next check. Each result is stamped with the colo its object measured, a colo outside the region is refused
// (Unknown with the reason, no recovery, a fresh object generation next), and a local installation still needs a bound location.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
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
  const call=(path,body,method=body===undefined?'GET':'POST')=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({url:origin+path,method,headers:{host,origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.1',...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})})});
  const owner=await call('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName:'Owner'});assert.equal(owner.status,303,await owner.clone().text());
  cookie=owner.headers.get('set-cookie').split(';')[0];
  await completeSecondFactor(origin,cookie,(url,init)=>call(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body)));
  const json=async response=>{assert.ok(response.ok,await response.clone().text());return response.json()};
  const scheduled=async()=>{const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});assert.equal(response.status,204,await response.text())};
  return {db,call,json,scheduled};
 };
 // A hosted installation, mail off, no runner anywhere.
 const hosted=await start('hosted',{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'none'});
 const {db,call,json,scheduled}=hosted;
 await json(await call('/api/overview'));// The first console read registers the installation's own Worker location.
 const worker=(await json(await call('/api/runners'))).find(r=>r.runnerId===HOSTED);
 assert.deepEqual(worker.hostedRegions.map(r=>[r.region,r.live]),[['na',true],['eu',true],['apac',true]],'the Worker offers its own three regions, and no others');

 const spec=region=>({name:`Shop from ${LABEL[region]}`,url:'https://shop.example.test/health',regions:[region],canaryUrl:'https://status.example.org/ok',intervalMs:300000,retries:0,confirmSlots:1,recoverSlots:1});
 const history=async id=>(await json(await call(`/api/monitors/${id}/history`))).filter(slot=>slot.observations.length);
 const monitorOf=async id=>(await json(await call('/api/overview'))).monitors.find(m=>m.id===id);
 const alerts=async(id,kind)=>(await json(await call('/api/overview'))).alerts.filter(a=>a.monitor_id===id&&a.kind===kind).length;
 const settle=async(id,count)=>{for(let i=0;i<200;i++){const rows=await history(id);if(rows.length>=count&&rows[0].status==='complete')return rows;await new Promise(r=>setTimeout(r,50))}assert.fail(`check ${count} of ${id} did not complete: ${edge.traces} traces, placements ${JSON.stringify((await db.prepare('SELECT * FROM region_probes').all()).results)}`)};
 // One region's check at a time, with the trace answering the data center chosen for it.
 // A check whose result never arrives holds its claim until its acceptance window ends, as the clock would end it.
 const expire=id=>db.prepare("UPDATE monitors SET hosted_claim=json_set(hosted_claim,'$.leaseUntil',?) WHERE id=? AND hosted_claim IS NOT NULL").bind(Date.now()-1,id).run();
 const check=async(id,colo)=>{edge.colo=colo;await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,id).run();const traces=edge.traces;await scheduled();for(let i=0;i<200&&edge.traces===traces;i++)await new Promise(r=>setTimeout(r,50));assert.ok(edge.traces>traces,'the region object measured its data center');};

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

 // 3. Europe's target fails from LHR: one incident. Then the target recovers, but Cloudflare places Europe's object in ORD: that result
 // is refused, Europe reads Unknown with the reason, nothing recovers, and the region moves to a new object generation.
 const eu=monitors.eu.id;
 await json(await call('/api/notifications/destinations',{name:'Receiver',kind:'webhook',url:'https://hooks.example.com/uptime'}));
 edge.status=503;await check(eu,'LHR');
 assert.equal((await monitorOf(eu)).state.state,'Failing');assert.equal(await alerts(eu,'trigger'),1);
 const before=(await history(eu)).length;
 edge.status=200;await check(eu,'ORD');
 await new Promise(r=>setTimeout(r,300));
 assert.equal((await history(eu)).length,before,'a check from outside Europe leaves no evidence');
 const refused=await monitorOf(eu);
 assert.deepEqual(refused.checking.missing.map(m=>[m.region,m.reason]),[['eu','refused']]);
 assert.match(refused.checking.missing[0].detail,/Cloudflare's ORD data center, outside Europe/);
 assert.notEqual(refused.state.state,'Healthy','the refused check recovered nothing');assert.equal(await alerts(eu,'recovery'),0);
 const moved=await db.prepare("SELECT generation,colo,refused FROM region_probes WHERE region='eu'").first();
 assert.deepEqual({...moved},{generation:1,colo:'ORD',refused:'outside'},'the next European check goes to a fresh object');
 const listed=(await json(await call('/api/runners'))).find(r=>r.runnerId===HOSTED).hostedRegions.find(r=>r.region==='eu');
 assert.equal(listed.live,false);assert.match(listed.reason,/outside Europe/);
 for(const region of ['na','apac'])assert.deepEqual((await monitorOf(monitors[region].id)).checking.missing,[],`${region} is untouched`);
 // Cloudflare gives no data center: refused the same way. (The refused ORD check's window is ended first, as the clock would end it.)
 await expire(eu);
 await check(eu,'');
 assert.equal((await history(eu)).length,before);
 assert.match((await monitorOf(eu)).checking.missing[0].detail,/gave no data center/);
 await expire(eu);
 assert.equal((await monitorOf(eu)).state.state,'Unknown','a region whose checks are refused has no evidence: Unknown, never Healthy');assert.equal(await alerts(eu,'recovery'),0);
 assert.equal((await db.prepare("SELECT generation FROM region_probes WHERE region='eu'").first()).generation,2);
 // The fresh object lands in Europe: accepted, and the one incident recovers once.
 await check(eu,'AMS');await settle(eu,before+1);
 const [latest]=await history(eu);assert.equal(latest.observations[0].placement.colo,'AMS');
 const recovered=await monitorOf(eu);assert.equal(recovered.state.state,'Healthy');assert.deepEqual(recovered.checking.missing,[]);
 assert.equal(await alerts(eu,'trigger'),1);assert.equal(await alerts(eu,'recovery'),1);
 assert.deepEqual({...await db.prepare("SELECT generation,colo,refused FROM region_probes WHERE region='eu'").first()},{generation:2,colo:'AMS',refused:null});

 // 4. A local installation (rer dev) has no hosted regions, even with the object bound: a region needs a bound location.
 await runtimes.pop().dispose();
 const local=await start('local',{...testAuthBindings,UPTIME_ORIGIN:'http://127.0.0.1:15504',MAIL_PROVIDER:'none'});
 assert.equal((await local.json(await local.call('/api/runners'))).some(r=>r.hostedRegions),false);
 const refusedLocally=await local.call('/api/monitors',spec('eu'));
 assert.equal(refusedLocally.status,400);assert.match((await refusedLocally.json()).error,/No location is bound to Europe/);
 console.log('PROBE-001 hosted regions passed: three monitors checked from North America (IAD), Europe (LHR) and Asia-Pacific (HKG) with no runner, each result stamped with its measured data center; ORD and no data center refused for Europe (Unknown with the reason, no recovery, fresh object generation), AMS accepted and recovered the one incident; a local installation still refuses');
}finally{
 for(const worker of runtimes)await worker.dispose();
 await rm(directory,{recursive:true,force:true});
}
