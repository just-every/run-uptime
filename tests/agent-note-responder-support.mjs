import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {prepareIncident} from './agent-conformance/incident.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

export async function proveMonitorNoteResponder({c,db,proof,providerRequests,existingMonitorId}) {
 const {origin,person:{cookie}}=c;
 const http=nativeHttp({request:fetch,origin,cookie});
 const request={name:'Checkout incident responder',scopes:['incidents:note'],expiresAt:Date.now()+3600000,
  resources:{mode:'selection',monitorIds:[existingMonitorId],tags:[]}};
 assert.equal((await http.send('/api/credentials',request)).status,403,'owner needs fresh step-up');
 await freshFactor({request:fetch,origin,cookie});
 const {incident,observedMonitor}=await prepareIncident(http);
 const foreign=await prepareIncident(http);
 const owner=await http.json('/api/access/self');
 request.resources.monitorIds=[observedMonitor.id];
 for(const resources of [
  {mode:'workspace',monitorIds:[],tags:[]},
  {...request.resources,monitorIds:[observedMonitor.id,foreign.observedMonitor.id]},
  {...request.resources,monitorIds:[],tags:['checkout']},
  {...request.resources,tags:['checkout']},
 ])assert.equal((await http.send('/api/credentials',{...request,resources})).status,400);
 assert.equal((await http.send('/api/credentials',{...request,scopes:['incidents:note','monitoring:read']})).status,400);
 const {credential,token}=await http.json('/api/credentials',request);
 const tool=(name,args)=>c.tool(name,args,{token});
 const read=async()=>{
  const answer=await tool('uptime.incidents.read',{id:incident.id});
  assert.equal(answer.result?.isError,false,errorCode(answer));
  return answer.result.structuredContent;
 };
 const effectCounts=async()=>{
  const rows=await db.batch([
   db.prepare('SELECT COUNT(*) AS n FROM incident_comments WHERE incident_id=?').bind(incident.id),
   db.prepare("SELECT COUNT(*) AS n FROM incident_timeline WHERE incident_id=? AND kind='comment_added'").bind(incident.id),
   db.prepare("SELECT COUNT(*) AS n FROM uptime_audit WHERE action='incident_comment_add'"),
   db.prepare("SELECT COUNT(*) AS n FROM agent_door_events WHERE uri=? AND json_extract(event,'$.type')='incident.updated'").bind('uptime://incidents/'+incident.id),
   db.prepare('SELECT COUNT(*) AS n FROM incident_mentions'),
   db.prepare('SELECT COUNT(*) AS n FROM notification_jobs'),
  ]);
  return [...rows.map(row=>row.results[0].n),providerRequests.length];
 };
 const before=await effectCounts();
 assert.equal((await read()).machineState,'open');
 const args={id:incident.id,text:'Checkout heartbeat failed. Staff are investigating the scheduled checks.',idempotency_key:randomUUID()};
 const note='uptime.incidents.note';
 const call=()=>c.mcp('tools/call',{name:note,arguments:args},{token});
 // Discard the write reply and identify the note using the same credential.
 assert.equal((await call()).status,200);
 const {comments,timeline}=await read();
 assert.equal(comments.length,1);
 assert.equal(comments[0].text,args.text);
 assert.deepEqual(comments[0].attribution,{agentId:'uptime-key:'+credential.id,principalId:owner.id,
  clientId:'uptime-credential:'+credential.id,idempotencyKey:args.idempotency_key});
 const entries=timeline.filter(entry=>entry.kind==='comment_added');
 assert.equal(entries.length,1);
 assert.equal(entries[0].actor.agent.id,comments[0].attribution.agentId);
 const result={id:comments[0].id,incidentId:incident.id,version:1};
 assert.deepEqual((await call()).result.structuredContent,result);
 const after=await effectCounts();
 assert.deepEqual(after,before.map((n,i)=>n+(i<4?1:0)));
 assert.equal(errorCode(await tool(note,{...args,text:'Different text'})),'idempotency_conflict');
 assert.equal(errorCode(await tool(note,{...args,id:foreign.incident.id,idempotency_key:randomUUID()})),'not_found');
 assert.equal(errorCode(await tool('uptime.incidents.read',{id:foreign.incident.id})),'not_found');
 for(const [name,arguments_] of [
  ['uptime.incidents.acknowledge',{id:incident.id,version:0}],
  ['uptime.monitors.resume',{id:observedMonitor.id,version:2}],
  [note,{id:incident.id,action:'edit',comment_id:result.id,text:'Changed',version:1}],
  [note,{id:incident.id,action:'delete',comment_id:result.id,version:1}],
 ])assert.equal(errorCode(await tool(name,{...arguments_,idempotency_key:randomUUID()})),'insufficient_scope');
 assert.deepEqual(await effectCounts(),after);
 for(const view of ['note','timeline'])await proof.capture('monitor-responder-'+view,'/app/monitors/'+observedMonitor.id+'#incidents',async page=>{
  await page.locator(`[data-incident-work="${incident.id}"]`).click();
  const dialog=page.locator('#incident-work-dialog');
  const comment=dialog.locator('.incident-comment .incident-prose').filter({hasText:args.text});
  const activity=dialog.locator('.incident-timeline li').filter({hasText:entries[0].actor.displayName});
  await comment.waitFor();
  await activity.waitFor();
  await (view==='note'?comment:activity).evaluate(element=>element.scrollIntoView({block:'start'}));
 });
 const current=await read();
 const beforeResolution=await effectCounts();
 await http.json('/api/incidents/'+incident.id+'/actions',{kind:'resolve',version:current.version});
 assert.equal((await read()).status,'resolved');
 const resolved=await effectCounts();
 assert.deepEqual(resolved,beforeResolution.map((n,i)=>n+(i===3?1:0)));
 assert.equal(errorCode(await tool(note,{...args,idempotency_key:randomUUID()})),'incident_not_open');
 assert.deepEqual((await call()).result.structuredContent,result,'recovery of an existing result after closure');
 assert.deepEqual(await effectCounts(),resolved);
 assert.equal((await http.send('/api/credentials/'+credential.id,undefined,{method:'DELETE'})).status,200);
 assert.equal((await call()).status,401);
 console.log('PASS Uptime monitor responder step-up, scoped add, lost reply readback, replay, and write refusals');
}
