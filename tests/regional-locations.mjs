// PROBE-001 through the public doors: the emitted Worker and three real signed Node runners, each behind its own edge fixture (the
// address its requests arrive from and the contact origin the edge reads), a verified-HTTPS target per region, and the owner API.
// Three SEPARATE monitors check one verified TLS address from North America, Asia-Pacific and Europe, each every 30 minutes, one
// failure confirming, no repeat and a recovery notice: independent schedules, incidents and histories. A region is selected only
// from an operator's binding (region, network, egress addresses) verified by the runner's fresh signed contact. Names, the edge's
// contact-origin reading and unsigned contact select nothing; missing, stale, relocated, tampered and re-bound capacity reads
// unavailable and Unknown, never Healthy, and never recovers an incident.
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import https from 'node:https';
import {readFile,readdir,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {testAuthBindings} from './auth-test-support.mjs';
import {splitSql} from './migration-support.mjs';
import {emittedRunnerWorker,certificate,runChild,listen,close,request} from './signed-runner-runtime.mjs';
import {completeApiSecondFactor} from './mfa-auth-support.mjs';
import {regionStatus,validateBindingInput} from '../src/domain/region-binding.mjs';

const directory=await mkdtemp(join(tmpdir(),'uptime-regions-'));
const REGIONS=['na','apac','eu'];
const LABEL={na:'North America',apac:'Asia-Pacific',eu:'Europe'};
// Documentation address ranges: what each region's operator attests as its egress, and an address each runner connects from.
const EGRESS={na:'198.51.100.0/24',apac:'192.0.2.0/24',eu:'203.0.113.0/24'};
const ADDRESS={na:'198.51.100.10',apac:'192.0.2.30',eu:'203.0.113.20'};
// What the edge reads for the contact origin. It is deliberately wrong for two regions: it selects nothing.
const ORIGIN={na:{country:'DE',continent:'EU'},apac:{country:'SG',continent:'AS'},eu:{country:'US',continent:'NA'}};
const edge=new Map(),runners={},targets={},mode={};
let worker,db,control,origin,cookie='',tls,bridgeError;
const children=[];
try{
 tls=await certificate(directory);
 for(const region of REGIONS){
  mode[region]=200;
  targets[region]=https.createServer(tls,(req,res)=>{res.writeHead(req.url==='/canary'?200:mode[region],{'content-type':'text/plain'});res.end(mode[region]===200?'operational':'unavailable')});
  targets[region].port=await listen(targets[region]);
 }
 const dispatch=envelope=>worker.dispatchFetch('http://localhost/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify(envelope)});
 control=https.createServer(tls,async(req,res)=>{
  try{
   let body='';for await(const chunk of req)body+=chunk;
   const seen=edge.get(req.headers['x-runner-id']);// The edge fixture: the address a request arrives from is the runner's, or one a test names.
   const response=await dispatch({url:origin+req.url,method:req.method,headers:{...req.headers,...(req.headers['x-edge-ip']||seen?{'cf-connecting-ip':req.headers['x-edge-ip']??seen.ip}:{})},...(body?{body}:{}),...(seen?.cf?{cf:seen.cf}:{})});
   res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){bridgeError=error;res.writeHead(500);res.end('Emitted Worker request failed')}
 });
 origin=`https://localhost:${await listen(control)}`;
 const bindings={...testAuthBindings,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'test-only-provider-not-contacted',UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,OWNER_EMAIL:'owner@example.test',UPTIME_RUNNER_KEY:'regional-test-only-installation-runner-key',
  // A location that has said nothing signed for 4 s has stopped reporting (the product's 120 s, shortened so the test can show it).
  UPTIME_RUNNER_STALE_MS:'4000'};
 worker=await emittedRunnerWorker(directory,bindings);db=await worker.getD1Database('DB');
 // The upgrade path: a location that already existed under 0.5.79 gets this release's migration on top of it.
 const files=(await readdir('migrations')).filter(n=>n.endsWith('.sql')).sort(),apply=async file=>{for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run()};
 for(const file of files.filter(n=>n<'0115'))await apply(file);
 const existing=`self-${randomUUID()}`,seenAt=Date.now()-1000;
 await db.prepare("INSERT INTO runners(runner_id,registered_at,network_label,legacy_key,named_by,last_contact_at) VALUES(?,?,?,0,'owner',?)").bind(existing,Date.now()-86400000,'Existing location',seenAt).run();
 for(const file of files.filter(n=>n>='0115'))await apply(file);
 const api=(path,body,headers={},method=body===undefined?'GET':'POST')=>request(origin,tls.cert,path,{method,body,headers:{origin,cookie,'cf-connecting-ip':'192.0.2.250',...headers}});
 const boot=await api('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName:'Regional acceptance owner'});assert.equal(boot.status,303);cookie=boot.headers['set-cookie'][0].split(';')[0];
 await completeApiSecondFactor(origin,cookie,api);
 const ok=async(path,body,method)=>{const r=await api(path,body,{},method);assert.ok(r.status>=200&&r.status<300,`${path}: ${r.status} ${JSON.stringify(r.data)}`);return r.data};

 // The pure verdict, for the case a journey cannot wait for: a binding that ended.
 {
  const row={bound_region:'eu',bound_until:1000,signed_contact_at:5000,region_state:'verified',revoked_at:null};
  assert.equal(regionStatus(row,2000,4000).state,'expired');assert.equal(regionStatus({...row,bound_until:9000},6000,4000).state,'verified');assert.equal(regionStatus({...row,bound_until:9000},10000,4000).state,'expired');
  assert.equal(regionStatus({...row,bound_until:90000},12000,4000).state,'silent','no fresh signed contact');
 }

 // Three locations, each named after somewhere it is not: a name never places a runner. Rows existing before binding read unbound.
 const names={na:'Frankfurt',apac:'Sydney',eu:'Ohio'};
 for(const region of REGIONS){const made=await ok('/api/runners',{networkLabel:names[region]});runners[region]=made;edge.set(made.runnerId,{ip:ADDRESS[region],cf:ORIGIN[region]})}
 {
  const listed=await ok('/api/runners'),kept=listed.find(r=>r.runnerId===existing);
  assert.equal(kept.networkLabel,'Existing location');assert.equal(kept.lastContactAt,seenAt,'the migration keeps what a location already had');assert.equal(kept.binding,null);assert.equal(kept.regionStatus.state,'unbound');
  for(const region of REGIONS){const row=listed.find(r=>r.runnerId===runners[region].runnerId);assert.equal(row.binding,null);assert.equal(row.region,null);assert.equal(row.regionStatus.state,'unbound');assert.equal(row.regionStatus.live,false)}
 }
 const spec=(region,extra={})=>({name:`Storefront from ${LABEL[region]}`,url:'https://runner-target.test/health',network:'public',regions:[region],canaryUrl:'https://canary.runner-target.test/canary',intervalMs:1800000,timeoutMs:2000,retries:0,failureQuorum:1,confirmSlots:1,recoverSlots:1,...extra});
 const exec=(region,{port=targets[region].port}={})=>{const child=runChild({origin,key:runners[region].key,runnerId:runners[region].runnerId,caPath:tls.caPath,targetPort:port});children.push(child.child.pid);return child};
 const run=async(...which)=>{try{await Promise.all(which.map(r=>exec(r).finish()))}catch(error){throw bridgeError??error}};

 // Without a binding, nothing selects a region, whatever the runner's name or origin says.
 {
  const refused=await api('/api/monitors',spec('eu'));
  assert.equal(refused.status,400);assert.match(refused.data.error,/No location is bound to Europe/);assert.match(refused.data.error,/A name or the place a runner connects from does not place it/);
  assert.equal(Number((await db.prepare('SELECT COUNT(*) n FROM monitors').first()).n),0,'a refused save writes nothing');
  assert.equal((await api('/api/monitors',{...spec('eu'),regions:['mars']})).status,400);
  assert.equal((await api('/api/monitors',{...spec('eu'),regions:REGIONS,probes:['local-a']})).status,400,'probes come from the regions');
 }

 // What an operator may bind: a public egress, a bounded range, a real region and a bounded time. Nothing is stored on a refusal.
 {
  const bind=(region,body)=>api(`/api/runners/${runners[region].runnerId}/binding`,body);
  const good={region:'na',network:'Acme Ashburn',egress:[EGRESS.na],days:30};
  for(const [bad,why] of [[{...good,egress:['10.0.0.5']},/not a public address/],[{...good,egress:['0.0.0.0/0']},/too wide/],[{...good,egress:['198.51.100.0/23']},/too wide/],[{...good,egress:[]},/one to 8 egress/],[{...good,region:'mars'},/Region is one of na, eu, apac/],[{...good,network:''},/Name the network/],[{...good,days:400},/1 to 365 days/],[{...good,extra:1},/region, network, egress/]]){
   const refused=await bind('na',bad);assert.equal(refused.status,400,JSON.stringify(bad));assert.match(refused.data.error,why);
  }
  assert.equal(validateBindingInput(good,0).egress[0],EGRESS.na);
  assert.equal((await db.prepare('SELECT bound_region FROM runners WHERE runner_id=?').bind(runners.na.runnerId).first()).bound_region,null);
  const hosted=await api('/api/runners/self-00000000-0000-4000-8000-000000000019/binding',good);assert.equal(hosted.status,400);assert.match(hosted.data.error,/hosted Worker has no region/);
 }

 // Bound, but no signed contact yet: unavailable, said plainly, and a save is refused with each location's reason.
 const bindAll=async()=>{for(const region of REGIONS)await ok(`/api/runners/${runners[region].runnerId}/binding`,{region,network:`${LABEL[region]} data centre`,egress:[EGRESS[region]],days:30})};
 await bindAll();
 {
  const listed=await ok('/api/runners'),row=listed.find(r=>r.runnerId===runners.eu.runnerId);
  assert.equal(row.binding.region,'eu');assert.equal(row.binding.network,'Europe data centre');assert.deepEqual(row.binding.egress,[EGRESS.eu]);assert.equal(row.region,null,'bound is not verified');
  const refused=await api('/api/monitors',spec('eu'));assert.equal(refused.status,400);assert.match(refused.data.error,/No location is verified for Europe now/);assert.match(refused.data.error,/Ohio: No signed contact yet/);
 }

 // Unsigned contact never verifies: a claim without the runner's signature, from a bound address, with a monitor waiting.
 // First the runners enrol and claim signed; each location is now verified from its own address.
 await run(...REGIONS);
 {
  const listed=await ok('/api/runners'),row=region=>listed.find(r=>r.runnerId===runners[region].runnerId);
  for(const region of REGIONS){assert.equal(row(region).region,region);assert.equal(row(region).regionLabel,LABEL[region]);assert.equal(row(region).regionStatus.live,true);assert.equal(row(region).networkLabel,names[region])}
  assert.deepEqual(row('eu').contactPlace,{country:'US',continent:'NA'},'the edge reading is shown, and decides nothing: this runner is in Europe by its binding');
  assert.deepEqual(row('na').contactPlace,{country:'DE',continent:'EU'});
 }

 // A runner pinned by hand to a region it is not verified for is refused by name and reason.
 {
  const pinned=await api('/api/monitors',{...spec('eu'),assignments:{'local-a':runners.na.runnerId}});
  assert.equal(pinned.status,400);assert.match(pinned.data.error,/Location Frankfurt is not verified for Europe/);
 }

 // Three separate monitors, one verified TLS address, one region each. The notification route is the product default made explicit:
 // no repeat, recovery notice on.
 const monitors={};
 for(const region of REGIONS){monitors[region]=await ok('/api/monitors',spec(region))}
 const destination=await ok('/api/notifications/destinations',{name:'Regional contact',enabled:true,kind:'webhook',url:'https://regional.example.com/hook'});
 for(const region of REGIONS){
  const route=`/api/monitors/${monitors[region].id}/alert-route`,current=await ok(route);
  const body={scope:'monitor',mode:'selected',destinationIds:[destination.id],expectedRevision:current.policies.find(p=>p.scope==='monitor').revision,contactSettings:{[destination.id]:{delayMinutes:0,repeatMinutes:0,maxRepeats:null,recovery:true,stopOnAck:false}}};
  const preview=await ok(route+'/preview',body);await ok(route+'/apply',{...body,digest:preview.digest});
  const saved=(await ok(route)).effective;assert.deepEqual(saved.destinationIds,[destination.id]);
  const settings=saved.contactSettings[destination.id];
  assert.equal(settings.repeatMinutes,0);assert.equal(settings.recovery,true);
 }
 for(const region of REGIONS){
  const {definition}=monitors[region],a=definition.assignments['local-a'];
  assert.deepEqual(definition.probes,['local-a']);assert.deepEqual(definition.regions,[region]);assert.equal(a.runnerId,runners[region].runnerId);assert.equal(a.region,region);assert.equal(a.networkLabel,LABEL[region],'the vantage is named for the region, never for the editable location name');
  assert.equal(definition.intervalMs,1800000);assert.equal(definition.confirmSlots,1);assert.equal(definition.retries,0);assert.equal(definition.url,'https://runner-target.test/health');assert.equal(definition.tlsTrust,undefined,'default certificate verification');
 }
 assert.equal(new Set(Object.values(monitors).map(m=>m.id)).size,3);

 const overview=async()=>(await api('/api/overview')).data,monitor=async region=>(await overview()).monitors.find(m=>m.id===monitors[region].id);
 const history=async region=>(await api(`/api/monitors/${monitors[region].id}/history`)).data;
 const alerts=async(region,kind)=>(await overview()).alerts.filter(a=>a.monitor_id===monitors[region].id&&a.kind===kind).length;
 // The scheduled cadence is 30 minutes: bring each monitor's next scheduled run due, as the clock would.
 const due=async(...which)=>{for(const region of which)await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,monitors[region].id).run()};

 // The acceptance window of a slot nobody answered closes: until then the newest evidence stays visible (existing behaviour), after it the part is missing.
 const expire=async region=>{await db.prepare("UPDATE slots SET lease_until=? WHERE monitor_id=? AND status='running' AND manual=0").bind(Date.now()-1,monitors[region].id).run()};

 // Independent first runs: each monitor has its own history of one observation, from its own region.
 await run(...REGIONS);
 for(const region of REGIONS){
  const rows=await history(region);assert.equal(rows.length,1,`${region} has its own history`);
  const seen=rows[0].observations;assert.equal(seen.length,1);assert.equal(seen[0].outcome,'pass');assert.equal(seen[0].status,200);assert.deepEqual(Object.keys(seen[0].placement).sort(),['network','observedAt','region']);assert.equal(seen[0].placement.region,region);assert.equal(seen[0].placement.network,`${LABEL[region]} data centre`);
  assert.equal((await monitor(region)).state.state,'Healthy');
 }

 // Europe's target breaks: one failure confirms (with the external check passing there), one incident, Europe only. The others stay Healthy.
 mode.eu=503;await due(...REGIONS);await run(...REGIONS);
 assert.equal((await monitor('eu')).state.state,'Failing');assert.equal(await alerts('eu','trigger'),1);
 for(const region of ['na','apac']){assert.equal((await monitor(region)).state.state,'Healthy');assert.equal(await alerts(region,'trigger'),0);assert.equal((await history(region)).length,2)}
 assert.equal((await history('eu')).length,2);

 // Asia-Pacific's runner starts connecting from an address outside its bound egress (here a European one): relocated. It is handed
 // nothing, its monitor reads Unknown with the reason, and it neither recovers nor alerts. The others are untouched.
 edge.set(runners.apac.runnerId,{ip:'203.0.113.99',cf:ORIGIN.apac});
 await due(...REGIONS);await run(...REGIONS);
 {
  const rows=await history('apac');assert.equal(rows.at(0).observations.length,0,'a relocated runner is handed nothing for its region');
  const current=await monitor('apac'),missing=current.checking.missing;
  assert.deepEqual(missing.map(m=>[m.region,m.reason]),[['apac','relocated']]);assert.match(missing[0].detail,/outside the egress bound for Asia-Pacific/);
  await expire('apac');assert.equal((await monitor('apac')).state.state,'Unknown','a region with no evidence is Unknown, never Healthy');assert.equal(await alerts('apac','recovery'),0);assert.equal(await alerts('apac','trigger'),0);
  const listed=await ok('/api/runners');assert.equal(listed.find(r=>r.runnerId===runners.apac.runnerId).region,null);assert.equal(listed.find(r=>r.runnerId===runners.apac.runnerId).regionStatus.state,'relocated');
  assert.equal((await monitor('eu')).state.state,'Failing');assert.equal(await alerts('eu','trigger'),1,'one incident throughout');assert.equal((await monitor('na')).state.state,'Healthy');
  const refused=await api('/api/monitors/'+monitors.apac.id,{...monitors.apac.definition,enabled:true},{},'PATCH');assert.equal(refused.status,400);assert.match(refused.data.error,/No location is verified for Asia-Pacific now/);
 }
 // A part the runner held while verified is refused if its result arrives from somewhere else; from the right place it passes the region gate.
 {
  const call=(region,path,body,ip=ADDRESS[region],{sign=true}={})=>{const at=String(Date.now()),text=JSON.stringify(body),sig=createHmac('sha256',runners[region].key).update(`${at}.${text}`).digest('hex');
   return api(path,body,{'x-runner-key':runners[region].key,'x-runner-id':runners[region].runnerId,'x-edge-ip':ip,...(sign?{'x-sent-at':at,'x-runner-signature':sig}:{})})};
  assert.equal((await api(`/api/monitors/${monitors.na.id}/run`,{})).status,200);
  await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()+3600000,monitors.na.id).run();
  // An unsigned claim from the bound address verifies nothing and is handed nothing for a regional probe.
  const unsigned=await call('na','/api/runner/claim',{},ADDRESS.na,{sign:false});assert.equal(unsigned.status,200);assert.equal(unsigned.data.task,null,'unsigned contact selects no region');
  const claimed=await call('na','/api/runner/claim',{});assert.equal(claimed.status,200);const task=claimed.data.task;assert.ok(task?.probes.includes('local-a'),'signed from the bound address, North America takes its part');
  const now=Date.now(),attempt={id:randomUUID(),probe:'local-a',attempt:0,startedAt:now-50,completedAt:now,durationMs:50,runnerVersion:'uptime-node/0.1.0',outcome:'pass',status:200,bytes:0,checks:[{assertion:'status',pass:true,reason:'HTTP 200'}]};
  const refused=await call('na','/api/runner/results',{slotId:task.id,attempts:[attempt]},'203.0.113.77');assert.equal(refused.status,400);assert.match(refused.data.error,/does not verify for the region/);
  // From its own address the region gate passes; this hand-made observation then fails ordinary evidence validation (a missing external check, or its times), which no region can change.
  const accepted=await call('na','/api/runner/results',{slotId:task.id,attempts:[attempt]});assert.doesNotMatch(JSON.stringify(accepted.data),/does not verify for the region/);assert.match(accepted.data.error,/^(Invalid observation evidence|Configured canary evidence required)$/);
 }

 // Silent past the reporting window: stale, named as such. The runners that keep reporting stay verified.
 edge.set(runners.apac.runnerId,{ip:ADDRESS.apac,cf:ORIGIN.apac});
 await new Promise(r=>setTimeout(r,4500));await run('na','eu');
 {
  const missing=(await monitor('apac')).checking.missing;assert.deepEqual(missing.map(m=>[m.region,m.reason]),[['apac','silent']]);assert.match(missing[0].detail,/No signed contact in the last 4 seconds/);
  assert.deepEqual((await monitor('na')).checking.missing,[]);
 }

 // A binding altered after it was sealed does not verify: the seal covers this installation, this runner and every bound fact.
 await db.prepare("UPDATE runners SET bound_egress=? WHERE runner_id=?").bind(JSON.stringify(['0.0.0.0/24','192.0.2.0/24']),runners.apac.runnerId).run();
 await due('apac');await run('apac');
 {
  const missing=(await monitor('apac')).checking.missing;assert.deepEqual(missing.map(m=>[m.region,m.reason]),[['apac','invalid']]);assert.match(missing[0].detail,/does not verify for this installation and runner/);assert.equal((await history('apac')).at(0).observations.length,0);await expire('apac');assert.equal((await monitor('apac')).state.state,'Unknown');
 }
 // The operator attests again: verified on the next signed contact, and the monitor reports from Asia-Pacific once more.
 await ok(`/api/runners/${runners.apac.runnerId}/binding`,{region:'apac',network:'Asia-Pacific data centre',egress:[EGRESS.apac],days:30});
 await due('apac');await run('apac');
 {
  assert.deepEqual((await monitor('apac')).checking.missing,[]);const rows=await history('apac');assert.equal(rows.at(0).observations[0].outcome,'pass');assert.equal((await monitor('apac')).state.state,'Healthy');assert.equal(await alerts('apac','recovery'),0,'no incident, so nothing to recover');
 }

 // Re-bound to another region: the monitor pinned to the old one is not checking, and a new save names why.
 await ok(`/api/runners/${runners.na.runnerId}/binding`,{region:'eu',network:'Mistaken',egress:[EGRESS.na],days:30});
 await due('na');await run('na');
 {
  const missing=(await monitor('na')).checking.missing;assert.deepEqual(missing.map(m=>[m.region,m.reason]),[['na','rebound']]);assert.match(missing[0].detail,/now verified for Europe, not North America/);
  await expire('na');assert.equal((await monitor('na')).state.state,'Unknown');
 }
 await ok(`/api/runners/${runners.na.runnerId}/binding`,{region:'na',network:'North America data centre',egress:[EGRESS.na],days:30});
 await due('na');await run('na');assert.deepEqual((await monitor('na')).checking.missing,[]);assert.equal((await monitor('na')).state.state,'Healthy');
 // Clearing a binding makes the location unverified at once.
 await ok(`/api/runners/${runners.na.runnerId}/binding`,undefined,'DELETE');
 assert.equal((await ok('/api/runners')).find(r=>r.runnerId===runners.na.runnerId).regionStatus.state,'unbound');
 await ok(`/api/runners/${runners.na.runnerId}/binding`,{region:'na',network:'North America data centre',egress:[EGRESS.na],days:30});await due('na');await run('na');

 // Europe's target recovers; its region is verified again: the one incident recovers once, with the recovery notice.
 mode.eu=200;await due('eu');await run('eu');
 assert.equal((await monitor('eu')).state.state,'Healthy');assert.equal(await alerts('eu','recovery'),1);assert.equal(await alerts('eu','trigger'),1,'one incident throughout');
 for(const region of ['na','apac'])assert.equal(await alerts(region,'trigger'),0,`${region} never had an incident`);
 console.log('PROBE-001 regional journey passed: three separate monitors of one verified TLS address, one per operator-bound region; unbound, unsigned, silent, relocated, tampered and re-bound capacity read Unknown and never Healthy; one Europe incident opened and recovered once; the edge reading and names selected nothing');
}finally{
 for(const target of Object.values(targets))await close(target);
 await close(control);await worker?.dispose();await rm(directory,{recursive:true,force:true});
}
