import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {accessToken,autonomousPolicy,policyEnvelope,seconds} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {completeSecondFactor} from './mfa-auth-support.mjs';
import {splitSql} from './migration-support.mjs';
import {withScheduledInstallation,minute,origin} from './scheduled-run-support.mjs';

// A small company moves its checks from Pingdom, on the emitted Worker and its own schedule: after the move every check is really
// visited and an outage reaches the person who had the alert before, also for a move made by an earlier version.
const day=86400;
/** What Cloudflare's free plan lets one request ask D1, a batch counting once. */
const FREE_QUERIES=50;
/** Saved Pingdom responses for a few public checks that all alert one contact, and weekly silences of the given weeks. The first
 * check is down at `then` and comes back ten minutes later, which a later capture shows. An alert leaves after `failures` results. */
const then=seconds()-7200;
function capture(ids,silences={},at=then,failures=1){
 const from=then-10*day,quiet=at-at%day+3*day,back=then+600;
 const responses={'/checks':{checks:[]},'/alerting/teams':{teams:[]},
  '/maintenance':{maintenance:Object.entries(silences).map(([description,weeks],index)=>({id:91+index,description,from:quiet,to:quiet+1800,recurrencetype:'week',repeatevery:1,effectiveto:quiet+1800+weeks*7*day,checks:{uptime:ids,tms:[]}}))},
  '/alerting/contacts':{contacts:[{id:41,name:'Ari Quill',paused:false,teams:[],notification_targets:{email:[{severity:'HIGH',address:'ari@example.com'}]}}]}};
 const savedSettings={};
 for(const id of ids){
  const ended=id!==801||at>=back,check={id,name:'Site '+id,hostname:`site-${id}.example.test`,resolution:1,status:ended?'up':'down',tags:[],severity:'high'};
  responses['/checks'].checks.push({...check,type:'http'});
  responses['/checks/'+id]={check:{...check,type:{http:{url:'/',encryption:true,verify_certificate:true,port:443}},sendnotificationwhendown:failures,notifyagainevery:0,notifywhenbackup:true,probe_filters:[],integrationids:[]}};
  responses['/summary.outage/'+id]={summary:{states:[{status:'up',timefrom:from,timeto:from+day},{status:'down',timefrom:from+day,timeto:from+day+600},
   ...(id!==801?[{status:'up',timefrom:from+day+600,timeto:at}]:[{status:'up',timefrom:from+day+600,timeto:then-1200},{status:'down',timefrom:then-1200,timeto:Math.min(at,back)},...(at>back?[{status:'up',timefrom:back,timeto:at}]:[])])]}};
  savedSettings[id]={userids:'41',teamids:''};
 }
 return {format:'pingdom-api-3.1',capturedAt:at,responses,savedSettings};
}

