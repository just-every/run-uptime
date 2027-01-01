import {ago,duration,escape,tip} from './console-format.js';
import {checkedFrom,hostOf,quoted,responseTime,statusText} from './monitor-rules.js';
import {checkResultSummary} from './monitor-timeline.js';
import {workerJudges} from './heartbeat-rules.js';
// What a monitor's page says about itself in one plain sentence, and what a finished check says. The engine's own
// explanation stays in Full check details; a failure is said in the page's own words for each kind of rule.
export const joinNames=names=>names.length<3?names.join(' and '):`${names.slice(0,-1).join(', ')} and ${names.at(-1)}`;
// History can include a result newer than the overview. Keep its clock without calling it zero seconds old.
export const checkAge=(at,now)=>at>now?'After overview':ago(at,now);
export const clock=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
// When a running maintenance ends, or when an open incident or Slow notice began: its time, with the weekday and date too
// when that is a day or more from now ("Mon, Oct 26, 11:17 AM"). now is the overview's server time.
export const dayClock=(t,now)=>Math.abs(t-now)<86400000?clock(t):new Date(t).toLocaleString([],{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
// The newest attempt of each location in a slot.
export function latestAttempts(slot){
 const latest=new Map();
 for(const o of Array.isArray(slot?.observations)?slot.observations:[]){const previous=latest.get(o.probe);if(!previous||o.attempt>previous.attempt)latest.set(o.probe,o)}
 return [...latest.values()];
}
// What a JSON rule found, from its evidence: missing, the value it read, or why it could not read one; null when the
// evidence does not say (src/domain/http-assertions/json.mjs words it "actual …; expected …").
export const jsonActual=reason=>/: actual (.+); expected /.exec(reason??'')?.[1]??null;
// Why an attempt failed before any rule was judged, from the category its runner reported.
const BEFORE_RULES={timeout:'timed out',connection:'could not connect',transport:'could not connect',network:'could not connect',unresolved:'has no address',dns:'has no address',tls:'failed its TLS handshake',redirect:'redirected away',method:'refused the request method'};
// One location's failed attempt in plain words: what failed and what the rule expected.
function failedWhat(o,definition){
 const a=definition?.assertions??{},check=o.checks?.find(c=>!c.pass);
 switch(check?.assertion){
  case 'status':return o.status?`returns ${o.status} (expected ${statusText(a.status??200)})`:'returns no status';
  case 'body':return `does not contain ${quoted(a.bodyIncludes??'')}`;
  case 'body-absent':return `contains ${quoted(a.bodyExcludes??'')}`;
  case 'body-regex':return `does not match /${a.bodyRegex?.pattern??''}/`;
  case 'header':return `header ${a.header?.name??''} is not ${quoted(a.header?.equals??'')}`;
  case 'json':{const actual=jsonActual(check.reason),expected=a.json?JSON.stringify(a.json.equals):'';return actual==='invalid JSON'?'returns no JSON':`${a.json?.path??'the JSON value'} is ${actual??'different'}${expected?` (expected ${expected})`:''}`}
  case 'latency':return `took ${duration(o.durationMs)} (limit ${responseTime(a.latencyMs)})`;
  default:return BEFORE_RULES[check?.assertion]??'did not pass';
 }
}
// Why a slot failed: every location that failed it, grouped by what it found, as [{what, locations}] (empty when nothing
// failed), so a sentence names them all: "returns 503 (expected 200) from Brisbane and Sydney".
export function failureOf(slot,name){
 const groups=new Map();
 for(const o of latestAttempts(slot).filter(o=>o.outcome==='target_failure')){
  const what=failedWhat(o,slot.definition),group=groups.get(what)??[];
  if(!group.includes(name(o.probe)))group.push(name(o.probe));groups.set(what,group);
 }
 return [...groups].map(([what,locations])=>({what,locations}));
}
const failureText=groups=>groups.map(g=>`${g.what} from ${joinNames(g.locations)}`).join('; ');
// "Passed in 120 ms from Brisbane and Back office", "Failed: returns 404 (expected 200) from Brisbane".
export function checkOutcome(slot,name){
 const attempts=latestAttempts(slot),where=joinNames([...new Set(attempts.map(o=>name(o.probe)))]);
 const summary=checkResultSummary(slot);
 if(summary.state==='passed')return `Passed in ${duration(Math.max(...attempts.map(o=>o.durationMs??0)))} from ${where}`;
 if(summary.comparison)return `${summary.label} · Target passed from ${where} · ${summary.comparison}`;
 const failure=failureOf(slot,name);
 return failure.length?`Failed: ${failureText(failure)}`:`Couldn’t run from ${where||'any location'}`;
}
// Waits for a queued manual check to finish, up to `limit` ms; null when it has not.
export async function waitForCheck({api,id,slotId,name,limit=20000}){
 const end=Date.now()+limit;
 while(Date.now()<end){
  await new Promise(resolve=>setTimeout(resolve,1500));
  try{const slot=(await api(`/api/monitors/${encodeURIComponent(id)}/history`)).find(s=>s.id===slotId);if(slot?.status==='complete')return checkOutcome(slot,name)}catch{}
 }
 return null;
}
// An external check failing alongside the target limits what this check can
// confirm. It says nothing about earlier incidents or alert delivery.
function withoutExternal(m,seen,where){
 const failed=latestAttempts(seen.newest).filter(o=>o.outcome!=='pass');
 if(m.definition.type==='heartbeat'||!failed.length||!failed.every(o=>o.canary&&o.canary.outcome!=='pass'))return null;
 const host=m.externalCheck?.url?hostOf(m.externalCheck.url):'the external check';
 return `Checks fail, but ${host} does not load from ${where} either. These results alone can’t confirm an outage. If ${host} is blocked there, choose another External check in Settings › General.`;
}
// The status sentence. `seen` is what the page's own reads found: the newest failed scheduled check's failures and the open
// incident's start. A running maintenance ends at the monitor read's maintenanceEndsAt: the latest end of its running windows
// (a weekly one's running occurrence) and its quick window, from the definition (src/domain/planned-maintenance.mjs).
export function statusLine(m,{readUnavailable,data,seen={}}){
 const d=m.definition,state=m.state,runners=data.runner.runners??[],where=joinNames(checkedFrom(d,runners))||'your locations',now=Number.isSafeInteger(data.now)?data.now:Date.now();
 const last=m.availability?.lastCheckAt,checked=Number.isSafeInteger(last)&&last<=now?last:null;
 if(readUnavailable)return 'Couldn’t refresh. Showing the last result.';
 if(d.enabled&&d.type==='heartbeat'&&data.runner.hosted&&!data.runner.privateRunnerReady&&!workerJudges(d))return 'No private runner is in contact, so receipts are not read yet. Start the command in the Heartbeat section.';
 if(m.setup)return m.setup;
 if(!d.enabled)return 'Paused. Nothing is checked until you resume.';
 const stopped=checkerWarning(m);if(stopped)return stopped;
 switch(state.state){
  case 'Healthy':return checked?`Up · checked from ${where} ${ago(checked,now)}`:`Up · waiting for the next check from ${where}`;
  case 'Failing':return `Down${seen.since?` since ${dayClock(seen.since,now)}`:''}: ${seen.failure?.length?failureText(seen.failure):'the latest checks did not pass'}`;
  case 'Degraded':
   if(seen.since)return 'Some checks failed. The incident is still open.';
   if(seen.incidents===null)return 'Some checks failed. Incident history is unavailable.';
   return withoutExternal(m,seen,where)??'Some checks failed. Waiting to confirm.';
  case 'Recovering':return `Passing again. Confirming recovery (${Math.min(state.recoveryStreak??0,d.recoverSlots)} of ${d.recoverSlots} checks).`;
  case 'Maintenance':return `In maintenance${m.maintenanceEndsAt>now?` until ${dayClock(m.maintenanceEndsAt,now)}`:''}`;
  case 'Unknown':return d.type==='heartbeat'?'Waiting for the job’s check-in. Uptime calls the job down if none arrives by its deadline.':checked?`Last checked ${ago(checked,now)} · not enough recent results to tell if it’s up or down · passing rates use only observed time.`:`Waiting for the first check from ${where}.`;
  default:return 'Status unavailable.';
 }
}
// Uptime's own schedule (src/domain/scheduled-run.server.ts): what does not work and since when, in one sentence, or '' while all
// is well. A failing check of one monitor is said on that monitor's page (`id`) and on the list.
export function scheduleWarning(data,id){
 const s=data.runner.schedule,now=Number.isSafeInteger(data.now)?data.now:Date.now(),at=t=>dayClock(t,now);
 if(s?.state==='stopped')return `Uptime has no record of a scheduled run since ${at(s.lastRunAt)}. Checks and alerts may have stopped. Failed database writes can also hide results and deliveries.${s.resumesBy>now?` It was just updated and can take until ${at(s.resumesBy)} to start again.`:''}`;
 const failing=(s?.failing??[]).filter(row=>id===undefined||row.monitorId===undefined||row.monitorId===id);if(!failing.length)return '';
 return `Part of Uptime is not working: ${failing.map(row=>`${row.name} (since ${at(row.since)})`).join('; ')}.${s.lastCompleteRunAt?` Everything last worked at ${at(s.lastCompleteRunAt)}.`:''}`;
}
// The current checker warning is separate from historical target observations. A check still to be set up (`setup`, from
// src/domain/check-setup.server.ts) says so instead: nothing of it has stopped.
export const missingCheckers=m=>m.definition.enabled&&!m.setup?(m.checking?.missing??[]):[];
// A location pinned to a region (PROBE-001) is not checking from it when its binding does not verify now; the verdict says why. A
// region the hosted Worker checks itself says why its last result was refused (the data center it measured).
const regionMissing=r=>['refused','unavailable'].includes(r.reason)?`${r.regionLabel}: ${String(r.detail??'').replace(/\.$/,'')}`:`${r.regionLabel}: ${r.name} is not verified (${String(r.detail??'').replace(/\.$/,'')})`;
export function checkerWarning(m){
 const missing=missingCheckers(m);if(!missing.length)return '';
 if(missing.some(r=>r.region))return `${joinNames(missing.map(r=>r.region?regionMissing(r):`${r.name} has stopped checking`))}. ${m.checking.reporting?'Other regions are still checking.':'Current health is unknown.'} A region with no evidence is never counted Healthy.`;
 const places=joinNames(missing.map(r=>`${r.name}${r.thisComputer?' (this computer)':''}`));
 return `${places} ${missing.length===1?'has':'have'} stopped checking. ${m.checking.reporting?'Other locations are still checking.':'Current health is unknown.'}`;
}
export const checkerRestart=missing=>missing.some(r=>r.thisComputer)?'In Uptime’s folder, run rer dev --stop, then rer dev to restart this computer’s checker.':'Restart the Uptime checker on that machine.';

// A short line with the longer explanation behind a "?" disclosure, so fine print is there when wanted and not read
// otherwise. `name` says what the "?" explains: its tooltip and its accessible name.
export const moreInfo=(line,more,cls,name)=>`<div class="fine-print${cls?' '+cls:''}"><p>${line}</p><details class="more-info"><summary ${tip(name)}><span aria-hidden="true">?</span></summary><p>${more}</p></details></div>`;
export const moreInfoText=(line,more,cls,name)=>moreInfo(escape(line),escape(more),cls,name);
