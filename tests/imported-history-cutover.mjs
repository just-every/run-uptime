// The fictional shop “Larkspur & Finch” moves in from another monitor, keeps it running beside Uptime for a day and imports its
// history. The uptime figure of a past period stays what it was while maintenance stores older checks in less room.
import assert from 'node:assert/strict';
import {at,minute,openShop} from './shop-week-support.mjs';

const hour=60*minute,day=24*hour,start=at('2026-11-02 09:00'),from=start-29*day,to=start+3*day;
// One outage before Uptime began, one that only the old monitor saw beside it, and one that Uptime found itself.
const old=[[start-13*day,2*hour],[start+12*hour,hour]],outage=start+2*day,iso=ms=>new Date(ms).toISOString();
const shop=await openShop({start,certificates:[],people:{owner:{name:'Jo Example',email:'jo@larkspur.example'}},
 world:(_url,now)=>({status:now>=outage&&now<outage+6*hour?503:200,took:0})});
try{
 await shop.owner('/api/overview');await shop.secondFactor();
 const names=['agent','person','chosen'],source=name=>'old-'+name;
 const plan=(await shop.definitions.preview({data:names.map(name=>({id:source(name),friendlyName:name,type:'HTTP',url:'https://paper.larkspur.example/'+name,interval:name==='person'?3600:21600,timeout:5,httpMethodType:'GET'})),nextLink:null})).body;
 assert.equal((await shop.definitions.apply(plan)).status,200);
 const id=Object.fromEntries(plan.entries.map(entry=>[entry.name,entry.monitorId]));
 // The company's agent starts two of the checks and a person starts the third.
 for(const name of ['agent','chosen'])assert.equal((await shop.call('monitors.resume',{id:id[name],version:1})).enabled,true);
 const {definition}=(await shop.owner('/api/overview')).monitors.find(monitor=>monitor.id===id.person);
 await shop.owner('/api/monitors/'+id.person,{...definition,enabled:true},'PATCH');
 const run=async(first,last)=>{for(let due=first;due<=last;due+=hour)await shop.tick(due)};
 await run(start,start+day);
 const events=names.flatMap(name=>[[from,'Up',''],...old.flatMap(([down,lasted])=>[[down,'Down',lasted/1000],[down+lasted,'Up','']])].map(([when,event,seconds])=>[source(name),name,iso(when),event,seconds].join(',')));
 const file={text:['Monitor ID,Monitor,Date-Time,Event,Duration',...events].join('\n'),extractedAt:iso(start+day),coverageFrom:iso(from),coverageTo:iso(start+day)};
 await shop.owner('/api/definitions/history/apply',{...file,digest:(await shop.owner('/api/definitions/history/preview',file)).digest});
 const cutover=(name,when)=>shop.owner('/api/definitions/history/cutover/'+id[name],{cutoverAt:iso(when)});
 await cutover('chosen',start+6*hour);
 await run(start+day+hour,to);
 const hours=segment=>[segment.notPassingMs/hour,segment.denominatorMs/hour];
 const figures=async()=>Object.fromEntries(await Promise.all(names.map(async name=>{
  const path=`/api/v1/monitors/${id[name]}/report?period=custom&from=${from}&to=${to}`,report=await shop.owner(path),{cutover,segments:[source],uptimeSegment,blended}=report.sourceHistory;
  assert.deepEqual((await shop.call('reports.read',{id:id[name],from,to})).sourceHistory,report.sourceHistory,'the agent reads what the owner reads');
  assert.equal((await shop.owner(path+'&source=blended')).availability.notPassingMs,blended.notPassingMs);
  return [name,{cutover:cutover.at,mode:cutover.mode,native:hours({...report.availability,denominatorMs:report.availability.observedMs}),source:hours(source),uptime:hours(uptimeSegment),blended:hours(blended)}];
 })));
 const rows=async()=>(await shop.db.prepare('SELECT monitor_id,MIN(due_at) first FROM slots WHERE manual=0 GROUP BY monitor_id').all()).results;
 // Hours down, then hours observed: 29 days of the old monitor, then three of Uptime.
 const own={cutover:start,mode:'first-scheduled-slot',native:[6,72],source:[3,720],uptime:[6,72],blended:[8,768]};
 const expected={agent:own,person:own,chosen:{...own,cutover:start+6*hour,mode:'owner',uptime:[6,66]}};
 assert.deepEqual(await figures(),expected);
 assert.ok((await rows()).every(row=>row.first===start));
 for(const later of [4*day,6*day]){
  await shop.tick(start+later);await shop.tick(start+later+4*minute);
  assert.deepEqual(await figures(),expected,'the same past period after maintenance');
 }
 assert.ok((await rows()).every(row=>row.first>start),'the first checks no longer have a row of their own');
 await shop.restart();
 assert.deepEqual(await figures(),expected,'and after a restart');
 // The day both monitors watched is still the day an owner can choose a cutover in.
 assert.deepEqual([(await cutover('agent',start+3*hour)).at,(await figures()).agent.uptime],[start+3*hour,[6,69]]);
 console.log('PASS imported history keeps its cutover and its uptime figures through maintenance and restart, for checks an agent and a person started');
}finally{await shop.close()}
