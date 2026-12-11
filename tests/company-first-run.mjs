import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import surface from '../agent-surface.json' with {type:'json'};
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {splitSql} from './migration-support.mjs';
import {availablePorts,runtimeDirectory,migratedWorker,cleanupDirectory} from './notify-acceptance-runtime.mjs';
import {testAuthBindings,authRequest,sessionCookie,emailSignIn,deliveredLink} from './auth-test-support.mjs';
import {seedTool} from './business-monitor-mcp.mjs';
import {proveAgentCadence} from './cron-agent-cadence.mjs';
import {accessToken,autonomousPolicy,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

const directory=await runtimeDirectory(),[port]=await availablePorts(1),origin='http://127.0.0.1:'+port;
const email='nora@alder.example.test',displayName='Nora Vale',company='Alder Instruments',url='https://alder.example.test/health';
const bindings={...testAuthBindings,OWNER_EMAIL:email,UPTIME_ORIGIN:origin};
const {privateKey,publicKey}=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const signer={privateKey,kid:'company-test',issuer:'https://business.example.test',installationId:randomUUID()};
const keys={[signer.kid]:await webcrypto.subtle.exportKey('jwk',publicKey)},sub=randomUUID(),business=randomUUID();
const trust={RER_OWNER_CLAIM_ISSUER:signer.issuer,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_INSTALLATION_ID:signer.installationId,
 RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:signer.issuer,audience:origin,subject:signer.installationId,keys})};