await withScheduledInstallation(async f=>{
 const c=f.c,site=id=>`site-${id}.example.test`;
 const adopt=async(options)=>{
  const {policy,payload}=await policyEnvelope(c,autonomousPolicy(),options);
  assert.equal((await c.request('/api/rer/agent-policy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policy})})).status,200);
  Object.assign(c,{adoptedPolicy:payload,seq:payload.seq,revision:payload.revision});
 };
 const move=async(step,body,scope='uptime:import')=>{
  const answer=await f.fetcher(origin+'/api/rer/pingdom-move/'+step,{method:'POST',headers:{authorization:'Bearer '+await accessToken(c,{scope}),'content-type':'application/json'},body:JSON.stringify(body)});
  assert.ok(f.queries()<=FREE_QUERIES,`${step} asked D1 ${f.queries()} times`);
  return {status:answer.status,data:await answer.json()};
 };
 const bring=async(source,scope)=>{
  const stage=await move('stage',{capture:source},scope);assert.equal(stage.status,200,JSON.stringify(stage.data));
  const preview=await move('preview',{stage_id:stage.data.stageId},scope);assert.equal(preview.status,200,JSON.stringify(preview.data));
  const reviewed={stage_id:stage.data.stageId,digest:preview.data.digest},apply=await move('apply',{...reviewed,idempotency_key:randomUUID()},scope);
  assert.equal(apply.status,200,JSON.stringify(apply.data));
  return {reviewed,receipt:apply.data,ids:Object.fromEntries(apply.data.checks.map(check=>[check.source,check.target]))};
 };
 // The Business signs its policy again every few minutes, as it does for a company.
 const next=async()=>{f.advance(minute);await c.renewPolicy();f.visits.length=0;assert.equal(await f.run(),true);return [...f.visits].sort()};
 const states=async()=>Object.fromEntries((await f.agent('uptime.monitors.list')).data.items.map(row=>[row.name,row.current.state]));
 await adopt();
 assert.equal((await f.owner('/api/business-import-settings',{enabled:true,revokedKeyIds:[]})).status,200);
 await f.settle();

 // An earlier version made the move. It recorded no company authority, so its checks look switched on and are never visited.
 await f.db.prepare('DROP TRIGGER uptime_pingdom_import_authority').run();
 // One of the two weekly silences runs for longer than Uptime can hold. It is left out and named; everything else comes in.
 const first=await bring(capture([801,802],{'Backup night':10,'Weekly restart':60}));
 assert.deepEqual([first.receipt.counts.activeChecks,first.receipt.counts.windowDefinitions,first.receipt.counts.windowAssignments],[2,1,2]);
 const left=first.receipt.losses.filter(loss=>loss.field==='left out');
 assert.deepEqual(left.map(loss=>[loss.kind,loss.id]),[['window',92]]);assert.match(left[0].reason,/"Weekly restart".*at most 366 days/);
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[]);
 assert.deepEqual(await states(),{'Site 801':'Unknown','Site 802':'Unknown'});
 // The company has paused its agents when the update arrives: the update starts nothing.
 const update=async()=>f.db.batch(splitSql(await readFile('migrations/0119_pingdom_import_authority.sql','utf8')).map(sql=>f.db.prepare(sql)));
 await adopt({paused:true});
 await update();
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[],'the update lifts no pause');
 // With its agents working again, both run from the next minute. Nobody paused or resumed a check.
 await adopt();
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[site(801),site(802)]);
 assert.deepEqual(await states(),{'Site 801':'Healthy','Site 802':'Healthy'});

 // Alerts are held until the owner opens a check's route. Then an outage reaches the person Pingdom told.
 const route=`/api/monitors/${first.ids[801]}/alert-route`,held=(await f.owner(route)).data.policies.find(policy=>policy.scope==='monitor');
 const opened={scope:'monitor',mode:held.mode,destinationIds:held.destinationIds,contactSettings:held.contactSettings,fallback:held.fallback,filters:{},expectedRevision:held.revision};
 const reviewed=await f.owner(route+'/preview',opened);assert.equal(reviewed.status,200,JSON.stringify(reviewed.data));
 const saved=await f.owner(route+'/apply',{...opened,digest:reviewed.data.digest});assert.equal(saved.status,200,JSON.stringify(saved.data));
 f.mail.length=0;f.down.add(site(801)).add(site(802));
 for(let i=0;i<3;i++)await next();
 assert.deepEqual(await states(),{'Site 801':'Failing','Site 802':'Failing'});
 assert.deepEqual(f.mail.filter(message=>/Site 80\d/.test(message.subject)).map(message=>[message.to[0],/Site 80\d/.exec(message.subject)[0]]),[['ari@example.com','Site 801']],'one alert, to the imported contact of the opened route');
 f.down.clear();

 // Undo stops every check the move brought in, also the one that was edited and whose route was opened. It keeps that and says so.
 const read=async id=>(await f.agent('uptime.monitors.read',{id})).data;
 assert.equal((await f.agent('uptime.monitors.update',{id:first.ids[801],version:(await read(first.ids[801])).revision,definition:{timeoutMs:5000}})).refused,false);
 const undo=await move('undo',{...first.reviewed,idempotency_key:randomUUID()});
 assert.deepEqual(undo.data.outcomes?.sort((a,b)=>Number(b.edited??0)-Number(a.edited??0)),[{monitorId:first.ids[801],outcome:'paused',edited:true},{monitorId:first.ids[802],outcome:'paused'}],JSON.stringify(undo.data));
 assert.match(undo.data.notice,/one check you changed in Uptime since the move: "Site 801"\. It keeps your changes/);
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[],'nothing the move brought in runs after its undo');
 assert.deepEqual((await f.owner(route)).data.policies.find(policy=>policy.scope==='monitor').filters,{});

 // The owner keeps one check and moves again from newer files with one check more. The kept check is left alone. The other comes
 // back under its own history, with its alerts held again, and its outage that was still open in the first files is one outage.
 // Pingdom now waits for two failures. The check that comes back follows that and keeps what was edited here.
 const kept=await read(first.ids[802]);
 assert.equal((await f.agent('uptime.monitors.resume',{id:first.ids[802],version:kept.revision})).refused,false);
 const pingdom=async()=>(await f.owner(`/api/v1/monitors/${first.ids[801]}/report?source=Pingdom&from=${(then-10*day)*1000}&to=${(then+3000)*1000}`)).data;
 assert.deepEqual((await pingdom()).sourceHistory.sourceIncidents.map(row=>row.endedAt===null),[false,true]);
 // An outage open in the saved capture is evidence only up to its last instant of coverage.
 for(const [offset,cases] of [[-1,1],[0,0]]){
  const comparison=await f.agent('uptime.dry_runs.run',{from:then*1000+offset,to:(then+60)*1000});
  assert.equal(comparison.refused,false);
  assert.equal(comparison.data.cases,cases);
 }
 const again=await bring(capture([801,802,803],{},then+3000,2),'uptime:import uptime:operate uptime:read'),waits={field:'confirmSlots',from:1,to:2};
 assert.deepEqual([again.receipt.broughtBack[0].pingdomChanges.filter(change=>change.field!=='maintenanceWindows'),again.receipt.broughtBack[0].keptEdits,again.receipt.alreadyWatched[0].pingdomChanges.filter(change=>change.field!=='maintenanceWindows')],
  [[{...waits,applied:true}],['timeoutMs'],[{...waits,applied:false}]]);
 const settings=async id=>(({confirmSlots,timeoutMs,enabled})=>[confirmSlots,timeoutMs,enabled])((await read(id)).definition);
 assert.deepEqual([await settings(first.ids[801]),(await settings(first.ids[802]))[0]],[[2,5000,true],1]);
 assert.deepEqual([again.receipt.broughtBack.map(row=>row.name),again.receipt.alreadyWatched.map(row=>row.localMonitor.id),again.receipt.counts.activeChecks],[['Site 801'],[first.ids[802]],2]);
 assert.deepEqual([again.ids[801],again.ids[802],again.receipt.people],[first.ids[801],first.ids[802],first.receipt.people]);
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[site(801),site(802),site(803)]);
 assert.deepEqual((await f.owner(route)).data.policies.find(policy=>policy.scope==='monitor').filters.origins,[]);
 const report=await pingdom();
 assert.deepEqual(report.sourceHistory.sourceIncidents.map(row=>row.durationSeconds),[600,1800]);
 assert.deepEqual([report.availability.observedMs,report.availability.notPassingMs],[(10*day+3000)*1000,2400*1000],'no second is missing or counted twice');
 // A dry run over a hundred outages, each looked up in what the checks recorded, fits in one request of a free plan.
 const to=f.now()-1000,events=Array.from({length:100},(_,i)=>({address:`https://${site(801+i%3)}/`,from:to-20000+i*100,to:to-5000}));
 const large=await f.agent('uptime.dry_runs.run',{from:to-7200000,to,service:'Pingdom',events});
 assert.ok(!large.refused&&large.data.cases>=100,JSON.stringify(large.answer.result));
 assert.ok(f.queries()<=FREE_QUERIES,`the dry run asked D1 ${f.queries()} times`);
 assert.equal((await move('stage',{capture:capture([804])})).status,400,'one move at a time');
 const last=await move('undo',{...again.reviewed,idempotency_key:randomUUID()},'uptime:import uptime:operate uptime:read');
 assert.deepEqual(last.data.outcomes?.map(row=>[row.monitorId,row.outcome,row.edited]),[[again.ids[801],'paused',undefined],[again.ids[803],'paused',undefined]],JSON.stringify(last.data));
 assert.deepEqual(await next(),[site(802)],'the check its owner kept runs on');
 // The moves are in the installation's own record, and its owner can still take everything out.
 await completeSecondFactor(origin,f.cookie,f.fetcher,f.now(),{renew:true});
 const archive=await f.owner('/api/archive');
 assert.deepEqual([archive.status,archive.data.payload?.productTables.uptime_audit.map(row=>row.action).filter(action=>action.startsWith('pingdom_move_'))],[200,['pingdom_move_apply','pingdom_move_undo','pingdom_move_apply','pingdom_move_undo']],JSON.stringify(archive.data).slice(0,300));
 // Pingdom's settings replace an edit only where the move is told to, and its preview names what goes.
 const yes=await move('stage',{capture:capture([801,802,803],{},then+3600,2),replace:[801]},'uptime:import uptime:operate uptime:read');assert.equal(yes.status,200,JSON.stringify(yes.data));
 const shown=await move('preview',{stage_id:yes.data.stageId},'uptime:import uptime:operate uptime:read');
 assert.deepEqual(shown.data.broughtBack?.map(row=>[row.name,row.keptEdits,row.replacedEdits]),[['Site 801',[],['timeoutMs']],['Site 803',[],undefined]],JSON.stringify(shown.data));
 // A consent the company withdrew stays withdrawn. The same update on a store without the record gives it back and starts nothing.
 const recorded=async()=>f.db.prepare("SELECT count(*) AS n FROM agent_door_relay WHERE decision_id IN (SELECT id FROM agent_door_audit WHERE json_extract(row,'$.tool')='uptime.pingdom.apply')").first('n');
 assert.deepEqual(await next(),[site(802)]);const applied=await recorded();assert.ok(applied);
 await adopt({revoked:{agents:[],consents:[c.consent]}});
 await f.db.batch(['DROP TRIGGER uptime_pingdom_import_authority','DELETE FROM agent_door_relay'].map(sql=>f.db.prepare(sql)));
 await update();assert.equal(await recorded(),applied);
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[],'withdrawn authority stays withdrawn');
 console.log('PASS checks moved from Pingdom are visited from the next minute, also those an earlier version left standing still, an outage reaches the imported contact, undo stops them all, and a second move picks up where the first ended');
});
