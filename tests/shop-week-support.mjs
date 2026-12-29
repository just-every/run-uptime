// The invented shop “Larkspur & Finch” and a controlled clock around the emitted Worker.
// Only network edges are supplied here: DNS, the shop's own sites, its certificate and the alert receivers.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID,webcrypto,X509Certificate} from 'node:crypto';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {join,parse,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {autonomousPolicy,policyEnvelope,seconds,signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {createProtocol,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {definitionDoor,sessionCookie,testAuthBindings} from './auth-test-support.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';
import {cleanupDirectory,runtimeDirectory} from './notify-acceptance-runtime.mjs';

export const minute=60_000;
export const at=text=>Date.parse(`${text.replace(' ','T')}:00Z`);
export const stamp=ms=>ms===null||ms===undefined?null:new Date(ms).toISOString().slice(0,16).replace('T',' ');
// D1 reads its own clock in a few statements; give those the same instant.
const onClock=(sql,ms)=>{const instant="'"+new Date(ms).toISOString().slice(0,-1)+"'";return sql.replaceAll("'now'",instant).replaceAll('unixepoch()','unixepoch('+instant+')').replaceAll("unixepoch('subsec')",'unixepoch('+instant+",'subsec')")};
const root=fileURLToPath(new URL('../',import.meta.url)),origin='https://uptime.larkspur.example';

// The Worker reads a certificate's facts; the chain is verified by the platform's own TLS connection. Only the dates matter here.
async function certificate(directory,name,from,to){
 const key=join(directory,name+'.key'),file=join(directory,name+'.pem');
 await promisify(execFile)('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes','-keyout',key,'-out',file,'-days','90',
  '-subj','/CN=shop.larkspur.example','-addext','subjectAltName=DNS:shop.larkspur.example']);
 const der=Buffer.from(new X509Certificate(await readFile(file)).raw),utcTime=Buffer.from([0x17,13]);let position=0;
 for(const ms of [from,to]){position=der.indexOf(utcTime,position)+2;der.write(new Date(ms).toISOString().replace(/[-:T]/g,'').slice(2,14)+'Z',position,'latin1')}
 return der.toString('base64');
}

// Module edge: a clock, response times carried by a header, and the shop's TLS 1.2 certificate message.
const edge=(app,certificates)=>`import app,{ScheduledWork as Work} from ${JSON.stringify(app)};
import {AsyncLocalStorage} from 'node:async_hooks';
const check=new AsyncLocalStorage(),wallFetch=globalThis.fetch;let now=Date.now();
for(const level of ['log','info','warn'])console[level]=()=>{};
Date.now=()=>now+(check.getStore()?.elapsed??0);
globalThis.fetch=async(...args)=>{const response=await wallFetch(...args),took=Number(response.headers.get('x-shop-took'));if(took&&check.getStore())check.getStore().elapsed+=took;return response};
const onClock=${onClock};
const clocks=new WeakMap(),timed=db=>{if(!clocks.has(db))clocks.set(db,new Proxy(db,{get(target,key){
 if(key==='prepare')return sql=>target.prepare(onClock(sql,Date.now()));
 const value=target[key];return typeof value==='function'?value.bind(target):value}}));return clocks.get(db)};
const bound=new WeakMap(),clocked=env=>{if(!bound.has(env))bound.set(env,{...env,DB:timed(env.DB)});return bound.get(env)};
const certificates=${JSON.stringify(certificates)};
globalThis.shopSocket=()=>{
 const der=Uint8Array.from(atob(certificates.findLast(c=>c.servedFrom<=now).der),c=>c.charCodeAt(0)),u24=n=>[n>>16&255,n>>8&255,n&255];
 const hello=[3,3,...new Array(32).fill(7),0,0xc0,0x2b,0],list=[...u24(der.length),...der],chain=[...u24(list.length),...list];
 const messages=[2,...u24(hello.length),...hello,11,...u24(chain.length),...chain];
 return {opened:Promise.resolve({}),writable:new WritableStream(),close:async()=>{},
  readable:new ReadableStream({start(c){c.enqueue(new Uint8Array([22,3,3,messages.length>>8,messages.length&255,...messages]))}})};
};
export class ScheduledWork extends Work{constructor(ctx,env){super(ctx,clocked(env))}check(...args){return check.run({elapsed:0},()=>super.check(...args))}
 background(...args){return check.run({elapsed:0},()=>super.background(...args))}
 // The result is written after the answer arrived.
 complete(claim,slot,attempts){return check.run({elapsed:Math.max(0,...attempts.map(a=>a.completedAt-now))},()=>super.complete(claim,slot,attempts))}}
export default {
 fetch(request,env,ctx){const set=request.headers.get('x-shop-clock');if(set)now=Number(set);
  const url=new URL(request.url),target=new URL(url.pathname+url.search,env.UPTIME_ORIGIN),next=new Request(target,request);next.headers.set('host',target.host);return app.fetch(next,clocked(env),ctx)},
 scheduled(controller,env,ctx){now=controller.scheduledTime;return app.scheduled(controller,clocked(env),ctx)}};
`;