const sign=(type,fields)=>signJws(privateKey,signer.kid,type,{v:1,iss:signer.issuer,aud:origin,email,iat:seconds(),exp:seconds()+300,jti:randomUUID(),...fields});
const call=authRequest(origin);
let worker;
const start=async(name,extra={})=>{
 const runtime=await migratedWorker({port,persist:join(directory,name),bindings:{...bindings,...extra}});
 worker=runtime.worker;
 return runtime.DB;
};
const request=(path,cookie)=>call(path,undefined,{cookie});
const publicState=async()=>(await (await request('/setup/state')).json()).state;
async function overview(cookie){
 const response=await request('/api/overview',cookie);
 assert.equal(response.status,200);return response.json();
}
try{
 const db=await start('fresh',{...trust,BUSINESS_NAME:company,UPTIME_START_URL:url});
 const claim=async(fields={})=>call('/auth/owner-claim',{token:await sign('rer-owner-claim+jwt',{installationId:signer.installationId,...fields}),displayName,returnTo:'/app'});
 assert.equal((await claim({email:'another@example.test'})).status,403);
 assert.equal(await db.prepare('SELECT id FROM uptime_first_run').first(),null);
 // An interrupted native revision must leave setup visibly incomplete. The
 // next valid claim keeps the same owner and retries the whole product batch.
 await db.prepare("CREATE TRIGGER interrupt_first_revision BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT,'storage unavailable'); END").run();
 assert.equal((await claim()).status,503);
 assert.equal(await db.prepare('SELECT id FROM uptime_first_run').first(),null);
 assert.equal(await db.prepare('SELECT id FROM monitors').first(),null);
 await db.prepare('DROP TRIGGER interrupt_first_revision').run();
 const repeats=await Promise.all([claim(),claim()]);
 assert.deepEqual(repeats.map(r=>r.status),[409,409],'both verified retries keep the already admitted owner');
 const original=(await db.prepare('SELECT id FROM monitors').all()).results;
 assert.equal(original.length,1,'setup created the first monitor before any owner sign-in or console request');
 assert.equal((await claim()).status,409);
 assert.deepEqual((await db.prepare('SELECT id FROM monitors').all()).results,original);
 const owner=await emailSignIn(origin,{bindings,secondFactor:false});
 const session=(await (await request('/auth/session',owner)).json()).operator;
 assert.deepEqual([session.role,session.email,session.displayName],['owner',email,displayName]);
 assert.equal((await request('/setup',owner)).headers.get('location'),'/app/monitors');
 const fresh=await overview(owner);
 assert.equal(fresh.installationName,company);assert.equal(fresh.monitors[0].definition.url,url);
 assert.equal(fresh.monitors[0].definition.intervalMs,60000);
 assert.equal(fresh.monitors[0].definition.enabled,true);assert.equal(fresh.monitors[0].revision,1);
 assert.equal(fresh.monitors[0].state.state,'Unknown');
 const destinations=await request('/api/notifications/destinations',owner);
 assert.equal(destinations.status,200);
 assert.deepEqual((await destinations.json()).map(d=>[d.kind,d.address,d.enabled]),[['email',email,true]]);
 assert.equal((await request('/health')).status,200);
 assert.deepEqual((await db.prepare('SELECT id FROM monitors').all()).results,original);
 await worker.dispose();worker=null;

 // A site on the external check's domain is refused without blocking setup or health.
 const refusedDb=await start('refused',{...trust,UPTIME_START_URL:'https://example.org/health'});
 assert.equal((await request('/health')).status,200);
 assert.equal((await claim()).status,303);
 assert.equal(await publicState(),'claimed');
 assert.equal(await refusedDb.prepare('SELECT id FROM monitors').first(),null);
 assert.equal(await refusedDb.prepare('SELECT id FROM uptime_first_website').first(),null);
 await worker.dispose();worker=null;

 // A checkout claimed before adopting Business still has its native owner, but
 // has never finished /setup. Pair it without a bootstrap token or owner session.
 await start('existing');
 const legacy=sessionCookie(await call('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName}));
 assert.equal((await request('/setup',legacy)).status,200);
 await worker.dispose();worker=null;
 await start('existing',{...trust,UPTIME_FIRST_RUN:'review',RER_IMPORT_DOOR:'on'});
 const memberEmail='lin@alder.example.test',priorEmail='sam@alder.example.test';
 const team=[{email:memberEmail,name:'Lin Reed'},{email:priorEmail,name:'Sam Wells'}].map(person=>({...person,id:randomUUID(),role:'member',invite:1}));
 const settings=await sign('rer-business-settings+jwt',{sub:signer.installationId,business,owner_id:sub,rev:1,values:{display_name:company},team,logo:null});
 const importRequest=async(authorization)=>call('/api/rer/import/uploads',{},authorization?{authorization}:{});
 const importGrant='Bearer '+await sign('rer-import-grant+jwt',{
  installationId:signer.installationId,action:'uploads',namespace:'uptimerobot',maxBytes:1024,maxChunks:1,maxRecords:1,
 });
 assert.equal((await importRequest(importGrant)).status,404,'import approval has no effect before a verified profile or claim');
 assert.equal((await call('/api/rer/business-settings',{settings})).status,200);
 assert.equal((await importRequest()).status,401,'an accepted profile opens approved imports and still requires a grant');
 assert.equal((await importRequest(importGrant)).status,400,'a valid grant reaches the import request validation');
 assert.equal((await request('/setup',legacy)).status,200,'signed settings respect an explicit review choice');
 // The company switches an already paired installation to automatic setup.
 await worker.dispose();worker=null;
 const existingDb=await start('existing',{...trust,UPTIME_START_URL:url});
 const c=createProtocol({fetch,origin,signer,person:{email,sub},business,consent:randomUUID(),agentId:'company-manager',
  surface,points:[],seq:0,revision:0,listed:new Map()});
 // The manager has no native cookie. A raw MCP call must exercise first run even
 // when another mode of this tool can require destructive-class approval.
 const create=async args=>seedTool(fetch,{resource:origin+'/mcp',access_token:await accessToken(c)},'uptime.monitors.create',args,undefined,'2026-07-28');
 const args={definition:{name:'Alder website',type:'http',network:'public',url},idempotency_key:randomUUID()};
 const blocked=autonomousPolicy();blocked.rules[0].do='blocked';
 await c.adopt(blocked);
 assert.equal(errorCode(await create(args)),'policy_blocked');
 assert.equal(await publicState(),'unclaimed','a refused agent cannot complete setup');
 await c.adopt(autonomousPolicy());
 const other=await create({
  definition:{...args.definition,name:'Another site',url:'https://example.net/other'},
  idempotency_key:randomUUID(),
 });
 assert.equal(other.result?.isError,false,errorCode(other));
 assert.equal(await publicState(),'unclaimed','an unrelated monitor cannot complete setup before the supplied website is watched');
 args.idempotency_key=randomUUID();
 const created=await create(args);
 assert.equal(created.result?.isError,false,errorCode(created));
 const replay=await create(args);
 assert.equal(replay.result.structuredContent.id,created.result.structuredContent.id);
 assert.equal((await request('/setup',legacy)).headers.get('location'),'/app/monitors');
 const existing=await overview(legacy);
 assert.equal(existing.installationName,company);
 assert.deepEqual(existing.monitors.map(m=>[m.id,m.definition.enabled]).sort(),[
  [other.result.structuredContent.id,true],[created.result.structuredContent.id,true],
 ].sort());
 assert.equal((await (await request('/auth/session',legacy)).json()).operator.email,email);
 const joinTeam=async(email)=>{
  const invitation=await deliveredLink(call,{email,kind:'invite'});
  return sessionCookie(await call('/auth/confirm',{token:invitation.searchParams.get('token')}));
 };
 const member=await joinTeam(memberEmail);
 const memberOverview=await overview(member);
 assert.ok(memberOverview.monitors.some(m=>m.id===created.result.structuredContent.id));
 assert.equal((await request('/api/installation-name',member)).status,403);
 // Recreate a member who accepted before the upgrade. Repair only the
 // witnessed read-only assignment and leave an already current member alone.
 await existingDb.prepare('DROP TRIGGER uptime_accept_business_member').run();
 await existingDb.prepare('DROP VIEW uptime_accepted_business_members').run();
 const prior=await joinTeam(priorEmail);
 assert.equal((await request('/api/overview',prior)).status,401);
 const revision=async(email)=>(await existingDb.prepare('SELECT r.revision FROM uptime_member_roles r JOIN oa_operators o ON o.id=r.operator_id WHERE o.email=?').bind(email).first()).revision;
 const beforeRevision=await revision(memberEmail);
 const upgrade=await readFile(new URL('../migrations/0103_business_member_invitation.sql',import.meta.url),'utf8');
 for(const sql of splitSql(upgrade))await existingDb.prepare(sql).run();
 assert.equal(await revision(memberEmail),beforeRevision);
 assert.ok((await overview(prior)).monitors.some(m=>m.id===created.result.structuredContent.id));
 assert.equal((await request('/api/installation-name',prior)).status,403);
 console.log('COMPANY-FIRST-RUN passed: verified claim, active first monitor, fresh owner sign-in, signed profile, policy refusal and exact MCP replay on a previously claimed installation.');
}finally{await worker?.dispose();await cleanupDirectory(directory)}

await proveAgentCadence();
