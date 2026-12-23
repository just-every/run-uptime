import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {accessToken,autonomousPolicy,heldPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {classIds,errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';
import {heartbeatRename,runningFlowRename} from './agent-monitor-rename.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';

const url='https://flow.example.test/';
const flow={intent:'Show the home page',maxMs:12000,steps:[{kind:'goto',url}],outcomes:[{id:'home',what:'url',value:'/'}]};
const definition=name=>({type:'flow',name,url,flow,enabled:false});
let outbound=0;
const edge={bindings:{UPTIME_SYNTHETIC_PORT:'15471'},outbound:async()=>{outbound++;throw Error('Unexpected network request')}};
const classes=answer=>classIds(answer.decision.classes);
const block=cls=>{const policy=autonomousPolicy();policy.rules.push({id:'hold-'+cls,class:cls,do:'blocked'});return policy};
async function noWork(db){
 for(const table of ['slots','runner_assignments','uptime_agent_manual','uptime_agent_handoffs','effect_grants','notification_jobs']){
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM '+table).first('n'),0,table);
 }
 assert.equal(outbound,0);
}

function monitorDoor(c,native){
 const call=(verb,args)=>c.tool('uptime.monitors.'+verb,args);
 const prove=async(verb,args)=>{
  const proof=await native('/agents/native-proof',{agent_id:c.agentId,tool:'uptime.monitors.'+verb,arguments:args});
  return {...args,proof_reference:proof.reference};
 };
 const ok=async(verb,args)=>{
  const answer=await call(verb,args);
  assert.equal(answer.result?.isError,false,verb+' '+(args.definition?.name??'')+' '+errorCode(answer));
  return answer.result.structuredContent;
 };
 return {call,ok,prove};
}

await withDrillInstallation(async({c,cookie,native,origin,restart,db,sponsorId})=>{
 const {send}=nativeHttp({request:fetch,origin,cookie});
 const {call,ok,prove}=monitorDoor(c,native);
 // No factor enrollment, proof reference or browser handoff for ordinary drafts.
 const first={definition:definition('Saved 0'),idempotency_key:randomUUID()};
 assert.equal((await send('/api/monitors',first.definition)).status,403,'the personal door still requires step-up');
 assert.equal(errorCode(await c.tool('uptime.monitors.create',first,{token:await accessToken(c,{scope:'uptime:read'})})),'insufficient_scope');
 assert.equal((await c.tool('uptime.monitors.create',first,{token:await accessToken(c,{business:randomUUID()})})).status,401);
 await c.adopt(block('standard'));
 assert.equal(errorCode(await call('create',first)),'policy_blocked');
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM monitors').first('n'),0);
 const approval=heldPolicy();
 approval.rules=approval.rules.filter(rule=>rule.class==='*');
 await c.adopt(approval);
 const heldCreate=await call('create',{definition:first.definition});
 assert.equal(heldCreate.decision.disposition,'approval');
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM monitors').first('n'),0);
 assert.equal((await c.decideApproval(heldCreate,'reject')).body.approval.state,'rejected');
 await c.adopt(heldPolicy());
 const created=await call('create',first);
 assert.equal(created.decision.disposition,'review');
 assert.deepEqual(classes(created),['standard']);
 assert.ok(created.result._meta['com.runeditrun/review'].id);
 const rows=[created.result.structuredContent];
 const {id,revision:version,preparedBy}=rows[0];
 assert.equal(preparedBy.agent.id,c.agentId);
 assert.equal(preparedBy.for.id,sponsorId);
 assert.equal(rows[0].current.state,'Paused');
 assert.deepEqual(await ok('create',first),rows[0]);
 await c.adopt(block('standard'));
 assert.equal(errorCode(await call('create',first)),'policy_blocked','replay must pass current policy');
 assert.equal(errorCode(await call('update',{id,version,definition:{name:'Blocked'}})),'policy_blocked');
 await c.adopt(block('live'));
 for(let i=1;i<8;i++){
  const row=await ok('create',{definition:definition('Saved '+i)});
  assert.equal(row.current.state,'Paused');
  rows.push(row);
 }
 await c.adopt(autonomousPolicy());
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM uptime_agent_native_proof').first('n'),0);
 for(const enabled of [true,undefined]){
  const attempt=await call('create',{definition:{...definition('Start'),enabled}});
  assert.equal(errorCode(attempt),'native_proof_required');
  assert.deepEqual(classes(attempt),['external','live']);
 }
 await noWork(db);
 await freshFactor({request:fetch,origin,cookie});
 assert.equal((await send('/api/monitors/'+id+'/run',{})).status,409);
 assert.equal(errorCode(await c.tool('uptime.checks.run',{id,version})),'monitor_paused','a paused check says that it is paused');
 assert.deepEqual((await ok('history',{id})).items,[]);
 const start={id,version};
 await native('/api/external-check',{url});
 assert.equal(errorCode(await call('resume',await prove('resume',start))),'native_operation_refused','one location with a same-site external check');
 await native('/api/external-check',{url:'https://independent.example.org/'});
 await c.adopt(heldPolicy());
 const edit={id,version,definition:{flow:{...flow,maxMs:9000}},idempotency_key:randomUUID()};
 const change=await call('update',edit);
 assert.deepEqual(classes(change),['standard']);
 assert.equal(change.decision.disposition,'review');
 const revised=change.result.structuredContent;
 assert.equal(revised.enabled,false);
 const resume={id,version:revised.revision};
 assert.equal(revised.revision,version+1);
 assert.deepEqual(await ok('update',edit),revised);
 assert.equal(errorCode(await call('update',{...edit,idempotency_key:randomUUID()})),'revision_conflict');
 const history=await native('/api/monitors/'+id+'/revisions');
 assert.deepEqual(history.map(r=>r.definition.flow.maxMs),[9000,12000]);
 await noWork(db);
 const pending=await call('resume',await prove('resume',resume));
 assert.equal(pending.decision.disposition,'approval');
 assert.equal((await ok('read',{id})).enabled,false);
 assert.equal((await c.decideApproval(pending,'reject')).body.approval.state,'rejected');
 const blocked=block('live');
 await c.adopt(blocked);
 assert.equal(errorCode(await call('resume',await prove('resume',resume))),'policy_blocked');
 await c.adopt(autonomousPolicy());
 assert.equal(errorCode(await call('resume',resume)),'native_proof_required');
 const enable=await call('update',{...resume,definition:{enabled:true}});
 assert.equal(errorCode(enable),'native_proof_required');
 assert.deepEqual(classes(enable),['external','live']);
 await noWork(db);
 db=await restart();
 const page=await ok('list',{limit:4}),next=await ok('list',{cursor:page.nextCursor});
 const saved=[...page.items,...next.items];
 assert.deepEqual(saved.map(m=>m.id),rows.map(m=>m.id).sort());
 assert.ok(saved.every(m=>!m.flowUsage.active&&m.flowUsage.recordedAttempts===0&&m.flowUsage.recordedDurationMs===0));
 assert.equal((await native('/api/definitions/export')).monitors[0].flow.maxMs,9000);
 const restored=await ok('update',{...resume,definition:{flow,enabled:false}});
 assert.equal(restored.revision,revised.revision+1);
 assert.equal((await native('/api/definitions/export')).monitors[0].flow.maxMs,flow.maxMs);
 const startRestored={id,version:restored.revision};
 await c.adopt(heldPolicy());
 const held=await call('resume',await prove('resume',startRestored));
 assert.equal(held.decision.disposition,'approval');
 // A pending decision reserves no slot. The person's approval must recheck current room.
 for(let i=0;i<5;i++)await native('/api/monitors',{...definition('Running '+i),enabled:true});
 const refused=await c.decideApproval(held);
 assert.equal(refused.body.approval.state,'refused');
 assert.equal(refused.body.approval.code,'active_flow_limit');
 await c.adopt(autonomousPolicy());
 assert.equal(errorCode(await call('update',await prove('update',{...startRestored,definition:{enabled:true}}))),'active_flow_limit');
 const current=await ok('read',{id});
 assert.equal(current.revision,restored.revision);
 const active=(await ok('list',{})).items.filter(m=>m.flowUsage.active);
 assert.equal(active.length,5);
 const full=await ok('create',{definition:definition('While full')});
 const atLimit=await ok('update',{id:full.id,version:full.revision,definition:{name:'Revised while full'}});
 assert.equal(atLimit.flowUsage.active,false);
 const pause={id:active[0].id,version:active[0].revision};
 const reroute=await call('update',{...pause,definition:{flow:{...flow,steps:[{kind:'goto',url:url+'different'}]}}});
 assert.deepEqual(classes(reroute),['external','live']);
 assert.equal(errorCode(reroute),'native_proof_required');
 for(const definition of [{enabled:false,name:'Also rewrite'},{name:'Mixed',enabled:true},{name:'Mixed',intervalMs:300000},
  {name:'Mixed',flow},{name:'Mixed',tags:['production']}]){
  const answer=await call('update',{...pause,definition});
  assert.deepEqual(classes(answer),['live']);
  assert.equal(errorCode(answer),'native_proof_required');
 }
 assert.equal(errorCode(await call('update',{...pause,definition:{name:'Mixed',unknown:true}})),'native_operation_refused','an unknown field is no name-only edit');
 const edited=await runningFlowRename({c,db,sponsorId,native},active[0]);
 pause.version=edited.revision;
 await noWork(db);
 await c.adopt(blocked);
 assert.equal(errorCode(await call('pause',pause)),'policy_blocked');
 await c.adopt(heldPolicy());
 const heldPause=await call('pause',pause);
 assert.deepEqual(classes(heldPause),['live']);
 assert.equal(heldPause.decision.disposition,'approval');
 assert.equal((await ok('read',{id:pause.id})).enabled,true);
 assert.equal((await c.decideApproval(heldPause)).body.approval.state,'executed');
 assert.equal((await ok('read',{id:pause.id})).enabled,false);
 const accepted=await call('resume',await prove('resume',startRestored));
 assert.equal(accepted.decision.disposition,'approval');
 assert.equal((await c.decideApproval(accepted)).body.approval.state,'executed');
 await c.adopt(autonomousPolicy());
 const running=await ok('read',{id});
 assert.equal(running.flowUsage.active,true);
 assert.equal(running.current.state,'Unknown');
 assert.equal(errorCode(await c.tool('uptime.checks.run',{id,version:running.revision})),'no_reporting_location');
 const other=active[1];
 const viaUpdate=await call('update',{id:other.id,version:other.revision,definition:{enabled:false}});
 assert.deepEqual(classes(viaUpdate),['live']);
 assert.equal(viaUpdate.result.structuredContent.inFlight,'unknown');
 assert.equal(viaUpdate.result.structuredContent.enabled,false);
 const pauseArgs={id,version:running.revision,idempotency_key:randomUUID()};
 const paused=await ok('pause',pauseArgs);
 assert.equal(paused.inFlight,'unknown');
 assert.match(paused.notice,/may still finish/);
 assert.deepEqual(await ok('pause',pauseArgs),paused);
 assert.equal(paused.revision,running.revision+1);
 assert.equal(paused.current.state,'Paused');
 assert.deepEqual((await ok('history',{id})).items,[]);
 const lost=await prove('resume',{id,version:paused.revision});
 await c.adopt(autonomousPolicy(),{paused:true});
 const rename={id,version:paused.revision,definition:{name:'Refused'}};
 assert.equal(errorCode(await call('resume',lost)),'agents_paused');
 assert.equal(errorCode(await call('update',rename)),'agents_paused');
 const liveRename={id:active[2].id,version:active[2].revision,definition:{name:'Still blocked'}};
 assert.equal(errorCode(await call('update',liveRename)),'agents_paused');
 await c.adopt(heldPolicy());
 const awaiting=await call('resume',lost);
 assert.equal(awaiting.decision.disposition,'approval');
 await c.adopt(autonomousPolicy(),{revoked:{agents:[],consents:[c.consent]}});
 assert.equal((await call('resume',lost)).status,401);
 assert.equal((await call('update',rename)).status,401);
 assert.equal((await call('update',liveRename)).status,401);
 assert.equal((await native('/api/v1/monitors/'+liveRename.id)).revision,liveRename.version);
 const denied=await c.decideApproval(awaiting);
 assert.equal(denied.status,200);
 assert.deepEqual([denied.body.approval.state,denied.body.approval.code],['refused','approval_authority_lost']);
 assert.equal((await native('/api/monitors/'+id+'/revisions'))[0].definition.enabled,false);
 assert.equal(outbound,0);
 console.log('PASS standing paused flow saves, policy review, pause, capacity, activation proof, restart and revocation');
},edge);

await withDrillInstallation(async({c,cookie,native,origin,stopBusiness})=>{
 await freshFactor({request:fetch,origin,cookie});
 const {id,revision}=await native('/api/monitors',definition('Held at Stop'));
 const tool='uptime.monitors.resume',args={id,version:revision};
 const proof=await native('/agents/native-proof',{agent_id:c.agentId,tool,arguments:args});
 await c.adopt(heldPolicy());
 const held=await c.tool(tool,{...args,proof_reference:proof.reference});
 assert.equal(held.decision.disposition,'approval');
 const heldPause=await c.tool('uptime.monitors.pause',args);
 assert.equal(heldPause.decision.disposition,'approval');
 await stopBusiness();
 assert.equal((await c.tool('uptime.monitors.update',{...args,definition:{name:'Stopped'}})).status,401);
 assert.equal((await c.decideApproval(heldPause)).body.approval.code,'sponsor_unavailable');
 assert.equal((await c.mcp('tools/list')).status,401);
 const decision=await c.decideApproval(held);
 assert.equal(decision.body.approval.state,'refused');
 assert.equal(decision.body.approval.code,'sponsor_unavailable');
 assert.equal((await native('/api/v1/monitors/'+id)).revision,revision);
 console.log('PASS Business Stop prevents pending flow activation and preserves native access');
},edge);

await withDrillInstallation(async({c,cookie,native,origin,db})=>{
 const {call,ok,prove}=monitorDoor(c,native);
 const login={...flow,steps:[...flow.steps,{kind:'fill',target:{label:'Account'},credentialRef:'synthetic-reference'}]};
 const sensitive={definition:{...definition('Login'),flow:login}};
 const refused=await call('create',sensitive);
 assert.equal(errorCode(refused),'native_proof_required');
 assert.ok(classes(refused).includes('security'));
 const local='http://127.0.0.1:15471/';
 const fixtures={teardown:[{name:'Remove fixture',method:'DELETE',url,effect:'destructive-write'}]};
 for(const input of [
  {...definition('Fixture'),flow:{...flow,fixtures}},
  {...definition('Private'),network:'private',privateGrantRef:'synthetic-grant'},
  {...definition('Local'),url:local,flow:{...flow,steps:[{kind:'goto',url:local}]}},
  {...definition('Slow notices'),slow:{mode:'consecutive',slots:2,thresholdMs:3000}},
  {name:'Request',url,enabled:false,request:{credentialRef:'synthetic-reference'}},
  {name:'Transaction',type:'api',url,enabled:false,api:{steps:[{name:'Read',url}]}},
  {name:'Mail',type:'mail',enabled:false,mail:{protocol:'smtp',host:'mail.example.test'}},
 ]){
  assert.equal(errorCode(await call('create',{definition:input})),'native_proof_required',input.name);
 }
 assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM monitors').first('n'),0);
 await freshFactor({request:fetch,origin,cookie});
 const plain=await ok('create',{definition:{name:'HTTP draft',url,enabled:false}});
 const changed=await ok('update',{id:plain.id,version:plain.revision,definition:{name:'HTTP revision'}});
 assert.equal(changed.enabled,false);
 const convert=await call('update',{id:plain.id,version:changed.revision,
  definition:{type:'flow',flow,intervalMs:300000,timeoutMs:20000,retries:0}});
 assert.equal(errorCode(convert),'native_proof_required','a change of monitor type is not an ordinary flow edit');
 assert.equal((await ok('read',{id:plain.id})).type,'http');
 const proved=await prove('create',sensitive);
 assert.equal(errorCode(await call('create',{...proved,definition:{...sensitive.definition,name:'Changed'}})),'native_proof_required');
 const saved=await call('create',proved);
 assert.equal(saved.result.isError,false);
 assert.equal(saved.result.structuredContent.definition.flow,undefined);
 const {id,revision:version}=saved.result.structuredContent;
 for(const patch of [{name:'Retain reference'},{flow},{enabled:false,flow}]){
  const answer=await call('update',{id,version,definition:patch});
  assert.equal(errorCode(answer),'native_proof_required');
  assert.ok(classes(answer).includes('security'));
 }
 assert.equal(errorCode(await call('pause',{id,version})),'native_proof_required');
 const remove={id,version,definition:{flow}};
 const exact=await prove('update',remove);
 await c.adopt(block('security'));
 assert.equal(errorCode(await call('update',exact)),'policy_blocked');
 assert.equal((await native('/api/monitors/'+id+'/revisions')).length,1);
 await c.adopt(autonomousPolicy());
 const clean=(await call('update',exact)).result.structuredContent;
 assert.equal(clean.enabled,false);
 const current={id,version:clean.revision};
 const add=await call('update',{...current,definition:{flow:login}});
 assert.equal(errorCode(add),'native_proof_required');
 assert.ok(classes(add).includes('security'));
 await native('/api/external-check',{url:'https://independent.example.org/'});
 await c.adopt(heldPolicy());
 const start=await prove('resume',current);
 const pending=await call('resume',start);
 assert.equal(pending.decision.disposition,'approval');
 const revised=await call('update',{...current,definition:{name:'New draft'}});
 assert.equal(revised.decision.disposition,'review');
 // Base compares the reviewed summary (including the original revision)
 // before execution. A direct stale call also hits the native version check.
 const stale=(await c.decideApproval(pending)).body.approval;
 assert.equal(stale.state,'refused');
 assert.equal(stale.code,'approval_evidence_changed');
 const latest={id,version:revised.result.structuredContent.revision};
 await c.adopt(autonomousPolicy());
 assert.equal(errorCode(await call('resume',start)),'revision_conflict');
 assert.equal(errorCode(await call('resume',{...start,...latest})),'native_proof_required');
 assert.equal(errorCode(await call('update',{...latest,definition:{enabled:true},proof_reference:start.proof_reference})),'native_proof_required');
 const revisions=await native('/api/monitors/'+id+'/revisions');
 assert.deepEqual(revisions.map(row=>row.definition.enabled),[false,false,false]);
 assert.equal(revisions[2].definition.flow.steps[1].kind,'fill');
 assert.equal(revisions[0].definition.flow.steps.length,1);
 const protectedCheck=await native('/api/monitors',{name:'Protected',url,request:{credentialRef:'synthetic-reference'}});
 const label={id:protectedCheck.id,version:protectedCheck.revision,definition:{name:'Renamed'}};
 await c.adopt(block('security'));
 assert.equal(errorCode(await call('update',label)),'policy_blocked');
 await c.adopt(autonomousPolicy());
 for(const definition of [{name:'Mixed',request:{credentialRef:'another-reference'}},{name:'Mixed',url:url+'new'}]){
  const mixed=await call('update',{...label,definition});
  assert.deepEqual(classes(mixed),['external','live','security']);
  assert.equal(errorCode(mixed),'native_proof_required');
 }
 const only=await call('update',label);
 assert.deepEqual(classes(only),['live','security']);
 assert.equal(only.result.isError,false);
 assert.equal(only.result.structuredContent.definition.request,undefined);
 const [renamed,prior]=await native('/api/monitors/'+label.id+'/revisions');
 assert.deepEqual(renamed.definition,{...prior.definition,name:'Renamed'});
 await noWork(db);
 console.log('PASS saved and proposed credential controls, exact personal proof and stale activation refusal');
},edge);

await withDrillInstallation(heartbeatRename,edge);
assert.equal(outbound,0);
