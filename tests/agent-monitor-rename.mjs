import assert from 'node:assert/strict';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {buildTimeline} from '../public/monitor-timeline.js';
import {probeHeartbeat} from '../runners/src/probes.mjs';
import {classIds,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {autonomousPolicy,heldPolicy,accessToken} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {nativeHttp,freshFactor} from './agent-conformance/http.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';

const update='uptime.monitors.update';
const review=()=>({...autonomousPolicy(),rules:[{id:'all',class:'*',do:'review'}],reviewers:['sponsor']});
const blocked=()=>({...autonomousPolicy(),rules:[...autonomousPolicy().rules,{id:'no-live',class:'live',do:'blocked'}]});

export async function runningFlowRename({c,db,sponsorId,native},monitor){
 const {id,revision:version}=monitor;
 const args={id,version,expected_revision:version,definition:{name:'Still running'},idempotency_key:randomUUID()};
 const read=()=>native('/api/monitors/'+id+'/revisions');
 const row=()=>db.prepare('SELECT * FROM monitors WHERE id=?').bind(id).first();
 const before=await row(),history=await read();
 assert.equal(errorCode(await c.tool(update,args,{token:await accessToken(c,{scope:'uptime:read'})})),'insufficient_scope');
 assert.equal((await c.tool(update,args,{token:await accessToken(c,{business:randomUUID()})})).status,401);
 await c.adopt(blocked());
 assert.equal(errorCode(await c.tool(update,args)),'policy_blocked');
 await c.adopt(heldPolicy());
 const pending=await c.tool(update,{...args,idempotency_key:randomUUID()});
 assert.equal(pending.decision.disposition,'approval');
 assert.deepEqual(await row(),before);
 assert.equal((await c.decideApproval(pending,'reject')).body.approval.state,'rejected');
 await c.adopt(review());
 const answer=await c.tool(update,args);
 assert.deepEqual(classIds(answer.decision.classes),['live']);
 assert.equal(answer.result.isError,false,errorCode(answer));
 assert.equal(answer.decision.disposition,'review');
 assert.ok(answer.result._meta['com.runeditrun/review'].id);
 const edited=answer.result.structuredContent;
 assert.equal(edited.revision,version+1);
 assert.equal(edited.preparedBy.agent.id,c.agentId);
 assert.equal(edited.preparedBy.for.id,sponsorId);
 assert.deepEqual(edited.flowUsage,monitor.flowUsage);
 assert.deepEqual(edited.current,monitor.current);
 assert.deepEqual((await c.tool(update,args)).result.structuredContent,edited);
 assert.equal(errorCode(await c.tool(update,{...args,definition:{name:'Different'}})),'idempotency_conflict');
 assert.equal(errorCode(await c.tool(update,{...args,idempotency_key:randomUUID()})),'revision_conflict');
 await c.adopt(blocked());
 assert.equal(errorCode(await c.tool(update,args)),'policy_blocked');
 const [latest,...previous]=await read();
 assert.deepEqual(previous,history);
 assert.deepEqual(latest.definition,{...history[0].definition,...args.definition});
 assert.deepEqual(await row(),{...before,revision:version+1,definition:JSON.stringify(latest.definition)});
 await c.adopt(heldPolicy());
 const hold=name=>c.tool(update,{id,version:edited.revision,expected_revision:edited.revision,definition:{name}});
 const nativeVersionOnly=await c.tool(update,{id,version:edited.revision,definition:{name:'Native version'}});
 const waiting=await hold('First proposal'),approved=await hold('Chosen label');
 assert.deepEqual(await row(),{...before,revision:version+1,definition:JSON.stringify(latest.definition)});
 assert.equal((await c.decideApproval(approved)).body.approval.state,'executed');
 assert.equal((await c.decideApproval(approved)).body.approval.state,'executed');
 assert.equal((await c.decideApproval(waiting)).body.approval.code,'revision_conflict');
 assert.equal((await c.decideApproval(nativeVersionOnly)).body.approval.state,'refused');
 const [chosen,...earlier]=await read();
 assert.equal(chosen.definition.name,'Chosen label');
 assert.deepEqual(earlier,[latest,...previous]);
 assert.equal(chosen.checkRevision,version);
 await c.adopt(autonomousPolicy());
 console.log('PASS running name at capacity, sponsor review, replay, held approval and stale refusal');
 return chosen;
}

// Only the local signed protocol and the pure heartbeat evaluator. No runner
// process, network probe, destination or notification transport is involved.
export async function heartbeatRename({c,cookie,origin,bindings,db,stopBusiness}){
 const http=nativeHttp({request:fetch,cookie,origin});
 await freshFactor({request:fetch,cookie,origin});
 const {id}=await http.json('/api/monitors',{type:'heartbeat',name:'Backup',heartbeat:{maxAgeMs:180000},probes:['local-a'],retries:0,confirmSlots:1,recoverSlots:1});
 const key=await http.json('/api/monitors/'+id+'/heartbeat-key',{});
 const ping=(sequence,state='success')=>http.send('/api/heartbeats/'+id+'/'+state,{},{
  headers:{authorization:'Bearer '+key.token,'x-heartbeat-sequence':String(sequence)}});
 const headers={'x-runner-key':bindings.UPTIME_RUNNER_KEY};
 const claim=async()=>{
  const {task}=await http.json('/api/runner/claim',{},{headers});
  assert.equal(task?.monitorId,id);
  assert.equal(task.revision,key.revision);
  const body={slotId:task.id,attempts:task.probes.map(probe=>({...probeHeartbeat(task.definition,probe,task.heartbeatReceipt),attempt:0}))};
  return async()=>{
   const at=String(Date.now()),signature=createHmac('sha256',bindings.UPTIME_RUNNER_KEY).update(at+'.'+JSON.stringify(body)).digest('hex');
   return http.json('/api/runner/results',body,{headers:{...headers,'x-sent-at':at,'x-runner-signature':signature}});
  };
 };
 const read=async()=>(await c.tool('uptime.monitors.read',{id})).result.structuredContent;
 const snapshot=async()=>Promise.all(['heartbeat_authority','heartbeat_claims','heartbeat_runs','slots','observations','runner_assignments',
  'attempt_checkpoints','evidence_generation','uptime_agent_handoffs','outbox','incident_work','incident_timeline','notification_jobs']
  .map(async table=>[table,createHash('sha256').update(JSON.stringify((await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results)).digest('hex')]));
 const stored=()=>db.prepare('SELECT * FROM monitors WHERE id=?').bind(id).first();
 const rename=async name=>{
  const current=await read(),before=await snapshot(),row=await stored();
  const answer=await c.tool(update,{id,version:current.revision,definition:{name}});
  assert.equal(answer.result.isError,false,errorCode(answer));
  assert.deepEqual(answer.result.structuredContent.current,current.current);
  assert.deepEqual(await snapshot(),before);
  assert.deepEqual(await stored(),{...row,revision:row.revision+1,definition:JSON.stringify({...JSON.parse(row.definition),name})});
 };
 assert.equal((await ping(1)).status,200);
 const beforeRename=await http.json('/api/monitors/'+id+'/revisions');
 const finish=await claim();
 await rename('Backup in flight');
 await rename('Daily backup');
 const result=await finish();
 assert.equal(result.accepted,true);
 const visible=(await read()).current.state;
 assert.deepEqual([result.state?.state,visible],['Healthy','Healthy'],'a pre-rename result still counts');
 assert.equal((await finish()).duplicate,true);
 await rename('Healthy backup');
 assert.equal((await http.json('/api/v1/monitors/'+id)).current.state,'Healthy');
 const history=()=>http.json('/api/monitors/'+id+'/history');
 const [first]=await history();
 const overview=async()=>(await http.json('/api/overview')).monitors.find(m=>m.id===id);
 const monitor=await overview();
 assert.equal(monitor.checkRevision,key.revision);
 assert.equal(monitor.state.state,'Healthy');
 const revisions=await http.json('/api/monitors/'+id+'/revisions');
 const timeline=buildTimeline({slots:[first],monitor,revisions,now:monitor.nextDue-1});
 // Issuing the key retired the original due slot before any claim. Keep
 // that missed slot, and never invent one for a label edit.
 assert.deepEqual(timeline.rows.map(r=>[r.kind,r.slot?.revision??r.revision]),[['passed',key.revision],['missed',key.revision-1]]);
 assert.deepEqual(timeline,buildTimeline({slots:[first],monitor:{...monitor,revision:key.revision},revisions:beforeRename,now:monitor.nextDue-1}));
 assert.equal((await ping(1)).status,400);
 assert.equal((await ping(2,'fail')).status,200);
 const fail=await claim();
 assert.equal((await fail()).accepted,true);
 assert.equal((await read()).current.state,'Failing');
 assert.equal((await http.json('/api/monitors/'+id+'/incidents')).length,1);
 await rename('Investigating backup');
 assert.equal(await db.prepare('SELECT count(*) FROM notification_jobs').first('count(*)'),0);
 assert.deepEqual((await history()).at(-1),first);
 const span=(await c.tool('uptime.monitors.history',{id,from:first.due_at,to:Date.now()})).result.structuredContent;
 assert.equal(span.items[0].result,'passing');
 assert.ok(span.items[0].observed.length>0,'a late result after rename has real coverage');
 // An actual schedule edit starts a new evidence boundary.
 assert.equal((await ping(3)).status,200);
 const recovery=await claim();
 const previous=await read();
 const changed=await c.tool(update,{id,version:previous.revision,definition:{name:'New schedule',intervalMs:120000}});
 assert.equal(changed.result.isError,false,errorCode(changed));
 const version=changed.result.structuredContent.revision;
 assert.equal((await ping(4)).status,200,'an edit keeps the job\'s key');
 assert.equal(changed.result.structuredContent.warnings,undefined,'so the agent that saved it is warned of nothing');
 assert.equal((await recovery()).state,null);
 assert.equal((await read()).current.state,'Unknown');
 assert.equal((await http.json('/api/monitors/'+id+'/incidents')).length,1);

 // A delegated check must still dispatch under the operation that started
 // it. The label editor cannot replace it or strand an existing manual slot.
 const create=await c.tool('uptime.monitors.create',{definition:{type:'heartbeat',name:'Scheduled',probes:['local-a']}});
 const scheduled=create.result.structuredContent;
 const target={id:scheduled.id,version:scheduled.revision};
 const queued=await c.tool('uptime.checks.run',target);
 assert.equal(queued.result.isError,false,errorCode(queued));
 const renameArgs={...target,definition:{name:'Still scheduled'},idempotency_key:randomUUID()};
 const label=await c.tool(update,renameArgs);
 assert.equal(label.result.isError,false,errorCode(label));
 const dispatched=async()=> (await http.json('/api/runner/claim',{},{headers})).task;
 assert.equal((await dispatched())?.id,queued.result.structuredContent.slotId);
 const task=await dispatched();
 assert.equal(task?.monitorId,target.id);
 assert.equal(task.revision,target.version);
 const handoffs=await db.prepare('SELECT revision,principal FROM uptime_agent_handoffs WHERE monitor_id=? ORDER BY rowid').bind(target.id).all();
 assert.deepEqual(handoffs.results.map(r=>[r.revision,JSON.parse(r.principal).operationId]),
  [[target.version,queued.decision.id],[target.version,create.decision.id]]);
 // Another type of check has no check-in address: the agent that ends one is told.
 const page=await c.tool('uptime.monitors.create',{definition:{type:'heartbeat',name:'Export',probes:['local-a']}}),pageId=page.result.structuredContent.id;
 const pageKey=await http.json('/api/monitors/'+pageId+'/heartbeat-key',{});
 const retyped=await c.tool(update,{id:pageId,version:pageKey.revision,definition:{type:'http',url:'https://export.example/'}});
 assert.equal(retyped.result.isError,false,errorCode(retyped));
 assert.equal(retyped.result.structuredContent.warnings?.[0].code,'job_link_retired');
 await c.adopt(heldPolicy());
 const held=await c.tool(update,{id,version,definition:{name:'Awaiting decision'}});
 assert.equal(held.decision.disposition,'approval');
 await stopBusiness();
 assert.equal((await c.tool(update,renameArgs)).status,401);
 assert.equal((await c.tool(update,{id,version,definition:{name:'After Stop'}})).status,401);
 assert.equal((await c.decideApproval(held)).body.approval.code,'sponsor_unavailable');
 assert.equal((await http.json('/api/v1/monitors/'+id)).revision,version);
 console.log('PASS in-flight heartbeat result, token sequence, health, incident, manual and scheduled dispatch and Stop across running renames');
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 await withDrillInstallation(heartbeatRename,{outbound:async()=>{throw Error('Unexpected outbound request')}});
}
