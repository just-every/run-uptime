import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {moveUptimeRobot} from '../scripts/move-uptimerobot.mjs';
import {loadFiles} from '../scripts/uptimerobot-files.mjs';
import {availablePorts, cleanupDirectory, migratedWorker, runtimeDirectory} from './notify-acceptance-runtime.mjs';
import {inviteDoorMember} from './access-door-support.mjs';
import {signInOwner} from './auth-test-support.mjs';

const fixture = kind => readFile(new URL('./fixtures/uptimerobot-company/'+kind+'.json', import.meta.url),'utf8').then(JSON.parse);
const sites = [];
let dir, empty, seatFile;
async function save(name, value) {
 const path = join(dir,name+'.json');
 await writeFile(path,JSON.stringify(value));
 return path;
}
function run(site, command, files, digest) {
 process.env.UPTIME_SESSION_COOKIE = site.cookie;
 return moveUptimeRobot(command,{origin:site.origin,monitors:empty,...files,digest});
}
before(async()=>{
 dir = await runtimeDirectory();
 empty = await save('empty',{data:[],nextLink:null});
 seatFile = await save('seat',[(await fixture('seats'))[0]]);
 for (const port of await availablePorts(2)) {
  const origin = 'http://127.0.0.1:'+port;
  const {worker,DB} = await migratedWorker({port,persist:join(dir,String(port)),bindings:{UPTIME_ORIGIN:origin}});
  const site = {origin,worker,DB};
  sites.push(site);
  site.cookie = await signInOwner(origin,{finishFirstRun:true});
 }
});
after(async()=>{
 delete process.env.UPTIME_SESSION_COOKIE;
 await Promise.all(sites.map(site=>site.worker.dispose()));
 if(dir) await cleanupDirectory(dir);
});

test('identical files and empty target state require a separate review per installation', async()=>{
 const first = await run(sites[0],'preview',{seats:seatFile});
 const second = await run(sites[1],'preview',{seats:seatFile});
 assert.notEqual(first.digest,second.digest);
 await assert.rejects(run(sites[1],'apply',{seats:seatFile},first.digest));
});

test('empty monitor page still checks the owner session', async()=>{
 await assert.rejects(run({...sites[0],cookie:'unrelated=none'},'preview',{}));
});

test('a completed apply validates the entire review digest and the current recipient outcome', async t=>{
 const site=sites[0], files={seats:seatFile};
 const preview = await run(site,'preview',files);
 const result = await run(site,'apply',files,preview.digest);
 await t.test('damaged digest', async()=>{
  const changed=preview.digest.slice(0,-1)+(preview.digest.endsWith('1')?'0':'1');
  await assert.rejects(run(site,'apply',files,changed));
 });
 const recipient=result.entities['alert-contacts'].rows[0];
 const update=await fetch(site.origin+'/api/notifications/destinations/'+recipient.targetId,{method:'PATCH',
  headers:{origin:site.origin,cookie:site.cookie,'content-type':'application/json'},body:JSON.stringify({name:'Reviewed locally',enabled:false})});
 assert.equal(update.status,200);
 await t.test('locally edited recipient',async()=>{
  await assert.rejects(run(site,'apply',files,preview.digest));
  assert.equal((await run(site,'preview',files)).entities['alert-contacts'].rows[0].result,'reported-not-carried');
 });
});

test('a second source ID cannot reuse an imported monitor by name',async()=>{
 const site=sites[0], monitor=(await fixture('monitors'))[0].data[0];
 const monitors=await save('single',{data:[monitor],nextLink:null});
 const preview=await run(site,'preview',{monitors});
 await run(site,'apply',{monitors},preview.digest);
 for(const url of [monitor.url,'https://changed.example.test/']){
  const other=await save('collision',{data:[{...monitor,id:999991,url}],nextLink:null});
  let review;
  try { review=await run(site,'preview',{monitors:other}); }
  catch(error){assert.match(error.message,/identity|collision/i);continue}
  assert.equal(review.entities.monitors.rows[0].result,'reported-not-carried');
  assert.ok(review.entities.monitors.rows[0].reason);
 }
});

test('incident detail from a different capture cannot overwrite or claim the summary',async()=>{
 const incident=(await fixture('incidents')).data[0], detail=await fixture('incident-details');
 const incidents=await save('summary',{data:[incident],nextLink:null});
 const details=await save('other-detail',{...detail,resolvedAt:null,duration:null});
 const source=await loadFiles({monitors:empty,incidents,'incident-details':details});
 assert.ok(source.details.entries[0].reason);
 assert.equal(source.history[0].rootCause,undefined);
 assert.equal(source.history[0].resolvedAt,incident.resolvedAt);
});

test('diagnostic capability and private header values stay out of the uploaded history',async()=>{
 const detail=await fixture('incident-details'), incident=(await fixture('incidents')).data[0];
 detail.rootCause.requestHeaders={'X-Custom':'private-request-marker'};
 detail.rootCause.responseHeaders={'X-Custom':'private-response-marker'};
 const source=await loadFiles({monitors:empty,incidents:await save('incident',{data:[incident],nextLink:null}),
  'incident-details':await save('private-headers',detail)});
 assert.doesNotMatch(JSON.stringify(source.history),/private-(request|response)-marker|downloads\.example\.com/);
 assert.equal(source.history[0].rootCause.httpResponseCode,503);
});

test('schema permits a zero source ID and a null heartbeat grace period',async()=>{
 const heartbeat=(await fixture('monitors'))[0].data.find(row=>row.type==='HEARTBEAT');
 const monitors=await save('heartbeat',{data:[{...heartbeat,id:0,gracePeriod:null}],nextLink:null});
 const preview=await run(sites[1],'preview',{monitors});
 assert.equal(preview.entities.monitors.rows[0].sourceId,'0');
 assert.equal(preview.entities.monitors.ready,1);
});

