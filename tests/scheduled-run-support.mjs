import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,parse,relative,resolve} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {autonomousPolicy,policyEnvelope,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {authRequest,sessionCookie,testAuthBindings} from './auth-test-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';

export const minute=60000,origin='https://uptime.example.test';
const doh={A:[{type:1,data:'93.184.215.14'}],AAAA:[]};

// The emitted Worker as it is deployed: its own schedule handler, its check queues, D1, the owner's session and the signed agent
// door. Only the clock can be moved forward, and only DNS, the watched sites and the mail provider are played.
export async function withScheduledInstallation(prove,{bindings:extra={}}={}){
 const directory=await mkdtemp(join(tmpdir(),'uptime-scheduled-run-')),mail=[],visits=[],logs=[],down=new Set();
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),publicKey=await webcrypto.subtle.exportKey('jwk',pair.publicKey);
 const kid='synthetic-uptime-schedule',issuer='https://business.example.test',installationId=randomUUID(),sub=randomUUID(),business=randomUUID();
 const bindings={...testAuthBindings,UPTIME_LOCAL_REVIEW:'false',UPTIME_ORIGIN:origin,MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:'synthetic-uptime-schedule',
  RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify({[kid]:publicKey}),
  RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys:{[kid]:publicKey}}),...extra};
 const emitted=resolve('dist/server'),config=JSON.parse(await readFile(join(emitted,'wrangler.json'),'utf8')),wrapper=join(directory,'envelope.mjs');
 const entry=JSON.stringify(relative(dirname(wrapper),join(emitted,config.main)));
 await writeFile(wrapper,`import app,{ScheduledWork as Work} from ${entry};
  const wall=Date.now;let ahead=0,version;Date.now=()=>wall()+ahead;
  // The database's own clock moves along: an alert leaves only when both agree.
  const moved=sql=>sql.replaceAll("'now'",()=>"'now','+"+ahead/1000+" seconds'");
  // Every request to D1 is counted as Cloudflare counts it: a batch is one query.
  const inner=new WeakMap(),counted=(statement,count)=>{const outer={bind:(...values)=>counted(statement.bind(...values),count)};
   for(const run of ['all','first','run','raw'])outer[run]=(...args)=>{count.queries++;return statement[run](...args)};
   inner.set(outer,statement);return outer};
  const clocked=(env,count={queries:0})=>({...env,RER_VERSION:version,DB:new Proxy(env.DB,{get(db,key){if(key==='prepare')return sql=>counted(db.prepare(moved(sql)),count);
   if(key==='batch')return statements=>{count.queries++;return db.batch(statements.map(statement=>inner.get(statement)??statement))};
   const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})});
  export class ScheduledWork extends Work{constructor(ctx,env){super(ctx,clocked(env))}}
  export default {queue:(batch,env,ctx)=>app.queue(batch,clocked(env),ctx),async fetch(request,env,ctx){
   const input=await request.json(),count={queries:0};ahead=input.ahead;version=input.version;env=clocked(env,count);
   if(input.scheduled)try{await app.scheduled({scheduledTime:Math.floor(Date.now()/60000)*60000,cron:'* * * * *'},env,ctx);return new Response('ok')}catch(error){return new Response(String(error?.message),{status:500})}
   const answer=await app.fetch(new Request(input.url,{method:input.method,headers:input.headers,...(input.body===undefined?{}:{body:input.body})}),env,ctx),response=new Response(answer.body,answer);
   response.headers.set('x-d1-queries',String(count.queries));return response
  }};`);
 const worker=new Miniflare(convertV4MiniflareOptions({
  host:'127.0.0.1',port:0,cf:false,scriptPath:wrapper,modulesRoot:parse(emitted).root,bindings,
  modules:[wrapper,join(emitted,config.main),...(await readdir(join(emitted,'assets'))).filter(name=>name.endsWith('.js')).map(name=>join(emitted,'assets',name))].map(path=>({type:'ESModule',path})),
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,
  assets:{directory:resolve(emitted,config.assets.directory),binding:'ASSETS',routerConfig:{has_user_worker:true},run_worker_first:true},
  queueProducers:Object.fromEntries(config.queues.producers.map(({binding,queue})=>[binding,queue])),
  queueConsumers:Object.fromEntries(config.queues.consumers.map(c=>[c.queue,{maxBatchSize:c.max_batch_size,maxBatchTimeout:c.max_batch_timeout,maxRetries:c.max_retries}])),
  d1Databases:{DB:'scheduled-run'},resourcePersistencePath:join(directory,'state'),unsafeLocalExplorer:false,unsafeObservability:false,handleStructuredLogs:entry=>logs.push(entry),
  async outboundService(request){
   const url=new URL(request.url);
   if(url.hostname==='api.sendgrid.com'){const message=await request.json();mail.push({to:message.personalizations[0].to.map(to=>to.email),subject:message.subject,text:message.content.find(part=>part.type==='text/plain').value});return new Response(null,{status:202})}
   if(url.origin==='https://cloudflare-dns.com')return Response.json({Status:0,Answer:doh[url.searchParams.get('type')]});
   if(url.hostname==='example.com')return new Response('an independent site answers');
   assert.ok(url.hostname.endsWith('.example.test'),'only the watched sites are visited: '+url.hostname);
   visits.push(url.hostname);
   return new Response('ready',{status:down.has(url.hostname)?503:200});
  },
 }));
 let ahead=0;
 // What Cloudflare tells a Worker about its own version. `update` is a deployment: the same store, a new version, uploaded `before` it.
 const update=(before=0)=>{version={id:randomUUID(),tag:'',timestamp:new Date(Date.now()+ahead-before).toISOString()}};
 let version;update();
 const post=input=>worker.dispatchFetch('http://127.0.0.1/',{method:'POST',redirect:'manual',headers:{'content-type':'application/json'},body:JSON.stringify({ahead,version,...input})});
 /** The D1 queries the newest request made before it answered. */
 let queries=0;
 const counting=async answer=>{queries=Number((await answer).headers.get('x-d1-queries'));return answer};
 const fetcher=(url,{method='GET',headers={},body}={})=>counting(post({url,method,headers:{host:new URL(origin).host,'cf-connecting-ip':'192.0.2.10',...Object.fromEntries(new Headers(headers))},...(body===undefined?{}:{body:String(body)})}));
 try{
  await worker.ready;
  const db=await worker.getD1Database('DB');
  for(const file of (await readdir('migrations')).filter(name=>name.endsWith('.sql')).sort())await db.batch(splitSql(await readFile(join('migrations',file),'utf8')).map(sql=>db.prepare(sql)));
  const call=authRequest(origin,fetcher),iat=seconds(),sign=(typ,payload)=>signJws(pair.privateKey,kid,typ,{v:1,iss:issuer,aud:origin,jti:randomUUID(),iat,exp:iat+300,...payload});
  const cookie=sessionCookie(await call('/auth/owner-claim',{token:await sign('rer-owner-claim+jwt',{installationId,email:bindings.OWNER_EMAIL}),displayName:'Schedule owner',returnTo:'/app'}));
  await completeSecondFactor(origin,cookie,fetcher);
  assert.equal((await call('/api/rer/business-settings',{settings:await sign('rer-business-settings+jwt',{sub:installationId,business,email:bindings.OWNER_EMAIL,owner_id:sub,rev:1,values:{},logo:null,team:null})})).status,200);
  const surface={seed:'uptime',specialist:'monitoring-operator',tools:['uptime:read','uptime:evidence','uptime:operate','definitions:preview','events:read'].map(scope=>({scope}))};
  const c=createProtocol({fetch:fetcher,origin,surface,now:()=>Date.now()+ahead,signer:{privateKey:pair.privateKey,kid,issuer,installationId},person:{email:bindings.OWNER_EMAIL,cookie,sub},business,consent:randomUUID(),points:[],agentId:'synthetic-uptime-schedule-'+randomUUID(),seq:0,revision:0,listed:new Map()});
  const policy=await policyEnvelope(c,autonomousPolicy());
  assert.equal((await c.request('/api/rer/agent-policy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policy:policy.policy})})).status,200);
  c.adoptedPolicy=policy.payload;c.seq=policy.payload.seq;c.revision=policy.payload.revision;
  const tools=new Map((await c.mcp('tools/list')).result.tools.map(tool=>[tool.name,tool]));
  /** One call of the installation's own agent. */
  const agent=async(name,args={})=>{
   const answer=await c.tool(name,{...args,...(tools.get(name)?.annotations.readOnlyHint?{}:{idempotency_key:randomUUID()})});
   return {refused:answer.result?.isError!==false,data:answer.result?.structuredContent,answer};
  };
  /** One request of the signed-in owner. */
  const owner=async(path,body,method=body===undefined?'GET':'POST')=>{
   const response=await fetcher(origin+path,{method,headers:{origin,cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,data:await response.json().catch(()=>null)};
  };
  const visitor=async path=>(await fetcher(origin+path)).json();
  /** One scheduled run, and the checks it queued. True when the run did not report a failure. */
  const run=async()=>{
   const started=visits.length,answer=await post({scheduled:true});await answer.text();
   // The queue hands a check over a moment later, on a busy computer much later: nothing at all is believed only after two seconds.
   for(let quiet=0,seen=started,i=0;quiet<(seen===started?40:8)&&i<100;i++){await new Promise(done=>setTimeout(done,50));if(visits.length===seen)quiet++;else{quiet=0;seen=visits.length}}
   return answer.status===200;
  };
  // Start early in a real minute, so one run and what it queued stay inside it.
  const settle=async()=>{const second=Date.now()%minute;if(second>40000)await new Promise(done=>setTimeout(done,minute-second+200))};
  await prove({db,agent,tools,owner,visitor,run,settle,mail,visits,logs,down,cookie,ownerEmail:bindings.OWNER_EMAIL,advance:ms=>{ahead+=ms},queries:()=>queries,update,now:()=>Date.now()+ahead,fetcher,c});
 }finally{await worker.dispose();await rm(directory,{recursive:true,force:true})}
}

/** A clean-up statement the database refuses, every minute, for good: something the clean-up does not know still points at an
 * expired session. Returns its repair. */
export async function refusedCleanup(db,now){
 const session=await db.prepare('SELECT * FROM oa_sessions ORDER BY expires_at LIMIT 1').first(),id='synthetic-expired-session';
 const row={...session,id,...('token_hash' in session?{token_hash:id}:{}),expires_at:now-1000};
 await db.batch([
  db.prepare(`INSERT INTO oa_sessions(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(()=>'?').join(',')})`).bind(...Object.values(row)),
  db.prepare('CREATE TABLE synthetic_session_reference(session_id TEXT REFERENCES oa_sessions(id))'),
  db.prepare('INSERT INTO synthetic_session_reference VALUES(?)').bind(id),
 ]);
 return ()=>db.prepare('DROP TABLE synthetic_session_reference').run();
}
