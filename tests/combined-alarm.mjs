// MONITOR-ALARM: "at least N failed scheduled runs in EACH of M consecutive periods", through the product's own policy fold (the same
// projection the Worker runs over stored slots and observations) and then through the Worker with real signed runner results.
// One scheduled run is one outcome however many probes, attempts or steps it had; manual checks, slow passes and missing evidence are
// never failures; recovery is the ordinary complete healthy runs; a monitor with no alarm keeps consecutive-run confirmation.
import assert from 'node:assert/strict';
import {validateDefinition} from '../src/domain/policy.mjs';
import {foldAttempts} from '../src/domain/attempt-projection.ts';
import {alarmWindows,validateAlarm} from '../src/domain/alarm.mjs';
import {fixture} from './resilience/support.mjs';

// ---- The rule over stored scheduled runs --------------------------------------------------------------------------------------------
const T0=5_666_667*300_000,STEP=120_000; // on a 300 s clock boundary: run i is in period floor(i * 0.4)
const alarm={failures:2,periods:3,periodMs:300_000};
const definition=(extra={})=>validateDefinition({name:'Sign-in journey',url:'https://example.com/',intervalMs:STEP,alarm,recoverSlots:2,retries:0,...extra},[]);
// Each character is one scheduled run, 120 s apart: F fails, H passes, U leaves no evidence (the run's part never arrived).
function fold(pattern,def=definition(),{probes=def.probes,attempts=1,manualFailures=''}={}){
 const slots=[],observations=[];
 [...pattern].forEach((code,i)=>{
  const id=`s${i}`,due=T0+i*STEP;slots.push({id,due_at:due,manual:0});
  if(code==='U')return;
  for(const probe of probes)for(let attempt=0;attempt<attempts;attempt++){
   const failed=code==='F';
   observations.push({slot_id:id,evidence:{id:`${id}-${probe}-${attempt}`,probe,attempt,outcome:failed?'target_failure':'pass',startedAt:due+500,completedAt:due+1500+(code==='S'?80000:0),durationMs:code==='S'?80000:1000,status:failed?503:200,checks:[]}});
  }
 });
 // A manual check is its own slot; it is never folded, however it ended.
 for(const [i] of [...manualFailures].entries()){slots.push({id:`m${i}`,due_at:T0+i*STEP+1000,manual:1});observations.push({slot_id:`m${i}`,evidence:{id:`m${i}`,probe:def.probes[0],attempt:0,outcome:'target_failure',startedAt:T0,completedAt:T0+i*STEP+2000,durationMs:1000,status:503,checks:[]}})}
 return foldAttempts(def,slots,observations).state;
}
const settled=(pattern,...rest)=>{const s=fold(pattern,...rest);return [s.targetState,s.alarmWindows?.counts]};

// The configuration is validated where every door shares it.
assert.deepEqual(definition().alarm,alarm);assert.equal(definition().confirmSlots,1,'the alarm replaces consecutive-run confirmation');
assert.throws(()=>validateAlarm({failures:4,periods:3,periodMs:300000},STEP),/holds at most 3 runs.*4 failures in it can never happen/);
assert.throws(()=>definition({confirmSlots:3}),/in place of confirmSlots/);assert.throws(()=>validateAlarm({failures:0,periods:3,periodMs:300000},STEP),/failures is 1 to 10/);assert.throws(()=>validateAlarm({failures:2,periods:7,periodMs:300000},STEP),/periods is 1 to 6/);
// A rule the 96-run record cannot hold is refused, never saved to miss an outage: 3 x 300 s every 5 s is 180 runs, 3 x 3600 s every 60 s too.
assert.throws(()=>validateAlarm({failures:2,periods:3,periodMs:300000},5000),/more than the 96 runs the alarm can keep, so it could never fire/);
assert.throws(()=>validateAlarm({failures:1,periods:3,periodMs:3600000},60000),/could never fire/);
assert.throws(()=>validateDefinition({name:'Fast',url:'https://example.com/',intervalMs:5000,alarm},[]),/could never fire/);
assert.deepEqual(validateAlarm({failures:1,periods:6,periodMs:3600000},3600000),{failures:1,periods:6,periodMs:3600000},'six hourly periods on an hourly monitor fit');
assert.throws(()=>validateAlarm({failures:2,periods:3,periodMs:300000,extra:1},STEP),/failures, periods and periodMs/);

