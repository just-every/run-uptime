import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';

const source='intake:conformance';
const parentName='Native conformance isolated Oncall parent';

// The verifier installs this exact setting on its disposable Worker.
export default function handoffUrl(){
 return 'https://oncall.example.com/api/ingress/'+source;
}

export async function isolatedDrillRoute(http){
 const destinations=await http.json('/api/notifications/destinations');
 const parent=destinations.find(row=>row.name===parentName);
 if(parent){
  assert.equal(parent.enabled,true);
  assert.equal(parent.credentialsAvailable,true);
 }else{
  await http.json('/api/notifications/destinations',{
   name:parentName,kind:'webhook',enabled:true,url:handoffUrl(),webhookSigning:true,
   webhookHeaders:{authorization:'Bearer '+randomBytes(32).toString('hex')},
   webhookTemplate:{version:1,method:'POST',mode:'oncall',headerNames:['authorization'],
    template:{source,service:'conformance',environment:'test',severity:'warning'}},
  });
 }
 // Binding accepts Oncall's UUID shape. This policy journey leaves the monitor paused.
 return {id:randomUUID()};
}

export async function checkDrillStep({step,args,result,tool,outputs}){
 if(step.id==='prepare-isolated-drill'){
  assert.deepEqual(Object.keys(result).sort(),['credential_sha256','id','version']);
  assert.match(result.credential_sha256,/^[0-9a-f]{64}$/);
  assert.equal(result.id,args.id);
  assert.equal(result.version,args.version);
  const inspection=await tool('uptime.drills.inspect',{id:args.id});
  assert.equal(inspection.result?.isError,false);
  const staged=inspection.result.structuredContent;
  assert.equal(staged.state,'prepared');
  assert.equal(staged.route_id,null);
  assert.deepEqual(staged.jobs,{});
 }
 if(step.id==='inspect-isolated-drill'){
  // The door marks answers that can hold outsiders' words.
  const {_notice,...drill}=result,binding=outputs['bind-isolated-drill'];
  assert.deepEqual(drill,{...binding,alert_id:null,opened_at:null,recovered_at:null,jobs:{}});
 }
 if(step.id==='bind-isolated-drill'){
  assert.deepEqual(result,{id:args.id,version:args.version,route_id:args.route_id,state:'bound'});
 }
}
