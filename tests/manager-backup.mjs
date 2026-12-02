import assert from 'node:assert/strict';
import {webcrypto,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile,stat,writeFile} from 'node:fs/promises';
import {main as keyCommand} from '../scripts/api-keys.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {managerClient,exportBackup} from '../scripts/manager.mjs';
import {readArchive} from '@runeditrun/rer/modules/portability';
import {accessToken,autonomousPolicy,signJws,seconds} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {auditRows} from '../src/base/modules/agent-door/conformance/audit-rows.mjs';
import {migratedWorker,ownerAPI,runtimeDirectory,cleanupDirectory,availablePorts} from './notify-acceptance-runtime.mjs';
import {testAuthBindings,authRequest,sessionCookie} from './auth-test-support.mjs';

// Refused loopback calls can close before consuming the request body.
const fetch=(url,options={})=>{
 const headers=new Headers(options.headers);headers.set('connection','close');
 return globalThis.fetch(url,{...options,headers});
};

async function proveManagerBackup({c, origin, cookie, directory, native, sponsor, db, outboundService}) {
 const manager = 'manager-' + randomUUID(), consent = randomUUID();
 const claims = {act:{sub:manager,name:'Company manager'},client_id:'company-manager',consent,scope:'uptime:manage uptime:backup'};
 const token = await accessToken(c,claims);
 const call = (name,args,options={token}) => c.mcp('tools/call',{name,arguments:args},options);
 const ok = async (name,args) => {
  const answer = await call(name,args);
  assert.equal(answer.result?.isError,false,name+' '+(errorCode(answer)??answer.status));
  return answer.result.structuredContent;
 };
 const write = (args) => ({...args,idempotency_key:randomUUID()});
 const monitorTool = 'uptime.manager.save', stage = 'uptime.backups.prepare', read = 'uptime.backups.read';
 const create = write({changes:{name:'Managed site',url:'https://company.example.test/health'}});
 const start = write({action:'start'});
 const created = await ok(monitorTool,create);
 assert.deepEqual(await ok(monitorTool,create),created);
 assert.equal(created.enabled,true);
 const edit = write({id:created.id,version:created.revision,changes:{intervalMs:180000}});
 const changed = await ok(monitorTool,edit);
 const pause = write({id:created.id,version:changed.revision,changes:{enabled:false}});
 const paused = await ok(monitorTool,pause);
 assert.equal(paused.enabled,false);
 const externalBlocked=autonomousPolicy();externalBlocked.rules.push({id:'no-external',class:'external',do:'blocked'});
 await c.adopt(externalBlocked);
 const resume=await call(monitorTool,write({id:created.id,version:paused.revision,changes:{enabled:true}}));
 assert.equal(errorCode(resume),'policy_blocked');
 await c.adopt(autonomousPolicy());
 assert.equal(errorCode(await call(monitorTool,write(edit))),'revision_conflict');
 const heldMonitor=autonomousPolicy();
 heldMonitor.rules.push({id:'standard',class:'standard',do:'approval',approver:['sponsor'],wait:'PT1H'});
 await c.adopt(heldMonitor);
 const futureEdit=await call(monitorTool,write({id:created.id,version:paused.revision+1,changes:{name:'Future revision'}}));
 assert.equal(errorCode(futureEdit),'revision_conflict','a different revision cannot be classified or held for approval');
 assert.equal(futureEdit.result?.requestState,undefined);
 await c.adopt(autonomousPolicy());
 const revisions = await native('/api/monitors/'+created.id+'/revisions');
 assert.deepEqual(revisions.map(r=>[r.revision,r.definition.intervalMs,r.definition.enabled]),[[3,180000,false],[2,180000,true],[1,60000,true]]);
 const {id:handle} = await ok(stage,start);
 const build = write({action:'advance',job:handle,expectedPart:0});
 let status = await ok(stage,build);
 while(status.phase==='building') status=await ok(stage,write({action:'advance',job:handle,expectedPart:status.completed}));
 assert.equal(status.phase,'complete');
 const first = {job:handle,line:0};
 const peer = await accessToken(c,{...claims,act:{sub:'peer-'+randomUUID(),name:'Other manager'}});
 assert.equal(errorCode(await call(read,first,{token:peer})),'not_found');
 assert.equal(errorCode(await call(read,first,{token:await accessToken(c,{...claims,consent:randomUUID()})})),'not_found');
 const lines=[];
 for(let line=0;line<=status.total+1;line++) lines.push((await ok(read,{job:handle,line})).line);
 const records=[];
 for await(const r of readArchive(new Response(lines.join('')).body)) records.push(r);
 assert.equal(records[0].product,'just-every/uptime-monitor');
 assert.equal(records.at(-1).contentHash,status.contentHash);
 const payload = Buffer.concat(records.filter(r=>r.kind==='part').flatMap(r=>r.items)
  .filter(item=>item.kind==='payload').map(item=>Buffer.from(item.data,'base64'))).toString('utf8');
 const envelope = lines.join('');
 for(const secret of [token,cookie.split('=')[1],testAuthBindings.SESSION_SECRET,testAuthBindings.SETUP_TOKEN,testAuthBindings.UPTIME_RUNNER_KEY]){
  assert.ok(!envelope.includes(secret)&&!payload.includes(secret),'the portable archive excludes source credentials');
 }
 const restoreAttempt=await fetch(origin+'/api/archive-transfer/imports',{method:'POST',
  headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},
  body:JSON.stringify({confirmed:true,manifest:records[0]})});
 assert.ok([401,403].includes(restoreAttempt.status),'the manager credential cannot import');
 const calls=[[monitorTool,create],[monitorTool,edit],[monitorTool,pause],[stage,start],[stage,build],[read,first]];
 for(const [name,args] of calls){
  for(const headers of [{},{cookie}]){
   const answer=await call(name,args,{token:null,headers});
   assert.equal(answer.status,401,name+' requires the agent credential');
   assert.equal(answer.result,undefined);
  }
 }
 const wrongInstance = await accessToken(c,{...claims,aud:'https://other.example.test/mcp'});
 assert.equal((await call(stage,start,{token:wrongInstance})).status,401);
 const unmapped = await accessToken(c,{...claims,sub:randomUUID()});
 assert.equal((await call(stage,start,{token:unmapped})).status,401);
 for(const scope of ['uptime:read','uptime:operate','uptime:manage']){
  const other=await accessToken(c,{...claims,scope});
  assert.equal((await call(stage,start,{token:other})).status,403);
 }
 assert.equal((await call(monitorTool,create,{token:await accessToken(c,{...claims,scope:'uptime:backup'})})).status,403);
 for(const [name,args] of [['uptime.routes.update',{}],['uptime.destinations.update',{}],['uptime.access.update',{}]]){
  assert.equal((await call(name,write(args))).status,403);
 }
 assert.equal(errorCode(await call(monitorTool,write({id:created.id,version:3,changes:{slow:{destinationIds:['another-address']}}}))),'invalid_arguments');
 for(const [path,body] of [['/api/archive'],['/api/archive-transfer/exports',{}],['/api/credentials',{name:'Unverified',scopes:['uptime:manage','uptime:backup'],expiresAt:Date.now()+3600000,resources:{mode:'workspace',monitorIds:[],tags:[]}}],['/api/notifications/destinations',{name:'Other',kind:'email',address:'outside@example.test'}]]){
  const response=await fetch(origin+path,{method:body?'POST':'GET',headers:{origin,cookie,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
  assert.equal(response.status,403,path);assert.equal((await response.json()).code,'fresh_second_factor_required');
 }
 const receipts=(await auditRows(c,{agents:[manager]})).rows.filter(row=>row.outcome==='done');
 for(const [name,args] of calls){
  assert.ok(receipts.some(row=>row.tool===name&&row.sponsor.id===sponsor.id&&row.consent===consent&&
   (!args.idempotency_key||row.idempotency_key===args.idempotency_key)),name+' recorded for this sponsor, agent and consent');
 }
 for(const row of receipts.filter(r=>r.tool===stage||r.tool===read)){
  assert.deepEqual(row.resource,{kind:'archive',id:'installation'});
 }
 // A manager with two grants must retain the manager action's owner ceiling at dispatch.
 const mixed=await accessToken(c,{...claims,scope:'uptime:manage uptime:operate'});
 const mixedCreate=await call(monitorTool,write({changes:{name:'Mixed-grant monitor',url:'https://mixed.example.test'}}),{token:mixed});
 assert.equal(mixedCreate.result?.isError,false);
 const [runner]=await native('/api/runners');
 const handoff=await fetch(origin+'/api/runner/claim',{method:'POST',headers:{origin,'content-type':'application/json',
  'x-runner-key':testAuthBindings.UPTIME_RUNNER_KEY,'x-runner-id':runner.runnerId},body:'{}'});
 assert.equal(handoff.status,200);
 assert.equal((await handoff.json()).task?.monitorId,mixedCreate.result.structuredContent.id);
 assert.ok((await auditRows(c,{agents:[manager]})).rows.some(row=>row.outcome==='done'&&row.tool==='uptime.manager.dispatch'));
 // A person can approve a private read. The data is delivered to the agent
 // on its authenticated retry, never persisted in the approval or sent here.
 const held=autonomousPolicy();
 held.rules=[{id:'sensitive',class:'sensitive',do:'approval',approver:['sponsor'],wait:'PT1H'}];
 await c.adopt(held);
 const heldRead=state=>c.mcp('tools/call',{name:read,arguments:{job:handle,line:1},...(state?{requestState:state}:{})},{token});
 const pending=await heldRead();assert.equal(pending.result?.resultType,'input_required');
 const approval=await c.decideApproval(pending);
 assert.equal(approval.ok,true);assert.equal(approval.body.approval.state,'executed');
 const stored=await db.prepare('SELECT saved,result FROM agent_door_approvals WHERE id=?').bind(approval.body.approval.id).first();
 assert.ok(stored);
 for(const receipt of [JSON.stringify(approval.body),stored.saved,stored.result]) {
  assert.ok(!receipt.includes(records[1].sha256),'approval retains no private archive part');
 }
 const allowed=await heldRead(pending.result.requestState);assert.equal(allowed.result?.isError,false);
 assert.equal(allowed.result.structuredContent.line,lines[1]);
 await c.adopt(autonomousPolicy());
 // Simulate the owner's revoke update committing immediately after Base admits a read.
 await db.prepare(`CREATE TRIGGER test_revoke_admitted_manager AFTER INSERT ON agent_door_usage
  WHEN NEW.agent='${manager}' BEGIN UPDATE agent_door_agents SET revoked=1 WHERE id=NEW.agent; END`).run();
 let revokedRead;
 try { revokedRead=await call(read,{job:handle,line:1}); }
 finally {
  await db.prepare('DROP TRIGGER test_revoke_admitted_manager').run();
  await db.prepare('UPDATE agent_door_agents SET revoked=0 WHERE id=?').bind(manager).run();
 }
 assert.equal(errorCode(revokedRead),'backup_unavailable','revocation after admission withholds the backup record');
 assert.equal(revokedRead.result?.structuredContent,undefined);
 // Leave this completed handle in place. Refusal must come from revocation.
 await native('/agents/api/agents/'+manager+'/revoke',{});
 for(const [name,args] of calls){
  const answer=await call(name,args);assert.equal(answer.status,401,name+' revoked');assert.equal(answer.result,undefined);
 }
 const bindings={...testAuthBindings,OWNER_EMAIL:'receiving-owner@example.test',SESSION_SECRET:randomUUID()+randomUUID(),SETUP_TOKEN:randomUUID()};
 const {worker}=await migratedWorker({persist:join(directory,'manager-receiver'),bindings,outboundService});
 try{
  const receiver=(await worker.ready).origin,owner=ownerAPI(receiver);
  await owner.signIn(bindings);
  const request=async(path,method,value)=>{
   const answer=await owner.api('/api/archive-transfer/imports'+path,method,value,{origin:receiver});
   assert.ok(answer.status===200||answer.status===201,'restore '+method+' '+answer.status);return answer.data;
  };
  const {id}=await request('','POST',{confirmed:true,manifest:records[0]});
  for(const part of records.slice(1,-1)) await request('/'+id+'/parts/'+part.index,'PUT',part);
  const {contentHash,archiveHash}=records.at(-1);
  assert.equal((await request('/'+id+'/finalize','POST',{contentHash,archiveHash})).phase,'complete');
  const restored=await owner.api('/api/monitors/'+created.id+'/revisions');
  assert.equal(restored.status,200);
  assert.deepEqual(restored.data.map(r=>r.revision),[4,3,2,1]);
  assert.deepEqual(restored.data[0].definition,revisions[0].definition,'restore adds an inactive current revision');
  assert.deepEqual(restored.data.slice(1).map(r=>[r.revision,r.definition,r.start]),revisions.map(r=>[r.revision,r.definition,r.start]));
  const monitor=await owner.api('/api/v1/monitors/'+created.id);
  assert.equal(monitor.data.enabled,false);assert.equal(monitor.data.name,'Managed site');
  const session=await owner.api('/auth/session');
  assert.equal(session.status,200);
  assert.equal(session.data.operator.email,bindings.OWNER_EMAIL,'restore preserves the receiving owner');
  const agents=await owner.api('/agents/api/agents');assert.deepEqual(agents.data.agents,[]);
  await proveNativeManager({owner,receiver,directory,origin});
 }finally{await worker.dispose()}
 console.log('PASS manager signed create, edit, pause, audited portable .rer restore, scoped and cookie refusals, immediate owner revocation');
}

async function proveNativeManager({owner,receiver,directory,origin}){
 const headers={origin:receiver};
 const spec={name:'Company manager',resources:{mode:'workspace',monitorIds:[],tags:[]},scopes:['uptime:manage','uptime:backup'],expiresAt:Date.now()+3600000};
 const issue=(overrides={})=>owner.api('/api/credentials','POST',{...spec,...overrides},headers);
 assert.equal((await issue({resources:{mode:'selection',monitorIds:[],tags:['production']}})).status,400);
 assert.equal((await issue({scopes:['monitoring:read','uptime:backup']})).status,400);
 const args=['--origin',receiver],keyEnv={UPTIME_ACCESS_COOKIE:owner.cookie};
 const issued=await keyCommand([...args,'create'],keyEnv,fetch,spec);
 const client=managerClient(receiver,()=>issued.token),save=args=>client('uptime.manager.save',{idempotency_key:randomUUID(),...args});
 const changes={name:'Native manager site',url:'https://managed.example.test/health'};
 await assert.rejects(save({changes}),/policy_unset/);
 assert.equal((await owner.api('/agents/api/policy','PUT',{document:autonomousPolicy()},headers)).status,200);
 const created=await save({changes});
 const runners=await owner.api('/api/runners');
 const claim=async()=>{
  const response=await fetch(receiver+'/api/runner/claim',{method:'POST',headers:{origin:receiver,'content-type':'application/json',
   'x-runner-key':testAuthBindings.UPTIME_RUNNER_KEY,'x-runner-id':runners.data[0].runnerId},body:'{}'});
  assert.equal(response.status,200);
  return (await response.json()).task;
 };
 const task=await claim();
 assert.equal(task?.monitorId,created.id,'authenticated runner receives the newly managed check');
 assert.equal((await claim()),null,'the same assignment is delivered once');
 const paused=await save({id:created.id,version:created.revision,changes:{enabled:false}});
 assert.equal(paused.enabled,false);
 await assert.rejects(managerClient(origin,()=>issued.token)('uptime.manager.save',{changes,idempotency_key:randomUUID()}),/HTTP 401/);
 const file=join(directory,'manager.rer');
 const credentialPath=join(directory,'credential.json');
 await writeFile(credentialPath,JSON.stringify(issued),{mode:0o600,flag:'wx'});
 const env={...process.env,UPTIME_AGENT_TOKEN_FILE:credentialPath};
 const cli=await promisify(execFile)(process.execPath,['scripts/manager.mjs',receiver,'export',file],{env});
 assert.equal(cli.stdout.trim(),'Verified Uptime archive saved');
 assert.equal((await stat(file)).mode&0o777,0o600);
 const records=[];for await(const record of readArchive(new Response(await readFile(file)).body))records.push(record);
 assert.equal(records.at(-1).kind,'closing');
 await assert.rejects(exportBackup(client,file),/already exists/);
 const readKey=await issue({scopes:['monitoring:read']});assert.equal(readKey.status,201);
 await assert.rejects(managerClient(receiver,()=>readKey.data.token)('uptime.backups.prepare',{action:'start',idempotency_key:randomUUID()}),/insufficient_scope/);
 await save({changes:{...changes,name:'Revocation stops queued checks'}});
 const held=autonomousPolicy();
 held.rules.push({id:'hold-dispatch',class:'external',do:'approval',approver:['sponsor'],wait:'PT1H'});
 assert.equal((await owner.api('/agents/api/policy','PUT',{document:held},headers)).status,200);
 assert.equal(await claim(),null,'held dispatch creates a pending handoff');
 const audits=await owner.api('/agents/api/audit');
 assert.ok(audits.data.rows.some(row=>row.tool==='uptime.manager.dispatch'&&row.outcome==='pending'));
 assert.equal((await owner.api('/agents/api/policy','PUT',{document:autonomousPolicy()},headers)).status,200);
 assert.equal((await keyCommand([...args,'revoke','--id',issued.credential.id],keyEnv)).revoked,true);
 assert.equal(await claim(),null,'revoking the manager stops a pending runner handoff');
 await assert.rejects(save({changes}),/HTTP 401/);
 await assert.rejects(client('uptime.backups.prepare',{action:'start',idempotency_key:randomUUID()}),/HTTP 401/);
 const successor=await issue({scopes:['uptime:manage']});
 assert.equal(successor.status,201);
 const replacement=managerClient(receiver,()=>successor.data.token);
 const next=await replacement('uptime.manager.save',{changes:{...changes,name:'Active manager check'},idempotency_key:randomUUID()});
 assert.equal((await claim())?.monitorId,next.id,'revoked work cannot block another manager on the same runner');
}

const directory=await runtimeDirectory(),[port]=await availablePorts(1),origin='http://127.0.0.1:'+port;
const keys=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const kid='manager-test',issuer='https://business.example.test',installationId=randomUUID(),business=randomUUID(),sub=randomUUID();
const publicKeys={[kid]:await webcrypto.subtle.exportKey('jwk',keys.publicKey)};
const bindings={...testAuthBindings,RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,
 RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(publicKeys),
 RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys:publicKeys})};