// Boundaries: periods are clock-aligned, [k * P, (k + 1) * P), the three ending at the newest run's period. 2/2/2 alarms, 1/2/0 does not.
const P=300_000,B=n=>n*P+1000,aligned=(...perPeriod)=>perPeriod.flatMap((n,k)=>Array.from({length:n},(_,i)=>[B(k)+i*1000,'F']));
assert.deepEqual(alarmWindows(alarm,aligned(2,2,2),B(2)+1000),{counts:[2,2,2],met:true},'two failed runs in each of three consecutive periods');
assert.deepEqual(alarmWindows(alarm,aligned(0,2,1),B(2)),{counts:[1,2,0],met:false},'one, two and none is not an alarm');
assert.equal(alarmWindows(alarm,aligned(2,2,2,0),B(3)).met,false,'a fourth, quiet period moves the window past the oldest failures');
assert.deepEqual(alarmWindows(alarm,[[299_999,'F'],[300_000,'F']],300_000).counts.slice(0,2),[1,1],'the last millisecond of a period belongs to it, the first of the next to the next');
assert.deepEqual(alarmWindows(alarm,[[300_000,'F'],[599_999,'F']],599_999).counts.slice(0,2),[2,0],'a period holds all of [kP, (k+1)P)');
// The same through the fold, 120 s apart from a clock boundary (the two cases SD 21691 reproduced): aligned 2/2/2 fires, aligned 1/2/3/1 never does.
const everFailing=pattern=>[...pattern].some((_,i)=>fold(pattern.slice(0,i+1))?.targetState==='Failing');
assert.deepEqual(settled('HFFFFFF'),['Failing',[2,2,2]],'HFFFFFFHHHH: failing runs 1 to 6 are 2, 2 and 2 in aligned periods');assert.ok(everFailing('HFFFFFFHHHH'));
assert.equal(everFailing('HHFFFFFFFHHHH'),false,'HHFFFFFFFHHHH is 1, 2, 3 and 1 in aligned periods, never two in each of three');
assert.deepEqual(settled('FFFFFF'),['Degraded',[1,2,3]],'six failing runs from the boundary are 3, 2 and 1 aligned');
assert.deepEqual(settled('FFFFFFF'),['Failing',[2,2,3]]);
// An open incident stays failing through the first failing run of a fresh period, whose own count has just begun.
assert.deepEqual(settled('HFFFFFFFF'),['Failing',[1,3,2]],'the eighth run opens a fresh period with one failure and the incident stays Failing');
// Qualifying: a longer outage, and an outage that began with a pass.
assert.equal(settled('FFFFFFFFFF')[0],'Failing');assert.equal(settled('HFFFFFFFF')[0],'Failing');
// Non-qualifying: half the runs fail, but never two in each of three periods.
assert.equal(settled('FHFHFHFHFHFHFHF')[0],'Degraded','alternating failures never reach two in every period');
assert.equal(settled('FFHHHFFHHHFFHHH')[0],'Healthy');
// Missing coverage: a run with no evidence is neither a failure nor a pass.
assert.notEqual(settled('FUFUFUFUFUFUFUF')[0],'Failing','missing runs do not make an outage');
assert.deepEqual(settled('FFFFUUF'),['Degraded',[1,1,3]],'runs that left no evidence are not counted, so the outage is not yet an alarm');
assert.equal(settled('FFFFFUFF')[0],'Failing','one missing run among enough failures does not hide them');
// Each scheduled run counts once, across probes and retries: the same seven-run outage seen by two probes with two attempts each.
{
 const two=definition({probes:['local-a','local-b'],retries:1,failureQuorum:2});
 assert.deepEqual(settled('FFFFFF',two,{attempts:2}),['Degraded',[1,2,3]],'twelve failed probe attempts per three runs are still three runs');
 assert.equal(settled('FFFFFFF',two,{attempts:2})[0],'Failing');
}
// Manual checks and slow passes are never failures.
assert.deepEqual(settled('FFFFFF',definition(),{manualFailures:'FFFFFF'}),['Degraded',[1,2,3]],'six failing manual checks change nothing');
assert.equal(settled('SSSSSSS')[0],'Healthy','a pass that took 80 s is a pass, not a failure');
// Recovery is the existing documented rule: complete healthy scheduled runs, never missing ones.
assert.notEqual(settled('FFFFFFFH')[0],'Healthy');assert.equal(settled('FFFFFFFH')[0],'Recovering');
assert.equal(settled('FFFFFFFHH')[0],'Healthy');assert.notEqual(settled('FFFFFFFHUH')[0],'Healthy','a missing run in between breaks the recovery streak');
assert.equal(fold('FFFFFFFHH').confirmedFailure,false);
// A monitor without an alarm keeps its consecutive-run confirmation.
{
 const plain=validateDefinition({name:'Plain',url:'https://example.com/',intervalMs:STEP,confirmSlots:2,recoverSlots:2,retries:0},[]);
 assert.equal(plain.alarm,undefined);assert.equal(settled('FF',plain)[0],'Failing');assert.equal(settled('FHF',plain)[0],'Degraded');
}

