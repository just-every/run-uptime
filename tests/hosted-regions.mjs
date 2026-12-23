// PROBE-001 through the public doors: a hosted installation with no runner checks public monitors from North America, Europe and
// Asia-Pacific itself. The emitted Worker runs under Miniflare with its RegionProbe Durable Object (location hints do nothing
// locally); only the network edge is faked: public DNS, the targets, and Cloudflare's trace, which answers the data center (colo) this
// test chooses for the next check. Each result is stamped with the colo its object measured; a colo outside the region, or none, is
// refused at once in that check's own history (Unknown with the reason, never Healthy, no recovery, a fresh object generation next).
// A refusal that returns after its check's window reads Unknown at once, also to a conditional detail poll. Restored history must
// carry a colo of its own region, its assignments must name the regions the monitor asked for, every pinned result needs placement,
// and only the Worker's own attempt-zero refusal may omit placement or the external check; the page names a regional check by its
// region code. Console kicks, mixed operator/hosted monitors (whoever claims first, also an agent's monitor whose parts are admitted
// separately) and manual Run reach the regions; a location whose claim verifies no region is never handed an agent's started pinned
// part, and takes its other agent monitor instead; pausing and importing keep a bound location; a local installation still needs a bound
// location.
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {hostedRuntime} from './hosted-auth-runtime.mjs';
import {testAuthBindings,definitionDoor} from './auth-test-support.mjs';
import {splitSql} from './migration-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {seedTool} from './business-monitor-mcp.mjs';
import {accessToken,autonomousPolicy,policyEnvelope,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {locationNamer} from '../public/monitor-rules.js';

const origin='https://uptime.example.test',HOSTED='self-00000000-0000-4000-8000-000000000019';
const LABEL={na:'North America',eu:'Europe',apac:'Asia-Pacific'},COLO={na:'IAD',eu:'LHR',apac:'HKG'};
const edge={colo:'IAD',status:200,traces:0,traceDelay:0,hooks:[]};
const outbound=async request=>{
 const url=new URL(request.url);
 if(url.origin==='https://cloudflare-dns.com'){const a=url.searchParams.get('type')==='A';return Response.json({Status:0,Answer:[{type:a?1:28,data:a?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]})}
 // Cloudflare's trace as a Durable Object sees it: loc is the caller's country, colo the object's data center.
 if(url.href==='https://www.cloudflare.com/cdn-cgi/trace'){edge.traces++;if(edge.traceDelay)await new Promise(r=>setTimeout(r,edge.traceDelay));return new Response(`fl=0f0\nh=www.cloudflare.com\nip=2a06:98c0:3600::103\nts=1\nvisit_scheme=https\ncolo=${edge.colo}\nloc=AU\n`,{headers:{'content-type':'text/plain'}})}
 if(url.origin==='https://hooks.example.com'){edge.hooks.push(JSON.parse(await request.text()));return new Response('ok')}
 if(url.origin==='https://status.example.org')return new Response('ok',{status:200});
 assert.equal(url.origin,'https://shop.example.test','only declared targets leave the Worker');
 return new Response(edge.status===200?'open':'down',{status:edge.status,headers:{'content-type':'text/plain'}});
};
// The installation's Business, which signs its agent's policy and access (step 6).
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const signer={privateKey:pair.privateKey,kid:'regions-business',issuer:'https://business.example.test',installationId:randomUUID()};
const business=randomUUID(),sub=randomUUID(),keys=JSON.stringify({[signer.kid]:await crypto.subtle.exportKey('jwk',pair.publicKey)});
const trust={RER_OWNER_CLAIM_ISSUER:signer.issuer,RER_OWNER_CLAIM_INSTALLATION_ID:signer.installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:keys,
 RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:signer.issuer,audience:origin,subject:signer.installationId,keys:JSON.parse(keys)})};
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
  const tick=()=>worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})});
  const scheduled=async()=>{const response=await tick();assert.equal(response.status,204,await response.text())};
  return {db,call,json,scheduled,tick,send,cookie:()=>cookie};
 };
 // A hosted installation, mail off, no runner anywhere.
 const hosted=await start('hosted',{...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'none',...trust});
 const {db,call,json,scheduled,tick,send}=hosted;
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
 // A refusal that comes back after its check's window closed: the window ends while Europe's object is still out (its trace answers
 // late), then the object reports ORD. The authority fence refuses the late result and the check is closed with it, so Europe and the
 // monitor read Unknown at once, not the older Healthy until the next run's cleanup; the console's conditional detail poll with the
 // validator it got while the check was out gets the new state too, not 304.
 const historyCount=(await json(await call(`/api/monitors/${eu}/history`))).length;
 edge.colo='ORD';edge.traceDelay=2500;
 await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,eu).run();
 const lateRun=tick();
 await wait('the Worker claimed Europe',async()=>(await db.prepare('SELECT hosted_claim FROM monitors WHERE id=?').bind(eu).first()).hosted_claim);
 const detail=tag=>send(`${origin}/api/overview?monitor=${eu}`,{headers:{origin,cookie:hosted.cookie(),...(tag?{'if-none-match':tag}:{})}});
 const out=await detail(),tag=out.headers.get('etag');
 assert.equal((await json(out)).monitors.find(m=>m.id===eu).state.state,'Healthy');assert.equal((await detail(tag)).status,304,'unchanged while the check is out');
 await db.prepare("UPDATE monitors SET hosted_claim=json_set(hosted_claim,'$.leaseUntil',?) WHERE id=?").bind(Date.now(),eu).run();
 await (await lateRun).text();edge.traceDelay=0;
 const polled=await detail(tag);assert.equal(polled.status,200,'the closed check changes the detail validator at once');
 assert.equal((await polled.json()).monitors.find(m=>m.id===eu).state.state,'Unknown','a conditional poll reads Unknown at once');
 seen=await monitorOf(eu);
 assert.equal(seen.state.state,'Unknown','a refusal after the window reads Unknown at once');assert.equal(regionState(seen,'eu'),'Unknown');
 const [closed]=await json(await call(`/api/monitors/${eu}/history`));
 assert.equal(closed.status,'interrupted');assert.deepEqual(closed.observations,[],'the late result itself is never accepted');
 assert.equal((await json(await call(`/api/monitors/${eu}/history`))).length,historyCount+1);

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
 // `definition` changes every stored copy of that check's monitor definition (monitor, revisions, slots) the same way; `change` applies
 // to the target result and `others` to the monitor's other results, so the history is consistent apart from what the case is about.
 const restoreAs=async(change,definition,others)=>{
  const payload=structuredClone(exported.payload),chosen=target(payload),id=chosen.slot_id.split(':')[0],all=[...Object.values(payload.tables),...Object.values(payload.productTables??{})].flat();
  for(const r of all)if(typeof r?.definition==='string'&&(r.monitor_id??r.id)===id){const d=JSON.parse(r.definition);definition(d);r.definition=JSON.stringify(d)}
  for(const r of rows(payload))if(r.slot_id.split(':')[0]===id){const o=JSON.parse(r.evidence);(r===chosen?change:others)(o);r.evidence=JSON.stringify(o);r.attempt=o.attempt}
  const response=await call('/api/restore',reseal(payload));assert.notEqual(response.status,200);return (await response.json()).error;
 };
 // What a part that could not run there reports: a `vantage` error, no placement, no external check.
 const vantageError=(version,kept=[])=>o=>{for(const key of Object.keys(o))if(!['id','probe','attempt','startedAt','completedAt','durationMs',...kept].includes(key))delete o[key];
  Object.assign(o,{runnerVersion:version,outcome:'runner_error',checks:[{assertion:'vantage',pass:false,reason:'This check did not run in Europe.'}]})};
 const elsewhere=`self-${randomUUID()}`,operatorRunner=d=>{d.assignments['local-a'].runnerId=elsewhere};
 assert.doesNotMatch(await restore(()=>{}),/placement/i,'unchanged regional history validates');
 assert.doesNotMatch(await restore(vantageError('uptime-worker/0.1.0')),/placement|canary|evidence/i,'the Worker\'s own refusal validates without placement or external check');
 // The monitor's other results keep an external check of their own, so each case's history is consistent apart from its subject.
 const sample=JSON.parse(target(exported.payload).evidence).canary;
 const canaried=o=>{o.canary??={...sample,id:randomUUID(),probe:o.probe,startedAt:o.startedAt,completedAt:o.completedAt,durationMs:o.durationMs};o.canary.runnerVersion=o.runnerVersion};
 const bare=o=>{delete o.placement;delete o.canary},onOperator=o=>{delete o.placement;o.runnerVersion='uptime-node/0.1.0';canaried(o)};
 const opPlaced=o=>{o.placement={region:'eu',network:'Ops network',observedAt:o.completedAt}};
 const inNorthAmerica=o=>{if(o.placement)o.placement={...o.placement,region:'na',network:'Cloudflare ORD',colo:'ORD'}};
 for(const [label,change,pattern,definition,others] of [
  ['a European result placed in ORD',o=>{o.placement={...o.placement,network:'Cloudflare ORD',colo:'ORD'}},/Unexpected placement evidence/],
  ['a Node runner attempt carrying a Cloudflare data center',o=>{o.runnerVersion='uptime-node/0.1.0'},/Unexpected placement evidence/],
  ['a data center that is not a string',o=>{o.placement={...o.placement,colo:['LHR']}},/Unexpected placement evidence/],
  ['a regional pass without placement',o=>{delete o.placement},/Regional evidence requires its placement/],
  ['a Node runner error on the Worker\'s regional check, without placement',vantageError('uptime-node/0.1.0',['canary']),/Regional evidence requires its placement/],
  ['a Node location\'s vantage error without its external check',o=>{vantageError('uptime-node/0.1.0')(o);opPlaced(o)},/Configured canary evidence required/,operatorRunner,o=>{opPlaced(o);canaried(o)}],
  ['European intent with a North America assignment, placed in ORD',inNorthAmerica,/Archive assignment contradicts its region/,d=>{d.assignments['local-a'].region='na'},inNorthAmerica],
  ['European intent with no assignments, external check, canary or placement',bare,/Archive assignment contradicts its region/,d=>{delete d.assignments;delete d.externalCheck},bare],
  ['a North America location\'s pass without placement',onOperator,/Regional evidence requires its placement/,d=>{d.regions=['na'];d.assignments['local-a']={...d.assignments['local-a'],runnerId:elsewhere,region:'na',networkLabel:'Ops'}},onOperator],
  ['the Worker\'s vantage error at retry index 1, without placement or external check',o=>{vantageError('uptime-worker/0.1.0')(o);o.attempt=1},/Regional evidence requires its placement/,d=>{d.retries=1},o=>{if(o.outcome==='target_failure')o.attempt=1}],
  ['the Worker\'s vantage error placed in LHR, without its external check',vantageError('uptime-worker/0.1.0',['placement']),/Configured canary evidence required/],
 ])assert.match(definition?await restoreAs(change,definition,others):await restore(change),pattern,label);
 // Nonregional history from before regions (no regions, no assignments) still validates.
 assert.doesNotMatch(await restoreAs(bare,d=>{delete d.regions;delete d.assignments;delete d.externalCheck},bare),/assignment|placement|canary|evidence/i,'nonregional history validates');
 // The page names a regional check for its region code, never its saved label: a Europe check saved as "North America" reads Europe.
 const relabelled=structuredClone(monitors.eu.definition);relabelled.assignments['local-a'].networkLabel='North America';
 assert.equal(locationNamer(relabelled,await json(await call('/api/runners')))('local-a'),'Europe');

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

 // 6. A location an operator adds and binds to North America (Locations › Add location, Bind region), verified by its own signed
 // claim from a bound address. A monitor of North America and Europe uses it for North America and the Worker's own Europe. When the
 // Worker claims first, it delivers Europe although the operator's part is still out. When the operator claims first, with no console
 // activity and no Cron run after it, its claim takes North America and wakes the Worker, which delivers Europe within the lease.
 const ops=await json(await call('/api/runners',{networkLabel:'Ops New York'})),operator=ops.runnerId;
 await json(await call(`/api/runners/${operator}/binding`,{region:'na',network:'Ops network',egress:['192.0.2.0/24'],days:30}));
 // `from` is the address the claim comes from; by default one inside the bound egress.
 const runnerClaim=async from=>{const at=String(Date.now()),text='{}',signature=createHmac('sha256',ops.key).update(`${at}.${text}`).digest('hex');
  return (await json(await send(origin+'/api/runner/claim',{method:'POST',headers:{'content-type':'application/json','x-runner-id':operator,'x-runner-key':ops.key,'x-sent-at':at,'x-runner-signature':signature,...(from?{'cf-connecting-ip':from}:{})},body:text}))).task};
 assert.equal(await runnerClaim(),null,'its first signed claim verifies North America');
 const contact=at=>db.prepare('UPDATE runners SET signed_contact_at=? WHERE runner_id=?').bind(at,operator).run();
 edge.colo='LHR';
 const mixed=await json(await call('/api/monitors',{...spec('na'),name:'Shop mixed',regions:['na','eu']}));
 assert.deepEqual(Object.values(mixed.definition.assignments).map(a=>[a.runnerId,a.region]),[[operator,'na'],[HOSTED,'eu']]);
 await scheduled();
 const delivered=await wait('the Worker delivered Europe of a mixed monitor',async()=>(await history(mixed.id))[0]);
 assert.deepEqual(delivered.observations.map(o=>[o.probe,o.outcome,o.placement.colo]),[['local-b','pass','LHR']],'Europe ran; North America waits for its operator');
 assert.deepEqual((await runnerClaim())?.probes,['local-a'],'the operator takes its waiting North America part');
 await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,mixed.id).run();
 const operatorFirst=await runnerClaim();
 assert.deepEqual(operatorFirst?.probes,['local-a'],'the operator claims the next check first and takes North America');
 const woken=await wait('the operator\'s claim woke the Worker for Europe',async()=>(await history(mixed.id)).find(slot=>slot.id===operatorFirst.id));
 assert.deepEqual(woken.observations.map(o=>[o.probe,o.outcome,o.placement.colo]),[['local-b','pass','LHR']],'Europe ran in the check the operator started');
 // The same monitor made by the installation's agent: each runner's part of a check is admitted separately (uptime.checks.dispatch).
 // The Worker starts the first check and the operator's own admission then takes North America; when the operator claims the next
 // check first, its admitted claim keeps its verified region and wakes the Worker, whose own admission delivers Europe in the lease.
 const signed=(type,fields)=>{const iat=seconds();return signJws(signer.privateKey,signer.kid,type,{v:1,iss:signer.issuer,aud:origin,email:testAuthBindings.OWNER_EMAIL,jti:randomUUID(),iat,exp:iat+300,...fields})};
 await json(await call('/api/rer/business-settings',{settings:await signed('rer-business-settings+jwt',{sub:signer.installationId,business,owner_id:sub,rev:1,values:{},logo:null,team:null})}));
 const manager={origin,signer,person:{email:testAuthBindings.OWNER_EMAIL,sub},business,consent:randomUUID(),agentId:'regions-manager',seq:0,revision:0,surface:{specialist:'monitoring-operator',tools:[{scope:'uptime:operate'},{scope:'uptime:read'}]}};
 await json(await call('/api/rer/agent-policy',{policy:(await policyEnvelope(manager,autonomousPolicy())).policy}));
 const created=await seedTool(send,{resource:origin+'/mcp',access_token:await accessToken(manager)},'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{...spec('na'),name:'Shop mixed by an agent',regions:['na','eu'],failureQuorum:2}});
 assert.equal(created.result?.isError,false,JSON.stringify(created.message));
 assert.deepEqual(created.result.structuredContent.warnings?.filter(w=>w.code==='failure_quorum_not_used').length,1,'an agent hears that the external check, not its quorum, decides');
 const managed=created.result.structuredContent.id;
 await scheduled();
 const first=await wait('the Worker\'s admission delivered Europe of the agent\'s check',async()=>(await history(managed))[0]);
 assert.deepEqual(first.observations.map(o=>[o.probe,o.outcome,o.placement.colo]),[['local-b','pass','LHR']]);
 assert.deepEqual((await runnerClaim())?.probes,['local-a'],'the operator\'s own admission takes North America of the check the Worker started');
 await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,managed).run();
 const admittedFirst=await runnerClaim();
 assert.deepEqual(admittedFirst?.probes,['local-a'],'the operator\'s admitted claim keeps its verified North America');
 const admittedWoken=await wait('the operator\'s admitted claim woke the Worker for Europe',async()=>(await history(managed)).find(slot=>slot.id===admittedFirst.id));
 assert.deepEqual(admittedWoken.observations.map(o=>[o.probe,o.outcome,o.placement.colo]),[['local-b','pass','LHR']],'Europe ran in the check the operator\'s admission started');
 // The location moves (its claims now come from outside the bound egress, as after a lapsed binding or a rebind: they verify no
 // region) while the Worker has started the agent's next check. The agent also has the location check a site of its own, unpinned.
 // The location's claim is never handed the North America part it cannot take, so that part is not admitted again on every poll,
 // and the claim takes the location's own agent monitor. Back at its bound address, the location takes North America in that check.
 const {regions:_,...unpinned}=spec('na');
 const own=await seedTool(send,{resource:origin+'/mcp',access_token:await accessToken(manager)},'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{...unpinned,name:'Shop from the operator by an agent',assignments:{'local-a':operator}}});
 assert.equal(own.result?.isError,false,JSON.stringify(own.message));
 const ownId=own.result.structuredContent.id;
 await db.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,managed).run();
 await scheduled();
 const restarted=await wait('the Worker started the agent\'s next check',async()=>(await history(managed)).find(slot=>slot.id!==admittedFirst.id&&slot.id!==first.id));
 const moved=await runnerClaim('198.51.100.7');
 assert.deepEqual([moved?.monitorId,moved?.probes],[ownId,['local-a']],'the moved location takes its own agent monitor, not the started North America part');
 assert.equal(await runnerClaim('198.51.100.7'),null,'nothing else is handed to the moved location');
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM uptime_agent_handoffs WHERE runner_id=? AND instr(operation_key,?)=1').bind(operator,`runner:${operator}:${restarted.id}:`).first()).n,0,'the part it cannot take is never handed over for admission');
 const back=await runnerClaim();
 assert.deepEqual([back?.id,back?.probes],[restarted.id,['local-a']],'back at its bound address, the location takes North America of the started check');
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
 console.log('PROBE-001 hosted regions passed: three monitors checked from North America (IAD), Europe (LHR) and Asia-Pacific (HKG) with no runner, each result stamped with its measured data center; ORD and no data center refused at once in their own checks (Unknown, never Healthy, no recovery, fresh object generation), AMS accepted and recovered the one incident, a refusal after the window read Unknown at once; restored placement must match its region and the Worker, assignments must match the regions asked for, and only the Worker’s refusal omits placement or external check; a conditional detail poll after a late refusal reads Unknown at once; a console kick, a mixed operator/hosted monitor claimed by either side first (also an agent’s, admitted per part) and manual Run reach the regions; a moved location takes its own agent monitor, never a started part it cannot take; pausing and importing keep the bound location; a local installation still refuses');
}finally{
 for(const worker of runtimes)await worker.dispose();
 await rm(directory,{recursive:true,force:true});
}
