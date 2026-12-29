import {locationNamer} from './monitor-rules.js';
import {failureOf} from './monitor-status.js';
import {buildTimeline,checkResultSummary} from './monitor-timeline.js';
import {openFold,rememberIncident,settleLink} from './monitor-links.js';
// The reads a monitor's page makes on each refresh, beside the console's own overview: incidents, history and revisions, who
// is told, an open Slow notice, a followed service's review and cleanup debt. What they find is kept in page.seen, which every
// region renders from; a read that fails says so where its answer would show, with Retry (page.retry).
const fixtures=d=>d.type==='api'?d.api.steps.some(s=>s.phase==='cleanup'):Boolean(d.flow?.fixtures);
// The document prefetches these lists alongside the overview. A check or
// transition in between can put even a successful response one result behind.
function behindOverview(m,name,value){
 if(name==='incidents'){
  const {notificationOpen,incidentKey}=m.state;
  if(!incidentKey?.startsWith('incident:'))return false;
  const incident=value.find(i=>!i.imported&&i.key===incidentKey);
  return notificationOpen?!incident:incident?.endedAt===null;
 }
 if(name==='history'){
  const [slots,revisions]=value,latest=Math.max(0,...m.state.regions.map(r=>r.observedAt??0));
  return revisions[0]?.revision<m.revision||latest>0&&!slots.some(s=>s.due_at>=latest||!s.manual&&s.observations.some(o=>o.completedAt>=latest));
 }
}
// One read of the page's own: its newest answer wins; an older answer that lands late is dropped. ui.reading holds the reads
// of the page's first round still unanswered, so a link waits for them before it gives up.
async function read(page,name,start,apply,fail){
 const ticket=page.tickets[name]=(page.tickets[name]??0)+1,ui=page.ui;
 if(!ui.started)(ui.reading??=new Set()).add(name);
 let value;
 try{value=await start()}catch{/* Leave this read unavailable until its next answer. */}
 if(page.tickets[name]!==ticket)return;
 if(value===undefined||behindOverview(page.m,name,value)){page.seen.failed.add(name);fail?.()}
 else{page.seen.failed.delete(name);apply(value)}
 ui.reading?.delete(name);settleLink(page);page.draw();
}
// Replace the current results together. As with incidents, undefined means
// loading and null means unavailable. Even an empty answer has a timeline.
function showChecks(page,slots,revisions){
 const {seen,m,data}=page,now=Number.isSafeInteger(data.now)?data.now:Date.now();
 const scheduled=(slots??[]).filter(s=>!s.manual).sort((a,b)=>b.due_at-a.due_at);
 const failures=scheduled.filter(s=>checkResultSummary(s).state==='failed'),failed=failures[0];
 const complete=scheduled.filter(s=>s.status==='complete');
 seen.timeline=slots&&buildTimeline({slots,now,monitor:m,revisions});
 // Keep immutable evidence for an incident's exact slot and revision while
 // the current results are missing. Never take a current value from that copy.
 if(slots){
  seen.slots=slots;seen.revisions=revisions;
  seen.start=revisions.length?Math.min(...revisions.map(r=>r.start)):undefined;
 }
 seen.failedSlot=failures.find(s=>s.status==='complete');
 seen.failure=failed?failureOf(failed,locationNamer(failed.definition,data.runner.runners)):null;
 seen.newest=complete.find(s=>s.revision===(m.checkRevision??m.revision));seen.earlier=complete[0];
 if(m.definition.type==='heartbeat'){
  seen.receipt=slots?.some(s=>s.observations?.some(o=>o.heartbeatReceivedAt));
  // The Heartbeat fold opens by itself until the first receipt arrives.
  if(slots&&!page.ui.heartbeat){page.ui.heartbeat=true;if(!seen.receipt)queueMicrotask(()=>openFold(page,'heartbeat'))}
 }
}
export function loadPage(page,previous){
 const {m,api,seen}=page,d=m.definition,key=encodeURIComponent(m.id);
 // A changed overview can arrive well before either detail read. Stop using
 // the old answer for a new result, but leave unchanged polls in place.
 if(previous){
  const incidentChanged=m.state.incidentKey!==previous.state.incidentKey||m.state.notificationOpen!==previous.state.notificationOpen;
  if(incidentChanged&&seen.incidents){rememberIncident(page.ui);seen.incidents=undefined;seen.since=undefined}
  if(seen.timeline&&(incidentChanged||m.checkRevision!==previous.checkRevision||m.availability?.lastCheckAt!==previous.availability?.lastCheckAt))showChecks(page);
 }
 const optional=(name,path,apply)=>read(page,name,()=>api(path),apply);
 const readers={
  incidents:()=>read(page,'incidents',()=>api(`/api/monitors/${key}/incidents`),list=>{
   seen.incidents=list;
   // The Incidents fold opens itself while an incident is open (U21 D7), once for each incident, and stays closed once closed.
   const open=list.find(i=>!i.imported&&i.endedAt===null);
   seen.since=open?.startedAt;
   if(open&&page.ui.incident!==open.key){page.ui.incident=open.key;openFold(page,'incidents')}
  },()=>{seen.incidents=null;seen.since=undefined}),
  history:()=>read(page,'history',()=>Promise.all([api(`/api/monitors/${key}/history`),api(`/api/monitors/${key}/revisions`)]),
   ([slots,revisions])=>showChecks(page,slots,revisions),()=>showChecks(page,null)),
  route:()=>optional('route',`/api/monitors/${key}/alert-route`,route=>{seen.route=route}),
  slow:()=>optional('slow',`/api/monitors/${key}/slow-policy`,policy=>{seen.slow=policy.status}),
  followed:()=>optional('followed','/api/service-catalog',catalog=>{const item=catalog.followed.find(f=>f.monitorId===m.id);seen.followed=item?{review:item.review.state==='needs_review'}:null}),
  debt:()=>optional('debt',`/api/monitors/${key}/cleanup-debt`,debt=>{seen.debt=debt}),
 };
 page.retry=name=>readers[name]?.();
 readers.incidents();readers.history();
 // A monitoring reader never requests configuration, destination details or
 // private grants to render check history.
 if(page.data.access?.monitoringOnly){seen.route=null;seen.slow=null;for(const name of ['route','slow','followed','debt'])seen.failed.delete(name);return}
 readers.route();
 if(d.slow&&d.type!=='heartbeat')readers.slow();else{seen.slow=null;seen.failed.delete('slow')}
 if(d.tags?.includes('dependency'))readers.followed();
 if(fixtures(d))readers.debt();
}