// ---- The same rule through the Worker, with real signed runner results, in real time -----------------------------------------------------
// Periods of 6 s, two failures in each of two periods, so the journey takes seconds. Two network vantages agree on every failure.
const f=await fixture();
try{
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const ok=async(path,options)=>{const r=await f.request(path,options);assert.ok(r.status>=200&&r.status<300,`${path}: ${r.status} ${JSON.stringify(r.data)}`);return r.data};
 const created=await f.monitor({name:'Alarmed monitor',alarm:{failures:2,periods:2,periodMs:6000},recoverSlots:2,retries:0});
 assert.deepEqual(created.definition.alarm,{failures:2,periods:2,periodMs:6000});
 const id=created.id,alerts=async kind=>(await f.request('/api/overview')).data.alerts.filter(a=>a.monitor_id===id&&a.kind===kind).length;
 const due=()=>f.DB.prepare('UPDATE monitors SET next_due=? WHERE id=?').bind(Date.now()-1,id).run();
 // One scheduled run of both vantages. `only` leaves the other vantage's part missing.
 const slot=async(runners=[f.first,f.second])=>{await due();for(const runner of runners){const task=await f.claim(runner);assert.ok(task,'a scheduled run was claimed');assert.equal((await f.submit(runner,task,[await f.evidence(task)])).status,200)}};
 const manual=async runners=>{assert.equal((await f.request(`/api/monitors/${id}/run`,{body:{}})).status,200);for(const runner of runners){const task=await f.claim(runner);assert.ok(task,'the manual check was claimed');assert.equal((await f.submit(runner,task,[await f.evidence(task)])).status,200)}};

 // Sparse failures: every run fails, but runs are 7 s apart (a runner that keeps falling behind), so no period holds two.
 f.modes.target=503;
 await slot();await wait(7000);await slot();
 await manual([f.first,f.second]);
 await wait(7000);await slot();
 {
  const state=await f.state(id);assert.equal(state.targetState,'Degraded');assert.equal(state.alarmWindows.met,false);assert.ok(state.alarmWindows.counts.every(n=>n<2));
  assert.match(state.reason,/combined alarm not met, failed scheduled runs per clock-aligned 6 s period \(newest first\)/);assert.equal(await alerts('trigger'),0,'failing runs too far apart raise no alarm, and the manual check added nothing');
 }
 // Dense failures: runs 1.5 s apart. One run is missing a vantage's part; it counts as neither failure nor pass.
 // Periods are clock-aligned, so run until the alarm is met (a few runs after two periods hold two each).
 for(let run=0;run<40;run++){await slot(run===1?[f.first]:undefined);if((await f.state(id)).targetState==='Failing')break;await wait(1400)}
 {
  const state=await f.state(id);assert.equal(state.targetState,'Failing');assert.equal(state.alarmWindows.met,true);assert.ok(state.alarmWindows.counts.every(n=>n>=2));
  assert.match(state.reason,/combined alarm met/);assert.equal(await alerts('trigger'),1,'one incident, one alert');
 }
 // The outage goes on: still one incident.
 await slot();await wait(1200);await slot();assert.equal((await f.state(id)).targetState,'Failing');assert.equal(await alerts('trigger'),1);
 // A manual pass does not recover it, and a slow pass is still a pass: two healthy scheduled runs do.
 f.modes.target=200;await manual([f.first,f.second]);
 {const state=await f.state(id);assert.equal(state.targetState,'Failing','a manual check cannot recover an incident');assert.equal(await alerts('recovery'),0)}
 f.modes.delayMs=1200;
 await slot();assert.equal((await f.state(id)).targetState,'Recovering');assert.equal(await alerts('recovery'),0);
 await wait(700);await slot();
 {const state=await f.state(id);assert.equal(state.targetState,'Healthy');assert.equal(await alerts('recovery'),1,'one recovery');assert.equal(await alerts('trigger'),1)}
 // The configuration reads back through the owner API as saved.
 assert.deepEqual((await ok('/api/overview')).monitors.find(m=>m.id===id).definition.alarm,{failures:2,periods:2,periodMs:6000});
 const refused=await f.request('/api/monitors',{body:{...created.definition,name:'Impossible alarm',alarm:{failures:3,periods:2,periodMs:6000}}});assert.equal(refused.status,400);assert.match(refused.data.error,/can never happen/);
 console.log('MONITOR-ALARM journey passed: boundaries, qualifying and non-qualifying runs, missing coverage, once-per-run counting, manual and slow runs never failures, one incident and one recovery through the Worker');
}finally{await f.close()}
