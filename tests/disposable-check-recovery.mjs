import assert from 'node:assert/strict';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

export async function isolateRoute(ok,id){
 const inherited=await ok('routes.read',{id});
 assert.equal(inherited.effective.scope,'installation');assert.equal(inherited.readyCount,1);
 // The agent reads in which hours nobody would be told: before it saves, and for a route that exists already.
 const everyone=inherited.recipients.filter(r=>r.eligible).map(r=>r.id),office={scope:'monitor',mode:'selected',destinationIds:everyone,quietHours:{timeZone:'UTC',start:'22:00',end:'06:30'},expectedRevision:inherited.policies.find(p=>p.scope==='monitor').revision};
 assert.equal((await ok('monitors.read',{id})).unheard,null);
 const nights=await ok('routes.preview',{id,route:office});assert.deepEqual(nights.unheard.hours,['every day 22:00–06:30']);
 await ok('routes.update',{id,route:office,digest:nights.digest});
 assert.match((await ok('monitors.list')).items.find(m=>m.id===id).unheard.text,/^Nobody would be told of an outage confirmed in these hours: every day 22:00–06:30 \(UTC\)\./);
 const route={scope:'monitor',mode:'selected',destinationIds:[],teamIds:[],quietHours:null,fallback:{destinationIds:[],deadlineSeconds:120},expectedRevision:office.expectedRevision+1};
 const preview=await ok('routes.preview',{id,route});
 assert.deepEqual(preview.affected.map(row=>[row.id,row.readyCount,row.selectedIds]),[[id,0,[]]]);
 await ok('routes.update',{id,route,digest:preview.digest});
 const isolated=await ok('routes.read',{id});
 assert.equal(isolated.effective.scope,'monitor');assert.equal(isolated.effective.mode,'selected');
 assert.deepEqual(isolated.effective.destinationIds,[]);assert.deepEqual(isolated.effective.teamIds,[]);
 assert.deepEqual(isolated.fallback,[]);assert.equal(isolated.readyCount,0);assert.equal(isolated.unheard.always,true);
}

async function checkHistory(ok,id,statuses){
 const {items}=await ok('monitors.history',{id});
 const observed=items.filter(slot=>slot.observation);
 assert.ok(observed.every(slot=>!slot.manual));
 assert.deepEqual(observed.map(slot=>slot.observation.status),statuses);
 return observed;
}

function transitionKinds(incident){
 return incident.timeline.filter(row=>['confirmation','recovery'].includes(row.kind)).map(row=>row.kind);
}

export async function observeFailure(ok,target,id){
 await target.check(id,503);
 assert.equal((await ok('monitors.read',{id})).current.state,'Failing');
 await checkHistory(ok,id,[503]);
 const {incidents}=await ok('reports.read',{id,period:'24h'});
 assert.equal(incidents.length,1);
 const incident=await ok('incidents.read',{id:incidents[0].id});
 assert.equal(incident.monitorId,id);assert.equal(incident.machineState,'open');
 assert.equal(incident.endedAt,null);assert.deepEqual(transitionKinds(incident),['confirmation']);
 return incident;
}

export async function observeRecovery(ok,target,id,opened){
 await target.check(id,200);
 const [pass,failure]=await checkHistory(ok,id,[200,503]);
 assert.notEqual(pass.id,failure.id);assert.ok(pass.due_at>failure.due_at);
 assert.equal((await ok('monitors.read',{id})).current.state,'Healthy');
 const incident=await ok('incidents.read',{id:opened.id});
 assert.equal(incident.machineState,'recovered');assert.equal(incident.stopReason,'recovery');
 assert.equal(incident.startedAt,opened.startedAt);assert.ok(incident.endedAt>opened.startedAt);
 assert.deepEqual(transitionKinds(incident),['confirmation','recovery']);
}

// Leave the target failing throughout this independent control. Its receipt
// counts two events: the trigger, and the closing that the pause wrote.
export async function removeWhileFailing(ok,invoke,target){
 const monitor=await ok('monitors.create',{lifecycle:'creator_managed',definition:{...target.definition,name:'Unrecovered control'}});
 const {id}=monitor;
 await isolateRoute(ok,id);
 const running=await ok('monitors.resume',{id,version:monitor.revision});
 const open=await observeFailure(ok,target,id);
 assert.equal(errorCode(await invoke('monitors.dispose',{id,version:running.revision})),'pause_required');
 const paused=await ok('monitors.pause',{id,version:running.revision});
 assert.equal((await ok('monitors.read',{id})).current.state,'Paused');
 const incident=await ok('incidents.read',{id:open.id});
 // The pause ends the incident with that reason. It is no recovery: nothing passed.
 assert.equal(incident.machineState,'closed');assert.equal(incident.stopReason,'monitor_paused');assert.ok(incident.endedAt>=open.startedAt);
 const listed=(await ok('incidents.list',{monitorId:id,from:open.startedAt-1})).items.find(item=>item.id===open.id);
 assert.equal(listed.closedReason,'monitor_paused');assert.equal(listed.recoveryId,null);
 assert.ok(!(await ok('incidents.list')).items.some(item=>item.id===open.id),'a closed incident is not open now');
 assert.deepEqual(transitionKinds(incident),['confirmation']);await checkHistory(ok,id,[503]);
 const removed=await ok('monitors.dispose',{id,version:paused.revision});
 assert.equal(removed.removed,true);
 assert.equal(errorCode(await invoke('monitors.read',{id})),'not_found');
 assert.equal(errorCode(await invoke('incidents.read',{id:open.id})),'not_found');
 assert.ok(!(await ok('monitors.list')).items.some(item=>item.id===id));
 console.log('PASS pausing while failing closes the incident as paused, never as recovered; disposal removes the monitor and incident');
 return removed;
}