test('monitor capture uses the published numeric keyword case, contact ID and uptime histogram',async()=>{
 const monitors=(await fixture('monitors')).flatMap(page=>page.data);
 assert.ok(monitors.every(row=>[null,0,1].includes(row.keywordCaseType)));
 assert.ok(monitors.every(row=>Array.isArray(row.successHttpResponseCodes)));
 assert.ok(monitors.every(row=>row.assignedAlertContacts.every(c=>Number.isSafeInteger(c.alertContactId))));
 assert.ok(monitors.every(row=>typeof row.lastDayUptimes.bucketSize==='number'&&Array.isArray(row.lastDayUptimes.histogram)));
});

test('changing a source-owned definition and importing its incident completes in one approved apply',async()=>{
 const site=sites[1],monitor={...(await fixture('monitors'))[0].data[0],id:52345};
 const initial=await save('initial',{data:[monitor],nextLink:null});
 const approved=await run(site,'preview',{monitors:initial});
 await run(site,'apply',{monitors:initial},approved.digest);
 const revised=await save('revised',{data:[{...monitor,interval:300}],nextLink:null});
 const summary=(await fixture('incidents')).data[0];
 const incident=await save('for-revised',{data:[{...summary,monitor:{id:monitor.id,friendlyName:monitor.friendlyName}}],nextLink:null});
 const files={monitors:revised,incidents:incident,'extracted-at':'2026-12-02T08:00:00Z'};
 const preview=await run(site,'preview',files);
 assert.equal(preview.entities.monitors.ready,1);
 assert.equal(preview.entities.monitors.rows[0].action,'change');
 assert.ok(preview.entities.monitors.rows[0].changedFields.includes('intervalMs'));
 const result=await run(site,'apply',files,preview.digest);
 assert.equal(result.entities.incidents.carried,1);
});

test('company import writes need fresh owner authority including a history-only move',async()=>{
 const {origin,cookie,DB}=sites[0];
 const admin=await inviteDoorMember(origin,cookie,'admin','move-review');
 const post=(path,session)=>fetch(origin+'/api/definitions/'+path,{method:'POST',
  headers:{origin,cookie:session,'content-type':'application/json'},body:'{"data":[]}'});
 for(const path of ['uptimerobot/contacts/preview','uptimerobot/contacts/apply','history/apply']){
  assert.equal((await post(path,admin.cookie)).status,403);
 }
 await DB.prepare('UPDATE uptime_mfa_proofs SET verified_at=?').bind(Date.now()-300001).run();
 for(const path of ['uptimerobot/contacts/apply','history/apply']){
  const denied=await post(path,cookie);
  assert.equal(denied.status,403,path);
  assert.equal((await denied.json()).code,'fresh_second_factor_required');
 }
});

test('adding a disabled recipient leaves unrelated pending notification work alone', async()=>{
 const site=sites[1],id='unrelated-pending-delivery';
 await site.DB.prepare(`INSERT INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at)
  VALUES(?,?,?,?,?,?,?,?)`).bind(id,'older-incident','prior-destination','Existing alert','email','prior-credential','{}',Date.now()).run();
 const state=()=>site.DB.prepare('SELECT state,code,finished_at FROM notification_jobs WHERE id=?').bind(id).first();
 const before=await state(),files={seats:seatFile};
 const preview=await run(site,'preview',files);
 assert.ok(preview.entities['alert-contacts'].ready>0);
 await run(site,'apply',files,preview.digest);
 assert.deepEqual(await state(),before);
});

test('a malformed row in a v3 comment page cannot be counted as retained comment text',async()=>{
 const incident=(await fixture('incidents')).data[0];
 const [valid]= (await fixture('comments/780001')).data;
 const comments=join(dir,'mixed-comments');
 await mkdir(comments);
 await writeFile(join(comments,incident.id+'.json'),JSON.stringify({data:[valid,{id:12345,reason:'An incident summary, not a comment'}],nextLink:null}));
 const options={monitors:empty,incidents:await save('mixed-thread',{data:[incident],nextLink:null}),'incident-comments':comments};
 const source=await loadFiles(options);
 assert.deepEqual(source.history[0].comments.map(row=>row.id),[valid.id]);
 assert.deepEqual(source.comments.map(row=>[row.sourceId,!!row.reason]),[[String(valid.id),false],['12345',true]]);
});

test('monitor summaries disclose source-only threshold settings and historical samples',async()=>{
 const site=sites[1],monitor={...(await fixture('monitors'))[0].data[0],id:908123,friendlyName:'Local readback of source summary',
  responseTimeThreshold:0,responseTimeThresholdMode:'auto',autoThresholds:{},
  lastDayUptimes:{bucketSize:300,histogram:[{timestamp:1796000000,uptime:99.5,changes:2}]}};
 const monitors=await save('auto-threshold',{data:[monitor],nextLink:null});
 const preview=await run(site,'preview',{monitors}),row=preview.entities.monitors.rows[0];
 assert.equal(row.result,'ready');
 const applied=await run(site,'apply',{monitors},preview.digest);
 const list=await fetch(site.origin+'/api/definitions/export',{headers:{cookie:site.cookie}});
 assert.equal(list.status,200);
 const saved=(await list.json()).monitors.find(entry=>entry.name===monitor.friendlyName);
 assert.equal(saved.enabled,false);
 assert.ok(!saved.slow?.thresholdMs);
 for(const field of ['responseTimeThresholdMode','lastDayUptimes','createDateTime']){
  assert.ok(row.differences.some(note=>note.includes(field)),field);
 }
 assert.deepEqual(applied.entities.monitors.rows[0].differences,row.differences);
});
