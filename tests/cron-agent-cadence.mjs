import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {accessToken,autonomousPolicy,policyEnvelope,renewalEnvelope,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {restoreBackup,saveBackup} from '../scripts/backup.mjs';
import {sessionCookie,signInOwner,testAuthBindings} from './auth-test-support.mjs';
import {seedTool} from './business-monitor-mcp.mjs';
import {cadenceTarget,dispatchCron,migrate,migrationPlan,minute,origin,runtime} from './cron-d1-history-fixture.mjs';
import {cleanupDirectory,runtimeDirectory} from './notify-acceptance-runtime.mjs';

// The same backup in an empty installation gives the same history and the same figures, each check once.
async function proveRestoredFigures({file,cookie,request,id,before,period,through}){
 await restoreBackup({origin,input:file},{env:{UPTIME_ACCESS_COOKIE:cookie},pause:0,say(){},fetcher:request});
 const get=async path=>{const response=await request(path,{headers:{cookie}});assert.equal(response.status,200,path);return response.json()};
 const history=(await get(`/api/monitors/${id}/history`)).filter(slot=>slot.due_at<=through);
 const evidence=slots=>slots.map(({id,due_at,status,revision,missed_count,observations})=>({id,due_at,status,revision,missed_count,observations}));
 assert.deepEqual(evidence(history),evidence(before.history));
 const {monitor:_,...report}=before.report,{monitor:paused,...figures}=await get(`/api/v1/monitors/${id}/report?${period}`);
 assert.deepEqual(figures,report);assert.deepEqual(await get(`/api/v1/monitors/${id}/response-times?${period}`),before.responses);
}

// Days later the finished checks and their handoffs are stored in less room. The audit stays as it was written.
// Nothing an owner or an agent reads about them changes.
async function proveStoredHistory({worker,request,post,cookie,manager,adopted,id,from,through,at,directory,restored}){
 const db=await worker.getD1Database('DB'),service=await worker.getWorker();
 const turn=Math.ceil((through+4*24*60*minute)/(5*minute))*5*minute+4*minute;
 const count=async sql=>(await db.prepare(sql).first()).n;
 const read=async()=>{
  at(turn+10*minute);
  const get=async path=>{const response=await request(path,{headers:{cookie}});assert.equal(response.status,200,path);return response.json()};
  const audit=await get('/agents/api/audit');
  const period=`period=custom&from=${from}&to=${through}`;
  return {history:(await get(`/api/monitors/${id}/history`)).filter(slot=>slot.due_at<=through),
   report:await get(`/api/v1/monitors/${id}/report?${period}`),responses:await get(`/api/v1/monitors/${id}/response-times?${period}`),
   audit:audit.rows.filter(row=>row.at<=new Date(through).toISOString()),differs:audit.differs_from_policy};
 };
 // As an earlier version wrote it: every rule of the policy, and the use of each, whichever of them can decide the call.
 const {sequence}=await db.prepare("SELECT sequence FROM agent_door_audit WHERE json_type(row,'$.continuation_item_id')='text' ORDER BY sequence LIMIT 1").first();
 const others=Array.from({length:12},(_,index)=>({id:'other-'+index,class:'another-class-'+index,decision:'allow'}));
 await db.prepare(`UPDATE agent_door_audit SET evidence=json_set(evidence,'$.document.rules',json(?),'$.usage',json(?)) WHERE sequence=?`).bind(
  JSON.stringify([...JSON.parse((await db.prepare("SELECT json_extract(evidence,'$.document.rules') AS rules FROM agent_door_audit WHERE sequence=?").bind(sequence).first()).rules),...others]),
  JSON.stringify(Object.fromEntries(others.map(rule=>[rule.id+':uptime:operate',7]))),sequence).run();
 const evidence=()=>db.prepare('SELECT evidence FROM agent_door_audit WHERE sequence=?').bind(sequence).first('evidence');
 at(turn-2*minute);
 const {policy}=await renewalEnvelope(manager,adopted);
 assert.equal((await post('/api/rer/agent-policy',{policy})).status,200);
 await dispatchCron(service,turn-minute);
 const before=await read(),written=await evidence(),audits=await count(`SELECT COUNT(*) AS n FROM agent_door_audit WHERE at<='${new Date(through).toISOString()}'`);
 // A backup that began before the checks moved finds each of them after they have.
 await db.prepare(`INSERT OR REPLACE INTO uptime_mfa_proofs(session_id,operator_id,operator_version,verified_at,method) SELECT id,operator_id,operator_version,?,'totp' FROM oa_sessions`).bind(turn+10*minute).run();
 const page=async path=>{const response=await request('/api/archive/pages'+path,{headers:{cookie}});assert.equal(response.status,200,path);return response.json()};
 const definitions=new Map((await db.prepare('SELECT * FROM revisions').all()).results.map(row=>[row.monitor_id+':'+row.revision,row.definition]));
 // A packed check leaves its definition to its revision. As rows, it is what it was before it was packed.
 const rows=tables=>tables.packed_checks?{slots:tables.packed_checks.map(({attempts,missed_count,...check})=>({...check,status:'complete',definition:definitions.get(check.monitor_id+':'+check.revision),lease_owner:'restored-inactive',lease_until:0,missed_count,manual:0})),
  observations:tables.packed_checks.flatMap(({id:slot_id,attempts})=>attempts.map(o=>({id:o.id,slot_id,probe:o.probe,attempt:o.attempt,evidence:JSON.stringify(o)})))}:tables;
 const {parts}=await page(''),backup=async()=>{
  const found={slots:new Map(),observations:new Map()};
  for(const part of parts.filter(({part})=>['slots','waiting_checks','packed_checks'].includes(part)))for(let after=0;after!==null;){
   const {tables:sent,next}=await page(`/${part.part}?after=${after}&through=${part.through}`),tables=rows(sent);after=next;
   for(const name of ['slots','observations'])for(const row of tables[name])if((row.slot_id??row.id).startsWith(id+':')&&Number((row.slot_id??row.id).split(':').at(-1))<=through)found[name].set(row.id,row);
  }
  return Object.fromEntries(Object.entries(found).map(([name,rows])=>[name,[...rows.values()].sort((a,b)=>a.id<b.id?-1:1)]));
 };
 const kept=await backup();assert.equal(kept.slots.length,before.history.length);assert.ok(kept.observations.length>=kept.slots.length);
 const old=`FROM slots WHERE monitor_id='${id}' AND due_at<=${through}`;
 assert.equal(await count(`SELECT COUNT(*) AS n ${old}`),before.history.length);
 assert.ok(before.audit.length>=12&&before.differs===0,'the audit explains every decision');
 assert.ok(before.history.length>=4&&before.report.availability,'the checks and their report are there to compare');
 // The checks move while a backup is read: after their rows, before their buckets. The file holds them in both places.
 const file=join(directory,'moved.ndjson');let packing=true;
 const saved=await saveBackup({origin,output:file},{env:{UPTIME_ACCESS_COOKIE:cookie},pause:0,say(){},fetcher:async(url,init)=>{
  if(packing&&url.includes('/waiting_checks?')){packing=false;await dispatchCron(service,turn);await dispatchCron(service,turn+5*minute)}
  return request(url,init);
 }});
 assert.ok(!packing&&saved.rows.packed_checks>=before.history.length);
 await proveRestoredFigures({file,cookie:await restored.signIn(turn+10*minute),request:restored.request,id,before,period:`period=custom&from=${from}&to=${through}`,through});
 assert.deepEqual(await read(),before,'history, report, response times and audit read exactly as before');
 assert.equal(await count(`SELECT COUNT(*) AS n ${old}`),0,'finished checks have no rows of their own any more');
 assert.deepEqual(await backup(),kept,'the backup holds the same checks, wherever they stand');
 assert.equal(await count('SELECT COUNT(*) AS n FROM observations o WHERE NOT EXISTS(SELECT 1 FROM slots s WHERE s.id=o.slot_id)'),0);
 assert.equal(await count('SELECT COUNT(*) AS n FROM runner_assignments a WHERE NOT EXISTS(SELECT 1 FROM slots s WHERE s.id=a.slot_id)'),0);
 assert.equal(await evidence(),written,'an old audit row keeps the whole policy it was written with');
 assert.equal(await count(`SELECT COUNT(*) AS n FROM agent_door_audit WHERE at<='${new Date(through).toISOString()}'`),audits,'no audit row goes');
 const handoffs=await db.prepare('SELECT COUNT(*) AS n,SUM(args=? AND principal=?) AS emptied,COUNT(DISTINCT operation_key) AS keys FROM uptime_agent_handoffs WHERE delivered_at<=?').bind('{}','{}',through).first();
 assert.ok(handoffs.n>=12&&handoffs.emptied===handoffs.n&&handoffs.keys===handoffs.n,'a delivered handoff keeps its keys');
 // A handoff outlives the thirty days in which its key can be repeated, and then goes.
 await db.prepare('UPDATE uptime_agent_handoffs SET delivered_at=delivered_at-? WHERE delivered_at<=?').bind(30*24*60*minute,through).run();
 await dispatchCron(service,turn+10*minute);
 assert.equal(await count(`SELECT COUNT(*) AS n FROM uptime_agent_handoffs WHERE delivered_at<=${through}`),0);
 assert.deepEqual(await read(),before);
}

export async function proveAgentCadence(){
 const directory=await runtimeDirectory();
 const {privateKey,publicKey}=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const signer={privateKey,kid:'cadence-fixture',issuer:'https://business.example.test',installationId:randomUUID()};
 const keys={[signer.kid]:await webcrypto.subtle.exportKey('jwk',publicKey)};
 const {OWNER_EMAIL:email}=testAuthBindings;
 const business=randomUUID(),sub=randomUUID(),first=Math.ceil(Date.now()/minute)*minute+minute;
 let now=first-2000;
 const signed=(type,fields)=>signJws(privateKey,signer.kid,type,{
  v:1,iss:signer.issuer,aud:origin,email,jti:randomUUID(),iat:seconds(now),exp:seconds(now)+300,...fields,
 });
 let worker,empty;
 try{
  const bindings={MAIL_PROVIDER:'none',UPTIME_START_URL:cadenceTarget,BUSINESS_NAME:'Alder Instruments',
    RER_OWNER_CLAIM_ISSUER:signer.issuer,RER_OWNER_CLAIM_INSTALLATION_ID:signer.installationId,
    RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),
    RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:signer.issuer,audience:origin,subject:signer.installationId,keys})};
  // Cloudflare D1 counts each binding batch once on Workers Free.
  worker=await runtime('dist',directory,{queryLimit:50,cronStart:first,cronLags:[7000,7000,7000,7000],bindings});
  const db=await worker.getD1Database('DB');
  const {initial,buckets,compact}=await migrationPlan();
  await migrate(db,[...initial,...buckets,...compact]);
  const request=(url,{method='GET',headers={},body}={})=>{
   const target=new URL(url,origin);
   return worker.dispatchFetch(target.href,{method,redirect:'manual',body,
    headers:{origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.10','x-d1-meter-time':String(now),...headers}});
  };
  const post=(url,body)=>request(url,{method:'POST',body:JSON.stringify(body)});
  const claimed=await post('/auth/owner-claim',{
   token:await signed('rer-owner-claim+jwt',{installationId:signer.installationId}),displayName:'Nora Vale',returnTo:'/app',
  });
  const cookie=sessionCookie(claimed);
  const setup=await db.prepare('SELECT id FROM monitors').first();
  assert.ok(setup,'normal provisioned setup creates its own website monitor');
  const settings=await signed('rer-business-settings+jwt',{
   sub:signer.installationId,business,owner_id:sub,rev:1,values:{display_name:'Alder Instruments'},logo:null,team:null,
  });
  assert.equal((await post('/api/rer/business-settings',{settings})).status,200);
  const manager={origin,signer,person:{email,sub},business,consent:randomUUID(),agentId:'company-manager',
   now:()=>now,seq:0,revision:0,surface:{specialist:'monitoring-operator',tools:[{scope:'uptime:operate'},{scope:'uptime:read'}]}};
  const {policy,payload:adopted}=await policyEnvelope(manager,autonomousPolicy());
  assert.equal((await post('/api/rer/agent-policy',{policy})).status,200);
  const access={resource:origin+'/mcp',access_token:await accessToken(manager)};
  const ids=[setup.id];
  for(const name of ['Storefront API','Customer portal','Public docs']){
   const {result}=await seedTool(request,access,'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{name,url:cadenceTarget}});
   assert.equal(result?.isError,false);
   ids.push(result.structuredContent.id);
  }
  const service=await worker.getWorker();
  const scheduled=[first,first+minute,first+2*minute,first+3*minute];
  for(const due of scheduled)await dispatchCron(service,due);
  for(const id of ids){
   const response=await request('/api/monitors/'+id+'/history',{headers:{cookie,'x-d1-meter-time':String(first+4*minute)}});
   assert.equal(response.status,200);
   const history=await response.json();
   assert.deepEqual(history.map(slot=>[slot.due_at,slot.status,slot.observations[0]?.outcome]),
    [first+3*minute,first+2*minute,first+minute,now].map(due=>[due,'complete','pass']),
    'setup and concurrently dispatched agent monitors persist each scheduled pass within the provider query budget');
  }
  // A delivered task is not kept a second time in the call that admitted it. What stops the call from running twice is.
  const admissions=(await db.prepare(`SELECT c.state,c.digest,c.expires_at-c.created_at AS kept,json_type(c.outcome,'$.result.task') AS task,
    json_extract(c.outcome,'$.outcome') AS outcome,json_type(c.outcome,'$.decision') AS decision,a.id IS NOT NULL AS audited
   FROM agent_door_calls c JOIN uptime_agent_handoffs h ON h.delivered_at IS NOT NULL JOIN agent_door_audit a ON a.id=c.decision_id
   WHERE json_type(c.outcome,'$.result.task') IS NOT NULL GROUP BY c.key`).all()).results;
  assert.equal(admissions.length,3*scheduled.length,'each scheduled agent check keeps its admission');
  for(const {digest,kept,...row} of admissions){
   assert.deepEqual(row,{state:'done',task:'null',outcome:'done',decision:'object',audited:1});
   assert.ok(digest&&kept>=30*24*60*minute,'its key answers for the whole replay window');
  }
  // How large the store is, without counting it: nothing has been deleted from these tables, so the figures are exact.
  const size=(await seedTool(request,access,'uptime.storage.read',{})).result.structuredContent;
  assert.ok(size.databaseBytes>1_000_000&&size.limitBytes===10_000_000_000);
  for(const table of ['slots','observations','uptime_agent_handoffs'])
   assert.equal(size.tables.find(row=>row.table===table)?.rowsAtMost,(await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()).n,table);
  // Upgrade this populated installation to the declared queue topology.
  // Deliver the minute twice and count real target requests and accepted slots.
  for(let index=ids.length;index<25;index++){
   const {result}=await seedTool(request,access,'uptime.monitors.create',{idempotency_key:randomUUID(),definition:{name:'Service '+index,url:cadenceTarget}});
   assert.equal(result?.isError,false);
   ids.push(result.structuredContent.id);
  }
  await worker.dispose();
  const boundary=first+4*minute;
  let probes=0;
  worker=await runtime('dist',directory,{bindings,queueTime:boundary+2000,onProbe:()=>{probes++;return new Response('Ready')}});
  const queued=await worker.getWorker(),database=await worker.getD1Database('DB');
  const dispatch=()=>queued.scheduled({scheduledTime:new Date(boundary),cron:'* * * * *'});
  const ticks=await Promise.all([dispatch(),dispatch()]);
  assert.ok(ticks.every(tick=>tick.outcome==='ok'));
  const deadline=Date.now()+30_000;
  let completed=[];
  while(Date.now()<deadline){
   completed=(await database.prepare("SELECT DISTINCT monitor_id FROM slots WHERE status='complete' AND manual=0 AND due_at=?").bind(boundary).all()).results;
   if(completed.length===ids.length-1)break;
   await new Promise(resolve=>setTimeout(resolve,50));
  }
  assert.deepEqual(completed.map(row=>row.monitor_id).sort(),ids.slice(1).sort(),'each manager monitor has an accepted slot at the boundary');
  assert.equal(probes,ids.length,'duplicate ticks send one real target probe per monitor including the setup monitor');
  await worker.dispose();
  worker=await runtime('dist',directory,{bindings});
  const receiving=join(directory,'receiving');await mkdir(receiving);
  empty=await runtime('dist',receiving);
  const emptyDB=await empty.getD1Database('DB');await migrate(emptyDB,[...initial,...buckets,...compact]);
  const restored={request:(url,{headers,...init}={})=>empty.dispatchFetch(new URL(url,origin).href,{redirect:'manual',...init,headers:{origin,'content-type':'application/json','cf-connecting-ip':'192.0.2.10','x-d1-meter-time':String(now),...headers}}),
   async signIn(verifiedAt){
    const cookie=await signInOwner(origin,{fetcher:(url,init)=>empty.dispatchFetch(url,init)});
    await emptyDB.batch([emptyDB.prepare('UPDATE uptime_mfa_proofs SET verified_at=?').bind(verifiedAt),emptyDB.prepare('UPDATE oa_sessions SET expires_at=?').bind(verifiedAt+60*minute)]);
    return cookie;
   }};
  await proveStoredHistory({worker,request,post,cookie,manager,adopted,id:ids[1],from:first-minute,through:boundary+minute,at:value=>{now=value},directory,restored});
  console.log('AGENT-CADENCE passed: setup and three manager-created monitors complete concurrent minute checks; days later their finished checks take less room and read the same.');
 }finally{await worker?.dispose();await empty?.dispose();await cleanupDirectory(directory)}
}
