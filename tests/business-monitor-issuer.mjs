// The integration pins the real Business implementation separately from Uptime's runtime.
// Only catalogue, registry, Cloudflare and the network hop to the local seed are fixtures.
import assert from 'node:assert/strict';
import {signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const checkout=process.env.RER_PLATFORM_CHECKOUT;
if(!checkout)throw Error('Set RER_PLATFORM_CHECKOUT to the platform checkout documented in docs/monitors.md.');
const source=path=>import(pathToFileURL(resolve(checkout,path)).href);
const json=async(response,status=200)=>{
 assert.equal(response.status,status,'public Business HTTP status');
 return response.json();
};
const bearer=token=>({Cookie:'',Authorization:'Bearer '+token});

export async function managerFixture(t,origin,seedFetch){
 const {signedInBusinessFixture,catalogueEdge,listing}=await source('tests/helpers/business.ts');
 const {pairComputer}=await source('tests/helpers/business-device-pairing.ts');
 const {readHandover}=await source('tests/helpers/business-standing.ts');
 const {bindAgentDoor}=await source('src/business/agent-door/dispatch.ts');
 const {rerRegistry}=await source('tests/helpers/rer-registry.mjs');
 const f=await signedInBusinessFixture();t.after(()=>f.sqlite.close());
 f.app.route('/',(await source('src/accounts/oauth.ts')).oauthRoutes);
 f.app.route('/',(await source('src/accounts/routes.ts')).accountRoutes);
 bindAgentDoor((request,env,ctx)=>f.app.fetch(request,env,ctx));
 const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 Object.assign(f.env,{CLOUDFLARE_CLIENT_ID:'synthetic-client',CLOUDFLARE_CLIENT_SECRET:crypto.randomUUID(),
  CLOUDFLARE_OAUTH_SCOPES:'account-api-tokens.write workers-scripts.write zone.read',INSTALLATION_LIMIT_PER_USER:'10',
  OWNER_CLAIM_SIGNING_KEY_ID:'ring',OWNER_CLAIM_SIGNING_KEYS:JSON.stringify({ring:await crypto.subtle.exportKey('jwk',pair.privateKey)})});
 const feed=catalogueEdge(t,f.env,[listing('uptime','Uptime','https://github.com/just-every/run-uptime',[])]);
 const localFetch=globalThis.fetch,account='a'.repeat(32),delivered=[];
 const ok=result=>Response.json({success:true,errors:[],result,result_info:{page:1,total_pages:1}});
 t.mock.method(globalThis,'fetch',async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:input);
  if(['127.0.0.1','localhost'].includes(url.hostname))return localFetch(input,init);
  if(url.origin===origin){const res=await seedFetch(url.href,init);delivered.push([url.pathname,res.status]);return res}
  const registry=rerRegistry(input);if(registry)return registry;
  const catalogue=feed(url);if(catalogue)return catalogue;
  if(url.href==='https://dash.cloudflare.com/oauth2/token')return Response.json({access_token:crypto.randomUUID(),refresh_token:crypto.randomUUID(),expires_in:3600,scope:f.env.CLOUDFLARE_OAUTH_SCOPES});
  assert.equal(url.hostname,'api.cloudflare.com','unexpected external endpoint');
  assert.equal(init?.method??'GET','GET','provider mutations are forbidden');
  const path=url.pathname.replace('/client/v4','');
  if(path==='/accounts')return ok([{id:account,name:'Fixture account'}]);
  if(path==='/accounts/'+account+'/workers/subdomain')return ok({subdomain:'fernhill'});
  if(path==='/accounts/'+account+'/workers/scripts/uptime-production/settings')return ok({bindings:[]});
  return ok([]);
 });
 const business=await f.create('fernhill.com'),root='/api/business/'+business.id;
 const started=await f.request('/api/auth/cloudflare/start?returnTo='+encodeURIComponent('/business/'+business.id+'/connect'));
 const state=new URL(started.headers.get('location')).searchParams.get('state');
 const callback=await f.request('/api/auth/cloudflare/callback?code=fixture&state='+state,'GET',undefined,{Cookie:'__Host-rer_session=session-owner; __Host-rer_oauth_cloudflare='+state});
 assert.equal(callback.status,302);
 await json(await f.request(root+'/setup','PUT',{wanted:[{listing:'uptime'}],manager:'own'}));
 const device=await pairComputer(f,business.id,{device_name:'Synthetic manager'});
 await readHandover(f.request,device.device_credential);
 const lease=await json(await f.request('/api/business/executors/token','POST',{audience:'mcp'},bearer(device.device_credential)));
 const pending=[];
 const ctx={waitUntil(p){pending.push(p)},passThroughOnException(){}};
 const call=async(name,args)=>{
  const res=await f.app.request('/api/business/mcp',{method:'POST',headers:{...bearer(lease.access_token),'content-type':'application/json',
   accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})},f.env,ctx);
  if(res.status!==200)return {status:res.status};
  const rpc=await res.json();await Promise.all(pending.splice(0));
  return rpc.result?.structuredContent??{error:rpc.error?.code};
 };
 await call('session.report',{session:'drill',state:'finished',words:'Fixture Uptime is available.',tools:[
  {name:'Uptime',product:'Uptime',address:origin+'/',checked_at:new Date().toISOString(),answered:true}]});
 const paired=await call('app.pair',{app:'uptime'});assert.ok(paired.trust,'public pairing returned installation trust');
 const policy=async(document)=>{
  const revisions=root+'/agents/policy/revisions';
  const {revision}=await json(await f.request(revisions,'POST',{document}),201);
  await json(await f.request(revisions+'/'+revision.revision+'/confirm','POST',{digest:revision.document_sha256}));
 };
 const now=Math.floor(Date.now()/1000);
 const ownerClaim=await signJws(pair.privateKey,'ring','rer-owner-claim+jwt',{v:1,iss:f.env.APP_URL,aud:origin,installationId:paired.app.installation_id,
  email:'owner@example.com',iat:now,exp:now+300,jti:crypto.randomUUID()});
 return {call,ownerClaim,agentId:device.executor_id,trust:paired.trust,policy,delivered,
  access:(scopes=['uptime:read','uptime:operate'])=>call('app.access',{seed:'uptime',installation_id:paired.app.installation_id,scopes}),
  revoke:async()=>assert.equal((await json(await f.request(root+'/executors/'+device.executor_id,'DELETE',{}))).revoked,true)};
}
