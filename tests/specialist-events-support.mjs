import assert from 'node:assert/strict'
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {hostedRuntime} from './hosted-auth-runtime.mjs'
import {testAuthBindings} from './auth-test-support.mjs'
import {completeSecondFactor} from './mfa-auth-support.mjs'
import {createHash} from 'node:crypto'
import {validateDefinition} from '../src/domain/policy.mjs'
import {splitSql} from './migration-support.mjs'

export async function proveSpecialistEvents() {
 const directory=await mkdtemp(join(tmpdir(),'uptime-specialist-'))
 const origin='https://uptime.example.test',issuer='https://business.example.test',target='https://checkout.example.test'
 const installation='uptime-1',business='chargedesk',kid='issuer-1',path='/api/rer/specialist-event-key'
 const ring=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
 const keys={[kid]:await crypto.subtle.exportKey('jwk',ring.publicKey)}
 const bindings={...testAuthBindings, UPTIME_LOCAL_REVIEW:'false', UPTIME_ORIGIN:origin, MAIL_PROVIDER:'none',
  RER_OWNER_CLAIM_APP_ORIGIN:origin, RER_OWNER_CLAIM_ISSUER:issuer, RER_OWNER_CLAIM_INSTALLATION_ID:installation,
  RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installation,keys})}
 delete bindings.MAIL_FROM
 let worker,cookie,clock=Date.now(),healthy=false
 const attempts=[],unexpected=[]
 const sign=async(typ,claims)=>{
  const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url')
  const input=encode({alg:'ES256',typ,kid})+'.'+encode(claims)
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},ring.privateKey,Buffer.from(input))
  return input+'.'+Buffer.from(sig).toString('base64url')
 }
 const call=(path,body,headers={},method=body===undefined?'GET':'POST')=>worker.dispatchFetch('http://127.0.0.1:15504/',{
  method:'POST',redirect:'manual',body:JSON.stringify({url:origin+path,method,headers:{host:'uptime.example.test',
   'content-type':'application/json','cf-connecting-ip':'192.0.2.71',...headers},...(body===undefined?{}:{body:JSON.stringify(body)})})})
 const claims=()=>({iss:issuer,sub:installation,business,jti:crypto.randomUUID(),iat:Math.floor(clock/1000),exp:Math.floor(clock/1000)+120})
 const proof=async()=>{
  const grant={...claims(),aud:origin+path}
  return {challenge:grant.jti,response:await call(path,{}, {authorization:'Bearer '+await sign('rer-specialist-event-key+jwt',grant)})}
 }
 const edge=async request=>{
  const url=new URL(request.url)
  if(url.origin==='https://cloudflare-dns.com'){
   const v4=url.searchParams.get('type')==='A'
   return Response.json({Status:0,Answer:[{type:v4?1:28,data:v4?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]})
  }
  if(url.origin==='https://example.com')return new Response('canary ready')
  if(url.origin===target)return new Response('private response text',{status:healthy && url.pathname!=='/restored'?200:503})
  if(url.href!==issuer+'/api/business/'+business+'/specialist-events'){unexpected.push(url.origin);return new Response(null,{status:403})}
  const {response,challenge}=await proof()
  assert.equal(response.status,200)
  const answer=await response.json()
  assert.equal(answer.challenge,challenge)
  const key=await crypto.subtle.importKey('jwk',answer.key,{name:'ECDSA',namedCurve:'P-256'},false,['verify'])
  const body=await request.text(),sig=Buffer.from(request.headers.get('RER-Event-Signature'),'base64url')
  const verified=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,sig,Buffer.from(request.method+'\n'+url.href+'\n'+body))
  attempts.push({body,verified})
  if(!verified)return new Response(null,{status:401})
  return attempts.filter(a=>a.body===body).length===1?new Response(null,{status:503}):Response.json({status:'accepted',eventId:JSON.parse(body).eventId,duplicate:false},{status:202})
 }
 const start=async()=>{worker=await hostedRuntime(directory,bindings,edge,{now:clock})}
 const tick=async()=>{
  const response=await worker.dispatchFetch('http://127.0.0.1:15504/',{method:'POST',body:JSON.stringify({scheduled:true})})
  assert.equal(response.status,204,await response.text())
 }
 const nextTick=async()=>{
  const db=await worker.getD1Database('DB')
  const nextDue=await db.prepare('SELECT MAX(next_due) AS due FROM monitors').first('due')
  await worker.dispose()
  clock=Math.max(clock+61000,nextDue+1)
  await start()
  await tick()
 }
 const owner=(path,body,method)=>call(path,body,{origin,cookie},method)
 const monitor=async name=>{
  const res=await owner('/api/monitors',{name,url:target+'/private/path?credential=sentinel',confirmSlots:1,recoverSlots:1,retries:1,intervalMs:60000})
  assert.equal(res.status,201)
  return res.json()
 }
 try {
  await start()
  const db=await worker.getD1Database('DB')
  for(const file of(await readdir('migrations')).filter(f=>f.endsWith('.sql')).sort())
   for(const sql of splitSql(await readFile(join('migrations',file),'utf8')))await db.prepare(sql).run()
  const bootstrap=await call('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName:'Owner'},{origin})
  assert.equal(bootstrap.status,303)
  cookie=bootstrap.headers.get('set-cookie').split(';')[0]
  await completeSecondFactor(origin,cookie,(url,init)=>owner(new URL(url).pathname,init.body===undefined?undefined:JSON.parse(init.body),init.method),clock)
  const restoredId='Legacy+'+'r'.repeat(503)
  const restoredDefinition=validateDefinition({name:'Restored check',url:target+'/restored',confirmSlots:1,recoverSlots:1,retries:0,intervalMs:60000},[])
  const archive=await (await owner('/api/archive')).json()
  const definition=JSON.stringify(restoredDefinition)
  archive.payload.tables.monitors.push({id:restoredId,revision:1,definition,next_due:clock,state:'{"state":"Unknown"}'})
  archive.payload.tables.revisions.push({monitor_id:restoredId,revision:1,definition,created_at:clock})
  archive.sha256=createHash('sha256').update(JSON.stringify(archive.payload)).digest('hex')
  const restore=await owner('/api/restore',archive)
  assert.ok(restore.ok,await restore.text())
  const unpaired=await monitor('Before pairing')
  await tick()
  for(let i=0;i<100;i++) {
   if((await (await owner('/api/monitors/'+unpaired.id+'/incidents')).json()).length===1)break
   assert.ok(i<99,'the unpaired check opens its own incident')
   await new Promise(resolve=>setTimeout(resolve,25))
  }
  assert.equal((await proof()).response.status,403)
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM rer_specialist_events').first('n'),0)
  assert.equal(attempts.length,0)
  const settings={...claims(),v:1,aud:origin,email:bindings.OWNER_EMAIL,rev:1,values:{display_name:'ChargeDesk'},team:null,logo:null}
  assert.equal((await call('/api/rer/business-settings',{settings:await sign('rer-business-settings+jwt',settings)})).status,200)
  const check=await monitor('Checkout availability')
  await tick()
  assert.equal((await (await owner('/api/monitors/'+check.id+'/incidents')).json()).length,1)
  await tick()
  assert.deepEqual(await db.prepare('SELECT attempts,last_error FROM rer_specialist_events').first(),{attempts:1,last_error:'http_503'})
  assert.equal(attempts.length,1,'a refused RER leaves the confirmed incident open and its delivery queued')
  const event=JSON.parse(attempts[0].body)
  assert.deepEqual(event,{eventId:event.eventId,installationId:installation,type:'uptime.check.failed',occurredAt:new Date(clock).toISOString(),
   resourceId:check.id,payload:{name:'Checkout availability',target,reason:'HTTP 503',since:new Date(clock).toISOString()}})
  await nextTick()
  assert.deepEqual(attempts,[{body:attempts[0].body,verified:true},{body:attempts[0].body,verified:true}])
  const history=await (await owner('/api/monitors/'+check.id+'/history')).json()
  assert.ok(history.filter(slot=>slot.observations.some(o=>o.outcome==='target_failure')).length>=2,'repeated failing scheduled slots')
  assert.equal(await (await worker.getD1Database('DB')).prepare('SELECT COUNT(*) AS n FROM rer_specialist_events').first('n'),0)
  healthy=true
  await nextTick()
  const overview=await (await owner('/api/overview')).json()
  assert.equal(overview.monitors.find(m=>m.id===check.id).state.targetState,'Healthy')
  assert.equal(attempts.length,2,'recovery sends no specialist event')
  const resumed=await owner('/api/monitors/'+encodeURIComponent(restoredId),{...restoredDefinition,enabled:true},'PATCH')
  assert.ok(resumed.ok,await resumed.text())
  await nextTick()
  const saved=await (await owner('/api/overview')).json()
  assert.equal(saved.monitors.find(m=>m.id===restoredId).state.targetState,'Failing')
  const trigger=saved.alerts.find(a=>a.monitor_id===restoredId && a.kind==='trigger')
  assert.ok(trigger,'a 510-character restored ID still opens its native incident and alert')
  const restoredDB=await worker.getD1Database('DB')
  const queued=await restoredDB.prepare('SELECT body FROM rer_specialist_events WHERE resource_id=?').bind(restoredId).first('body')
  const expectedAlias=(kind,value)=>kind+'.sha256.'+createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const wire=JSON.parse(queued)
  assert.equal(wire.resourceId,expectedAlias('monitor',restoredId))
  assert.equal(wire.eventId,expectedAlias('event',trigger.id))
  await tick()
  assert.deepEqual(attempts[2],{body:queued,verified:true})
  const previous=(await (await proof()).response.json()).key
  bindings.SESSION_SECRET=crypto.randomUUID()
  await nextTick()
  const current=(await (await proof()).response.json()).key
  assert.notEqual(current.x,previous.x)
  assert.deepEqual(attempts.slice(2),[{body:queued,verified:true},{body:queued,verified:true}])
  assert.equal(await (await worker.getD1Database('DB')).prepare('SELECT count(*) AS n FROM rer_specialist_events').first('n'),0)
  assert.deepEqual(unexpected,[],'no other destination received a request')
  console.log('PASS restored monitor incident, native alert and identical signed retry across session secret rotation')
  console.log('PASS signed specialist event for one confirmed failure, retained through refusal, restart and repeat probes')
 } finally {await worker?.dispose();await rm(directory,{recursive:true,force:true})}
}