/** Starts the installation at `start`. `world(url,now)` answers for the shop; `certificates` names what its TLS port serves. */
export async function openShop({start,world,certificates,people,receiverDelay=()=>0}){
 const directory=await runtimeDirectory(),emitted=join(root,'dist/server'),config=JSON.parse(await readFile(join(emitted,'wrangler.json'),'utf8'));
 let clock=start,worker;const alerts=[],trace=[];
 const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']),publicKey=await webcrypto.subtle.exportKey('jwk',pair.publicKey);
 const signer={privateKey:pair.privateKey,kid:'shop-week',issuer:'https://business.example.test',installationId:randomUUID()},keys={[signer.kid]:publicKey};
 const served=await Promise.all(certificates.map(async(c,i)=>({servedFrom:c.servedFrom,der:await certificate(directory,'certificate-'+i,c.from,c.to)})));
 const wrapper=join(directory,'shop.mjs'),entry=join(emitted,config.main),assets=join(emitted,'assets');
 await writeFile(wrapper,edge(relative(directory,entry),served));
 const modules=[{type:'ESModule',path:wrapper},{type:'ESModule',path:entry},...await Promise.all((await readdir(assets)).filter(name=>name.endsWith('.js')).map(async name=>{
  const path=join(assets,name),source=await readFile(path,'utf8');
  return {type:'ESModule',path,...(source.includes('cloudflare:sockets')?{contents:source.replace(/import\s*\{\s*connect(?:\s+as\s+(\w+))?\s*\}\s*from\s*["']cloudflare:sockets["'];?/,(_,name)=>`const ${name??'connect'}=(...a)=>globalThis.shopSocket(...a);`)}:{})};
 }))];
 const {UPTIME_LOCAL_REVIEW:_,...auth}=testAuthBindings;
 const bindings={...config.vars,...auth,UPTIME_ORIGIN:origin,OWNER_EMAIL:people.owner.email,BUSINESS_NAME:'Larkspur & Finch',MAIL_PROVIDER:'none',
  RER_OWNER_CLAIM_ISSUER:signer.issuer,RER_OWNER_CLAIM_INSTALLATION_ID:signer.installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),
  RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer:signer.issuer,audience:origin,subject:signer.installationId,keys})};
 const startWorker=()=>new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,cf:false,scriptPath:wrapper,modulesRoot:parse(emitted).root,modules,bindings,
  compatibilityDate:config.compatibility_date,compatibilityFlags:config.compatibility_flags,assets:{directory:resolve(emitted,config.assets.directory),binding:'ASSETS',routerConfig:{has_user_worker:true},run_worker_first:true},
  d1Databases:{DB:'shop-week'},resourcePersistencePath:join(directory,'state'),unsafeLocalExplorer:false,unsafeObservability:false,
  async outboundService(request){
   const url=new URL(request.url);
   if(url.hostname==='cloudflare-dns.com')return Response.json({Status:0,Answer:url.searchParams.get('type')==='A'?[{type:1,data:'93.184.215.14'}]:[]});
   if(url.hostname==='hooks.larkspur.example'){
    const event=await request.json();
    alerts.push({at:clock,to:url.pathname.slice(1),event});
    return new Response('ok',{headers:{'x-shop-took':String(receiverDelay(event,clock))}});
   }
   if(['example.com','run-uptime.com'].includes(url.hostname))return new Response('Independent canary');
   assert.ok(url.hostname.endsWith('.larkspur.example'),'all traffic stays at the shop: '+url.hostname);
   const {status=200,body='ok',took=180}=world(url,clock);return new Response(body,{status,headers:{'x-shop-took':String(took)}});
  }}));
 try{
  worker=startWorker();
  let db=await worker.getD1Database('DB');
  for(const name of (await readdir(join(root,'migrations'))).filter(name=>name.endsWith('.sql')).sort())await db.batch(splitSql(await readFile(join(root,'migrations',name),'utf8')).map(sql=>db.prepare(onClock(sql,start))));
  const fetcher=(url,init={})=>worker.dispatchFetch(url,{redirect:'manual',...init,headers:{origin,'cf-connecting-ip':'192.0.2.10',...Object.fromEntries(new Headers(init.headers)),'x-shop-clock':String(clock)}});
  const post=(path,body,cookie)=>fetcher(origin+path,{method:'POST',headers:{'content-type':'application/json',...(cookie?{cookie}:{})},body:JSON.stringify(body)});
  const signed=(typ,claims)=>signJws(signer.privateKey,signer.kid,typ,{v:1,iss:signer.issuer,aud:origin,jti:randomUUID(),iat:seconds(clock),exp:seconds(clock)+300,...claims});
  const business=randomUUID(),sub=randomUUID();
  const claimed=await post('/auth/owner-claim',{token:await signed('rer-owner-claim+jwt',{installationId:signer.installationId,email:people.owner.email}),displayName:people.owner.name,returnTo:'/app'});
  const cookie=sessionCookie(claimed);
  assert.equal((await post('/api/rer/business-settings',{settings:await signed('rer-business-settings+jwt',{sub:signer.installationId,business,email:people.owner.email,owner_id:sub,rev:1,values:{},logo:null,team:null})})).status,200);
  const surface={seed:'uptime',specialist:'monitoring-operator',tools:['uptime:read','uptime:evidence','uptime:operate','definitions:preview','events:read'].map(scope=>({scope}))};
  const c=createProtocol({fetch:fetcher,origin,surface,signer,person:{email:people.owner.email,cookie,sub},business,consent:randomUUID(),points:[],agentId:'shop-watch',now:()=>clock,seq:0,revision:0,listed:new Map()});
  const {policy,payload}=await policyEnvelope(c,autonomousPolicy());assert.equal((await post('/api/rer/agent-policy',{policy})).status,200);c.seq=payload.seq;c.revision=payload.revision;c.adoptedPolicy=payload;
  const tools=(await c.mcp('tools/list')).result.tools;
  /** One agent call as the door answers it; refusals come back as values so that the agent has to deal with them. */
  const call=async(name,args={})=>{
   const tool=tools.find(t=>t.name==='uptime.'+name);assert.ok(tool,'no such tool: '+name);
   const sent={...args,...(tool.annotations.readOnlyHint?{}:{idempotency_key:randomUUID()})},answer=await c.tool(tool.name,sent),error=errorCode(answer);
   const result=error?{refused:error,text:answer.result?.content?.map(part=>part.text).join(' '),detail:answer.result?._meta?.['com.runeditrun/error']??answer.message?.error}:answer.result.structuredContent;
   trace.push({at:stamp(clock),who:'agent',tool:tool.name,args,result,bytes:JSON.stringify(answer.result??answer.message).length});return result;
  };
  /** Steps that are the owner's own, through the signed-in console API. */
  const owner=async(path,body,method=body===undefined?'GET':'POST')=>{
   const response=await fetcher(origin+path,{method,headers:{cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})}),text=await response.text();
   trace.push({at:stamp(clock),who:'owner',path,method,status:response.status});assert.ok(response.ok,`${path} ${response.status} ${text}`);return JSON.parse(text);
  };
  const page=async url=>{
   const response=await fetcher(url,{headers:{cookie}});
   assert.equal(response.status,200);
   return response.text();
  };
  let service=await worker.getWorker();
  const restart=async()=>{
   await worker.dispose();
   worker=startWorker();
   db=await worker.getD1Database('DB');
   service=await worker.getWorker();
  };
  // Business keeps the company's signed policy current; without it Uptime runs no check an agent prepared.
  const tick=async due=>{clock=due;await c.renewPolicy();const run=await service.scheduled({scheduledTime:new Date(due),cron:'* * * * *'});assert.equal(run.outcome,'ok',stamp(due))};
  // An alert is prepared in one cron run and handed over in the next.
  const waiting=()=>db.prepare(`SELECT 1 FROM outbox o WHERE json_extract(event,'$.observedAt')>?1 AND NOT EXISTS(SELECT 1 FROM notification_jobs j WHERE j.event_id=o.id)
   UNION ALL SELECT 1 FROM notification_jobs j WHERE created_at>?1 AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.id=j.id AND d.state<>'queued') LIMIT 1`).bind(clock-5*minute).first();
  /** Every check here is due each five minutes, so cron runs then, and at the next minute while an alert is waiting. People and the agent act half a minute after `to`. */
  const until=async to=>{
   for(let due=(Math.floor(clock/(5*minute))+1)*5*minute;due<=to;due+=5*minute){await tick(due);for(let late=1;late<4&&due+late*minute<=to&&await waiting();late++)await tick(due+late*minute)}
   clock=Math.max(clock,to)+30_000;
  };
  return {call,owner,definitions:definitionDoor({origin,cookie,fetcher}),page,tick,until,alerts,trace,tools,stateDirectory:join(directory,'state'),get db(){return db},restart,now:()=>clock,secondFactor:()=>completeSecondFactor(origin,cookie,fetcher,clock),
   async close(){await worker.dispose();await cleanupDirectory(directory)}};
 }catch(error){await worker?.dispose();await cleanupDirectory(directory);throw error}
}
