import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {accessToken,autonomousPolicy,policyEnvelope,seconds} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {splitSql} from './migration-support.mjs';
import {withScheduledInstallation,minute,origin} from './scheduled-run-support.mjs';

// A small company moves its checks from Pingdom, on the emitted Worker and its own schedule: after the move every check is really
// visited and an outage reaches the person who had the alert before, also for a move made by an earlier version.
const day=86400;
/** Saved Pingdom responses for a few public checks that all alert one contact, and weekly silences of the given weeks. */
function capture(ids,silences={}){
 const at=seconds()-3600,from=at-10*day,quiet=at-at%day+3*day;
 const responses={'/checks':{checks:[]},'/alerting/teams':{teams:[]},
  '/maintenance':{maintenance:Object.entries(silences).map(([description,weeks],index)=>({id:91+index,description,from:quiet,to:quiet+1800,recurrencetype:'week',repeatevery:1,effectiveto:quiet+1800+weeks*7*day,checks:{uptime:ids,tms:[]}}))},
  '/alerting/contacts':{contacts:[{id:41,name:'Ari Quill',paused:false,teams:[],notification_targets:{email:[{severity:'HIGH',address:'ari@example.com'}]}}]}};
 const savedSettings={};
 for(const id of ids){
  const check={id,name:'Site '+id,hostname:`site-${id}.example.test`,resolution:1,status:'up',tags:[],severity:'high'};
  responses['/checks'].checks.push({...check,type:'http'});
  responses['/checks/'+id]={check:{...check,type:{http:{url:'/',encryption:true,verify_certificate:true,port:443}},sendnotificationwhendown:1,notifyagainevery:0,notifywhenbackup:true,probe_filters:[],integrationids:[]}};
  responses['/summary.outage/'+id]={summary:{states:[{status:'up',timefrom:from,timeto:from+day},{status:'down',timefrom:from+day,timeto:from+day+600},{status:'up',timefrom:from+day+600,timeto:at}]}};
  savedSettings[id]={userids:'41',teamids:''};
 }
 return {format:'pingdom-api-3.1',capturedAt:at,responses,savedSettings};
}

await withScheduledInstallation(async f=>{
 const c=f.c,site=id=>`site-${id}.example.test`;
 const adopt=async(revoked)=>{
  const {policy,payload}=await policyEnvelope(c,autonomousPolicy(),{exp:seconds()+7*day,revoked});
  assert.equal((await c.request('/api/rer/agent-policy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policy})})).status,200);
  Object.assign(c,{adoptedPolicy:payload,seq:payload.seq,revision:payload.revision});
 };
 const move=async(step,body,scope='uptime:import')=>{
  const answer=await f.fetcher(origin+'/api/rer/pingdom-move/'+step,{method:'POST',headers:{authorization:'Bearer '+await accessToken(c,{scope}),'content-type':'application/json'},body:JSON.stringify(body)});
  return {status:answer.status,data:await answer.json()};
 };
 const bring=async(source,scope)=>{
  const stage=await move('stage',{capture:source},scope);assert.equal(stage.status,200,JSON.stringify(stage.data));
  const preview=await move('preview',{stage_id:stage.data.stageId},scope);assert.equal(preview.status,200,JSON.stringify(preview.data));
  const reviewed={stage_id:stage.data.stageId,digest:preview.data.digest},apply=await move('apply',{...reviewed,idempotency_key:randomUUID()},scope);
  assert.equal(apply.status,200,JSON.stringify(apply.data));
  return {reviewed,receipt:apply.data,ids:Object.fromEntries(apply.data.checks.map(check=>[check.source,check.target]))};
 };
 const next=async()=>{f.advance(minute);f.visits.length=0;assert.equal(await f.run(),true);return [...f.visits].sort()};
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
 // The company withdrew the agent's consent before the update: the update starts nothing.
 const update=async()=>f.db.batch(splitSql(await readFile('migrations/0119_pingdom_import_authority.sql','utf8')).map(sql=>f.db.prepare(sql)));
 await adopt({agents:[],consents:[c.consent]});
 await update();
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[],'withdrawn authority stays withdrawn');
 // With its consent standing, both run from the next minute. Nobody paused or resumed anything.
 await adopt({agents:[],consents:[]});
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

 // Undo stops every check the move brought in, also the one whose route was opened. It keeps that edit and names it.
 const undo=await move('undo',{...first.reviewed,idempotency_key:randomUUID()});
 assert.deepEqual(undo.data.outcomes?.sort((a,b)=>Number(b.edited??0)-Number(a.edited??0)),[{monitorId:first.ids[801],outcome:'paused',edited:true},{monitorId:first.ids[802],outcome:'paused'}],JSON.stringify(undo.data));
 for(let i=0;i<2;i++)assert.deepEqual(await next(),[],'nothing the move brought in runs after its undo');
 assert.deepEqual((await f.owner(route)).data.policies.find(policy=>policy.scope==='monitor').filters,{});
 console.log('PASS checks moved from Pingdom are visited from the next minute, also those an earlier version left standing still, an outage reaches the imported contact, and undo stops them all');
});
