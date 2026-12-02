import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {migratedWorker,runtimeDirectory,cleanupDirectory,availablePorts} from './notify-acceptance-runtime.mjs';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';
import {signInOwner} from './auth-test-support.mjs';
import {chromium} from 'playwright';
import {moveUptimeRobot} from '../scripts/move-uptimerobot.mjs';

const directory=fileURLToPath(new URL('./fixtures/uptimerobot-company/',import.meta.url));
const exec=promisify(execFile);
export const files={
 ...Object.fromEntries(['monitors','seats','incidents','incident-details','status-pages','announcements'].map(kind=>[kind,join(directory,kind+'.json')])),
 'incident-comments':join(directory,'comments'),
 'extracted-at':'2026-12-02T08:00:00Z',
};
const read=path=>readFile(path,'utf8').then(JSON.parse);
const expected={monitors:[73,70,3],incidents:[18,16,2],'incident-details':[1,1,0],'incident-comments':[2,2,0],
 seats:[12,0,12],'alert-contacts':[14,12,2],'status-pages':[1,0,1],announcements:[2,0,2]};

export async function proveMove(origin,cookie,log=()=>{}){
 process.env.UPTIME_SESSION_COOKIE=cookie;
 const options={...files,origin};
 const commandArgs=Object.entries(options).flatMap(([name,value])=>['--'+name,value]);
 const run=async(command,digest)=>{
  const start=performance.now();
  const result=await exec(process.execPath,['scripts/move-uptimerobot.mjs',command,...commandArgs,...(digest?['--digest',digest]:[])],
   {timeout:180000,maxBuffer:1024*1024});
  log(command,Math.round(performance.now()-start));
  return JSON.parse(result.stdout);
 };
 const fetchOwner=async(path,body)=>{
  const response=await fetch(origin+path,{redirect:'manual',method:body===undefined?'GET':'POST',headers:{origin,cookie,'content-type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(response.status,200,path);
  return response.json();
 };
 const ownerState=async()=>{
  const [definitions,contacts,people]=await Promise.all([
   fetchOwner('/api/definitions/export'),fetchOwner('/api/notifications/destinations'),fetchOwner('/api/access/members'),
  ]);
  return {definitions,contacts,people};
 };
 const before=await ownerState();
 const preview=await run('preview');
 assert.equal(preview.entities.incidents.ready,16);
 assert.deepEqual(await ownerState(),before,'preview changes no visible product data');
 await assert.rejects(moveUptimeRobot('apply',{...options,digest:'0'.repeat(64)}),/changed/);
 assert.deepEqual(await ownerState(),before,'stale digest changes no visible product data');
 const applied=await run('apply',preview.digest);
 for(const [kind,counts] of Object.entries(expected)){
  const e=applied.entities[kind];
  assert.deepEqual([e.in,e.carried,e.reportedNotCarried],counts,kind);
  assert.equal(e.ready,0);
  assert.ok(e.rows.every(row=>row.result==='carried'||row.reason));
 }
 assert.match(applied.entities.monitors.rows.find(row=>row.sourceId==='891036'&&row.reason).reason,/Duplicate/);
 assert.match(applied.entities.incidents.rows.find(row=>row.sourceId==='780018').reason,/789999/);
 assert.ok(applied.entities['incident-details'].rows[0].differences.some(note=>note.includes('attachment')));
 assert.doesNotMatch(JSON.stringify(applied),/ops\+\d+@|retired-job|downloads\.example\.com|Élodie/);

 const after=await ownerState();
 assert.equal(after.definitions.monitors.length-before.definitions.monitors.length,70);
 assert.equal(after.contacts.length-before.contacts.length,12);
 assert.deepEqual(after.people,before.people,'no member or invitation is added');
 assert.ok(after.contacts.every(contact=>!contact.enabled));
 const source=(await read(files.monitors)).flatMap(page=>page.data);
 const ids=applied.entities.monitors.rows.filter(row=>row.result==='carried').map(row=>row.targetId);
 assert.equal(new Set(ids).size,70);
 const ownerMonitors=(await fetchOwner('/api/v1/monitors?limit=100')).items;
 assert.ok(ids.every(id=>ownerMonitors.some(monitor=>monitor.id===id)));
 // Five field-by-field samples. The first three are native monitoring definitions.
 const a=after.definitions.monitors.find(d=>d.name===source[0].friendlyName);
 assert.deepEqual([a.name,a.type,a.url,a.method,a.intervalMs,a.timeoutMs,a.assertions.status,a.enabled],
  [source[0].friendlyName,'http',source[0].url,'GET',60000,5000,[200,204,'206-208'],false]);
 const b=after.definitions.monitors.find(d=>d.name===source[1].friendlyName);
 assert.deepEqual([b.name,b.type,b.url,b.method,b.intervalMs,b.timeoutMs,b.assertions.bodyIncludes,b.enabled],
  [source[1].friendlyName,'keyword',source[1].url,'GET',120000,5000,source[1].keywordValue,false]);
 const c=after.definitions.monitors.find(d=>d.name===source[2].friendlyName);
 assert.deepEqual([c.name,c.type,c.intervalMs,c.heartbeat.maxAgeMs,c.heartbeat.graceMs,c.enabled],
  [source[2].friendlyName,'heartbeat',3600000,3600000,240000,false]);
 const original=(await read(files.seats))[0].alertContacts[0], contactId=applied.entities['alert-contacts'].rows[0].targetId;
 const contact=after.contacts.find(d=>d.id===contactId);
 assert.deepEqual([contact.name,contact.address,contact.kind,contact.enabled],[original.name,original.value,'email',false]);
 const incidentRead='/api/v1/incidents?source=UptimeRobot&from=2026-11-24&to=2026-12-01&limit=100';
 const incidents=(await fetchOwner(incidentRead)).items;
 assert.equal(incidents.length,16);
 const first=(await read(files.incidents)).data[0], history=incidents.find(row=>row.sourceRowId===first.id);
 assert.equal(applied.entities.incidents.rows[0].targetId,history.id);
 assert.deepEqual([history.monitorId,history.startedAt,history.endedAt,history.durationSeconds,history.state,history.source],
  [ids[0],Date.parse(first.startedAt),Date.parse(first.resolvedAt),first.duration,'resolved','UptimeRobot']);
 const commentRows=(await read(join(files['incident-comments'],'780001.json'))).data;
 assert.deepEqual(JSON.parse(history.comments),commentRows.map(row=>({text:row.comment,author:row.user.fullName,
  createdAt:Date.parse(row.created),sourceId:String(row.id),publishedOnSourceStatusPage:row.publishOnStatusPage})));
 assert.equal(JSON.parse(history.rootCause.text).httpResponseCode,503);
 assert.doesNotMatch(history.rootCause.text,/responseDownloadUrl|downloads\.example\.com/);
 // The signed-out customer sees the public lobby. Every sample's private read is refused.
 for(const path of [`/api/v1/monitors/${ids[0]}`,`/api/v1/monitors/${ids[1]}`,`/api/v1/monitors/${ids[2]}`,'/api/notifications/destinations',incidentRead]){
  const response=await fetch(origin+path,{redirect:'manual'});
  assert.ok([401,403].includes(response.status),path);
 }
 assert.equal((await fetch(origin+'/',{redirect:'manual'})).status,200);
 const replay=await run('preview');
 assert.ok(Object.values(replay.entities).every(e=>e.ready===0));
 const repeated=await run('apply',preview.digest);
 assert.deepEqual(Object.fromEntries(Object.entries(repeated.entities).map(([kind,e])=>[kind,[e.in,e.carried,e.reportedNotCarried]])),expected);
 assert.deepEqual(await ownerState(),after,'replay does not change definitions, recipients or people');
 assert.deepEqual((await fetchOwner(incidentRead)).items,incidents,'replay does not change historical rows');
 return {applied,ids};
}

export async function provePages(origin,cookie,ids){
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 try{
  const owner=await browser.newContext({timezoneId:'UTC'});
  const cookies=cookie.split(';').map(part=>{
   const pair=part.trim(),separator=pair.indexOf('=');
   assert.ok(separator>0,'expected a cookie name and value');
   return {name:pair.slice(0,separator),value:pair.slice(separator+1),url:origin};
  });
  await owner.addCookies(cookies);
  const page=await owner.newPage();
  const source=(await read(files.monitors)).flatMap(page=>page.data);
  await page.goto(origin+'/app/monitors',{waitUntil:'domcontentloaded'});
  for(let index=0;index<3;index++)await page.getByText(source[index].friendlyName,{exact:true}).first().waitFor();
  for(let index=0;index<3;index++){
   await page.goto(origin+'/app/monitors/'+ids[index]+'/edit',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(name=>[...document.querySelectorAll('input')].some(input=>input.value===name),source[index].friendlyName);
  }
  await page.goto(origin+'/app/settings/alerts',{waitUntil:'domcontentloaded'});
  const contact=(await read(files.seats))[0].alertContacts[0];
  await page.getByText(contact.name,{exact:true}).first().waitFor();
  const customer=await browser.newPage();
  for(const path of ['/app/monitors/'+ids[0],'/app/settings/alerts','/app/settings/people']){
   await customer.goto(origin+path,{waitUntil:'domcontentloaded'});
   assert.ok(!new URL(customer.url()).pathname.startsWith('/app'),'private page redirects signed-out visitor');
  }
 }finally{await browser.close()}
}

async function main(){
 const scratch=await runtimeDirectory(),[port]=await availablePorts(1),origin=`http://127.0.0.1:${port}`;
 let worker;
 try {
  let DB;
  ({worker,DB}=await migratedWorker({port,persist:join(scratch,'local'),bindings:{UPTIME_ORIGIN:origin}}));
  const cookie=await signInOwner(origin,{finishFirstRun:true});
  assert.equal((await fetch(origin+'/api/overview',{headers:{origin,cookie}})).status,200);
  const mail=async()=>{
   const all=await DB.batch(['notification_jobs','notification_delivery_attempts','alert_contact_schedules','outbox','oa_operators','oa_tokens','heartbeat_authority']
    .map(table=>DB.prepare(`SELECT COUNT(*) n FROM ${table}`)));
   return all.map(result=>result.results[0].n);
  };
  const before=await mail(), deliveredBefore=allDeliveredMessages().length;
  const contactsPath='/api/definitions/uptimerobot/contacts/apply';
  for(const h of [{origin},{origin:'https://unrelated.example.com',cookie}]){
   const denied=await fetch(origin+contactsPath,{method:'POST',headers:{...h,'content-type':'application/json'},body:'{}'});
   assert.ok([401,403].includes(denied.status),'contact apply requires an owner and the exact installation origin');
  }
  const {ids}=await proveMove(origin,cookie,(stage,ms)=>console.log('UptimeRobot move '+stage+' completed in '+ms+' ms'));
  await provePages(origin,cookie+'; review_preference=local',ids);
  assert.equal(allDeliveredMessages().length,deliveredBefore,'provider received no messages');
  assert.deepEqual(await mail(),before,'import schedules no notifications, sends, or heartbeat credentials and creates no users or invitations');
  const partial=await mkdtemp(join(tmpdir(),'uptime-missing-page-'));
  try{
   await writeFile(join(partial,'monitors.json'),JSON.stringify((await read(files.monitors))[0]));
   await assert.rejects(moveUptimeRobot('preview',{origin,monitors:join(partial,'monitors.json')}),/missing or out-of-order page/);
  }finally{await rm(partial,{recursive:true,force:true})}
  console.log('UptimeRobot move: complete v3 page accounting, stale approval refusal, owner readback, signed-out privacy, repeat no-op and zero delivery/identity effects passed.');
 }finally{
  delete process.env.UPTIME_SESSION_COOKIE;
  if(worker)await worker.dispose();
  await cleanupDirectory(scratch);
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