const providerRequests=[];
const outboundService=async request=>{providerRequests.push(new URL(request.url).origin);throw Error('Unexpected provider request')};
let worker;
try{
 ({worker}=await migratedWorker({port,persist:join(directory,'source'),bindings,outboundService}));
 const http=authRequest(origin),iat=seconds(),email=bindings.OWNER_EMAIL;
 const sign=(type,payload)=>signJws(keys.privateKey,kid,type,{v:1,iss:issuer,aud:origin,jti:randomUUID(),iat,exp:iat+300,...payload});
 const claim=await sign('rer-owner-claim+jwt',{installationId,email});
 const claimed=await http('/auth/owner-claim',{token:claim,displayName:'Company owner',returnTo:'/app'});
 const cookie=sessionCookie(claimed);
 const settings=await sign('rer-business-settings+jwt',{sub:installationId,business,email,owner_id:sub,rev:1,values:{},logo:null,team:null});
 assert.equal((await http('/api/rer/business-settings',{settings})).status,200);
 const native=async(path,body)=>{
  const response=await http(path,body,{cookie});assert.ok(response.ok,path+' HTTP '+response.status);return response.json();
 };
 const sponsor=(await native('/auth/session')).operator;
 const surface=JSON.parse(await readFile(new URL('../agent-surface.json',import.meta.url),'utf8'));
 const c=createProtocol({fetch,origin,surface,signer:{privateKey:keys.privateKey,kid,issuer,installationId},
  person:{email,cookie,sub},business,consent:randomUUID(),points:[],agentId:'manager-test',seq:0,revision:0,listed:new Map()});
 await c.adopt(autonomousPolicy());
 await proveManagerBackup({c,origin,cookie,directory,native,sponsor,db:await worker.getD1Database('DB'),outboundService});
 assert.deepEqual(providerRequests,[]);
}finally{await worker?.dispose();await cleanupDirectory(directory)}
