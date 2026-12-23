import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import https from 'node:https';
import {certificates,socketEdge} from './tls-auth-support.mjs';
import {executeTaskProbe} from '../runners/src/execute-task.mjs';

// Only the TLS/DNS/socket edge is synthetic. The registered runner must claim
// an actual scheduled slot and submit the production probe's signed result.
export async function drillTarget(http,directory){
 const certs=await certificates(directory);
 let status=503;
 const server=https.createServer(certs.server,(req,res)=>{
  if(req.url==='/checkout'&&status===undefined)return; // Let the real probe deadline expire.
  res.writeHead(req.url==='/canary'?200:status);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port,restore=socketEdge(port,certs.ca);
 const close=async()=>{restore();server.closeAllConnections();await new Promise(resolve=>server.close(resolve))};
 try{
  const runner=await http.json('/api/runners',{networkLabel:'Drill fixture'});
  const headers={'x-runner-key':runner.key,'x-runner-id':runner.runnerId};
  const signed=(path,body,label='')=>{
   const at=String(Date.now());
   const signature=createHmac('sha256',runner.key).update(at+'.'+label+JSON.stringify(body)).digest('hex');
   return http.json(path,body,{headers:{...headers,'x-sent-at':at,'x-runner-signature':signature}});
  };
  await signed('/api/runner/enroll',{version:1},'runner-enrolment.');
  const canaryUrl=`https://token.example.test:${port}/canary`;
  const definition={name:'Disposable checkout check',url:`https://auth.example.test:${port}/checkout`,
   probes:['local-a'],assignments:{'local-a':{runnerId:runner.runnerId,canaryUrl}},assertions:{status:200},
   intervalMs:6000,timeoutMs:2000,retries:0,confirmSlots:1,recoverSlots:1,failureQuorum:1};
  async function check(id,nextStatus){
   status=nextStatus==='timeout'?undefined:nextStatus;
   const deadline=Date.now()+20000;
   let task;
   do{
    ({task}=await http.json('/api/runner/claim',{},{headers}));
    if(!task)await new Promise(resolve=>setTimeout(resolve,400));
   }while(!task&&Date.now()<deadline);
   assert.equal(task?.monitorId,id,'assigned runner receives the disposable monitor');
   assert.equal(Boolean(task.manual),false);
   const probe=task.probes[0],observation=await executeTaskProbe(task,probe,{});
   assert.equal(observation.status,status);
   if(nextStatus==='timeout')assert.equal(observation.checks[0].assertion,'timeout');
   assert.equal(task.definition.assignments[probe].canaryUrl,canaryUrl);
   const canary=await executeTaskProbe({...task,definition:{...task.definition,url:canaryUrl}},probe,{statusOnly:true});
   assert.equal(canary.outcome,'pass');
   const accepted=await signed('/api/runner/results',{slotId:task.id,attempts:[{...observation,attempt:0,canary:{...canary,attempt:0}}]});
   assert.equal(accepted.accepted,true);
  }
  const pollNotifications=(options={})=>http.json('/api/runner/notifications',{operation:'poll',...options},{headers});
  return {definition,check,pollNotifications,close};
 }catch(error){await close();throw error}
}
