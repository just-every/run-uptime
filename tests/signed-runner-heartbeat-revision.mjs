import assert from 'node:assert/strict';

// Exercise settings revisions independently of the token-rotation door.
export async function proveHeartbeatRevisionIsolation({api,runner,db,advance}){
 const created=await api('/api/monitors',{name:'Revision-scoped backup',type:'heartbeat',heartbeat:{maxAgeMs:60000},canaryUrl:'https://canary.runner-target.test/canary',intervalMs:5000,timeoutMs:2000,retries:0,confirmSlots:1,recoverSlots:1});
 assert.equal(created.status,201);const id=created.data.id,path=`/api/heartbeats/${id}`;
 const read=async()=>{const result=await api('/api/overview');assert.equal(result.status,200);return result.data.monitors.find(m=>m.id===id)};
 const history=async()=>{const result=await api(`/api/monitors/${id}/history`);assert.equal(result.status,200);return result.data};
 const records=async()=>({
  runs:(await api(`/api/monitors/${id}/heartbeat-runs`)).data.runs,
  history:await history(),
  monitor:await db.prepare('SELECT * FROM monitors WHERE id=?').bind(id).first(),
  authority:(await db.prepare('SELECT * FROM heartbeat_authority WHERE monitor_id=?').bind(id).all()).results,
  claims:(await db.prepare('SELECT c.* FROM heartbeat_claims c JOIN slots s ON s.id=c.slot_id WHERE s.monitor_id=? ORDER BY c.slot_id').bind(id).all()).results,
  limits:(await db.prepare('SELECT * FROM heartbeat_limits WHERE monitor_id=?').bind(id).all()).results,
  alerts:(await api('/api/overview')).data.alerts.filter(a=>a.monitor_id===id),
 });
 const issued=await api(`/api/monitors/${id}/heartbeat-key`,{});assert.equal(issued.status,200);
 const headers=sequence=>({authorization:`Bearer ${issued.data.token}`,'x-heartbeat-sequence':String(sequence)});
 const accepted=await api(path+'/success',{},headers(1));assert.equal(accepted.status,200);assert.equal(accepted.data.revision,issued.data.revision);
 assert.equal((await read()).state.state,'Unknown','receipt ingress alone cannot establish Healthy');
 await runner();assert.equal((await read()).state.state,'Healthy');
 const original=await records();assert.equal(original.runs.length,1);assert.equal(original.history.length,1);
 assert.ok(original.history[0].observations.every(o=>o.outcome==='pass'&&o.heartbeatJob.receivedAt===accepted.data.receivedAt));

 const changed=await api(`/api/monitors/${id}/heartbeat-settings`,{maxAgeMs:60000,graceMs:10000});assert.equal(changed.status,200);
 assert.equal(changed.data.revision,issued.data.revision+1,'settings create the next revision without issuing a token');
 assert.equal(changed.data.definition.heartbeat.graceMs,10000);
 assert.equal((await read()).state.state,'Unknown','earlier passing history cannot establish current health');
 const before=await records();assert.deepEqual(before.runs,original.runs);assert.deepEqual(before.history,original.history);
 // The job goes on calling the address it has. Neither form of its authority ends with the settings, and nothing sent before counts again.
 assert.equal((await api(path+'/success',{},headers(1))).status,400,'a sequence used before the change stays used');
 for(const attempt of [()=>api(path+'/success',{},headers(2)),()=>api(issued.data.capabilityPath+'/success',undefined,{},'GET')]){
  const kept=await attempt();assert.equal(kept.status,200);assert.equal(kept.data.revision,changed.data.revision);
  assert.equal((await read()).state.state,'Unknown','a call alone still cannot establish Healthy');
 }
 advance((await read()).nextDue);await runner();assert.equal((await read()).state.state,'Healthy');
 const pending=await history();

 const fresh=await api(`/api/monitors/${id}/heartbeat-key`,{});assert.equal(fresh.status,200);assert.equal(fresh.data.revision,changed.data.revision+1);
 const newlyAuthorized=await records();
 for(const refused of [await api(path+'/success',{},headers(9)),await api(issued.data.capabilityPath+'/success',undefined,{},'GET')]){assert.equal(refused.status,400,'a replaced key ends both forms');assert.match(refused.data.error,/Heartbeat authorization required/)}
 assert.deepEqual(await records(),newlyAuthorized,'retired authority cannot alter the newly authorized revision');
 // A new key does not start the wait again: the deadline counts from the last call under the old one, which proves nothing for the new one.
 advance((await read()).nextDue);await runner();
 const waiting=(await history()).filter(slot=>slot.revision===fresh.data.revision);assert.equal(waiting.length,1);assert.equal(waiting[0].status,'complete');assert.equal(waiting[0].manual,0);
 assert.ok(waiting[0].observations.length>0);
 for(const observation of waiting[0].observations){
  assert.equal(observation.outcome,'runner_error','no inherited receipt can produce a passing snapshot');
  assert.equal(observation.heartbeatJob.baselineAt,Math.max(...newlyAuthorized.runs.map(run=>run.receivedAt)),'the deadline that was already running goes on');
  assert.equal(observation.heartbeatJob.receivedAt,null);assert.equal(observation.heartbeatJob.startedAt,null);assert.equal(observation.heartbeatJob.failure,null);
 }
 assert.equal((await read()).state.state,'Unknown');
 const receipt=await api(path+'/success',{},{authorization:`Bearer ${fresh.data.token}`,'x-heartbeat-sequence':'1'});
 assert.equal(receipt.status,200);assert.equal(receipt.data.revision,fresh.data.revision);
 assert.equal((await read()).state.state,'Unknown','new current-revision receipt still needs signed evaluation');
 advance((await read()).nextDue);await runner();assert.equal((await read()).state.state,'Healthy');
 const completed=await history(),passing=completed.filter(slot=>slot.revision===fresh.data.revision&&slot.id!==waiting[0].id);
 assert.equal(passing.length,1);assert.equal(passing[0].status,'complete');assert.equal(passing[0].manual,0);
 assert.ok(passing[0].observations.length>0);
 for(const observation of passing[0].observations){assert.equal(observation.outcome,'pass');assert.equal(observation.heartbeatJob.receivedAt,receipt.data.receivedAt)}
 for(const slot of [...pending,...waiting])assert.deepEqual(completed.find(row=>row.id===slot.id),slot,'earlier scheduled evidence remains immutable');
 const final=await records(),runs=final.runs;assert.equal(runs.length,4);assert.ok(runs.some(run=>run.revision===issued.data.revision));assert.ok(runs.some(run=>run.revision===fresh.data.revision));
 assert.equal(final.authority.length,1);assert.equal(final.authority[0].revision,fresh.data.revision);assert.equal(final.authority[0].last_sequence,1);assert.equal(final.authority[0].received_at,receipt.data.receivedAt);
 assert.ok(!JSON.stringify(final.authority).includes(fresh.data.token)&&!JSON.stringify(final.authority).includes(fresh.data.urlToken),'receipt authority stores no plaintext credential');
 const monitor=await read();assert.equal((await api(`/api/monitors/${id}`,{...monitor.definition,enabled:false},{},'PATCH')).status,200);
 console.log('HEARTBEAT-001 revisions passed: saving job settings keeps the key and the URL, a used sequence stays used, a replaced key ends both without starting the wait again, and only a scheduled signed evaluation establishes Healthy.');
}
