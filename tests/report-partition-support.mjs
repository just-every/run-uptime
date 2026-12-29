import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {fixture} from './resilience/support.mjs';

// Two runners complete one scheduled check. Only the target responses are
// samples. The later external checks still have to validate both locations.
export async function proveReportPartitions(){
 const f=await fixture();
 try{
  const check=async(failedCanary=false)=>{
   const {id}=await f.monitor({canary:true,intervalMs:60000});
   const a=await f.claim(f.first),b=await f.claim(f.second);
   assert.equal(a.monitorId,id);assert.equal(b.id,a.id);
   const start=Date.now();
   const result=(probe,from,to,status=200)=>({id:crypto.randomUUID(),probe,attempt:0,
    startedAt:start+from,completedAt:start+to,durationMs:to-from,runnerVersion:'uptime-node/0.1.0',
    outcome:status===200?'pass':'target_failure',status,bytes:2,checks:[{assertion:'status',pass:status===200,reason:'HTTP '+status}]});
   const read=async(from,to,location='all')=>{
    const query=new URLSearchParams({from:start+from,to:start+to,timeZone:'UTC',bucket:'raw',location});
    const response=await f.request('/api/v1/monitors/'+id+'/report?'+query);
    assert.equal(response.status,200);
    return response.data;
   };
   // The API only accepts periods ending at or before its current clock.
   await wait(1000);
   const first={...result('local-a',0,220),canary:result('local-a',220,300)};
   const second={...result('local-b',0,830),canary:result('local-b',830,900,failedCanary?503:200)};
   assert.equal((await f.submit(f.first,a,[first])).status,200);
   const pending=await read(0,1000,'local-a');
   assert.deepEqual([pending.latency.statistics.count,pending.availability.observedMs],[0,0]);
   assert.equal((await f.submit(f.second,b,[second])).status,200);
   return {id,start,read};
  };
  const {id,start,read}=await check();
  const whole=await read(0,1000);
  assert.deepEqual(whole.latency.series.map(p=>[p.location,p.at-start,p.meanMs]),[['local-a',220,220],['local-b',830,830]]);
  assert.deepEqual([whole.availability.upMs,whole.availability.unknownMs],[170,830]);
  for(const [cut,count,upMs] of [[220,0,0],[500,1,0],[830,1,0],[850,2,20],[900,2,70]]){
   const left=await read(0,cut),right=await read(cut,1000);
   assert.deepEqual([...left.latency.series,...right.latency.series],whole.latency.series,'split at +'+cut);
   assert.deepEqual([left.latency.statistics.count,right.latency.statistics.count],[count,2-count]);
   assert.equal(left.availability.upMs,upMs);
   for(const field of ['upMs','observedMs','unknownMs'])assert.equal(left.availability[field]+right.availability[field],whole.availability[field]);
  }
  const east=await read(0,500,'local-a'),west=await read(0,850,'local-b');
  assert.deepEqual(east.latency.series,[whole.latency.series[0]]);
  assert.deepEqual(west.latency.series,[whole.latency.series[1]]);
  assert.deepEqual([east.availability.upMs,west.availability.upMs],[0,20]);
  const query=new URLSearchParams({from:start,to:start+850,location:'local-b',bucket:'raw',timeZone:'UTC'});
  const url='/api/v1/monitors/'+id;
  assert.deepEqual((await f.request(url+'/response-times?'+query)).data,west.latency);
  const csv=await (await fetch(f.origin+url+'/report?'+query,{headers:{cookie:f.cookie,accept:'text/csv'}})).text();
  assert.match(csv,/^latency,.*,p95Ms,830,ms,local-b,/m);
  assert.match(csv,/^availability,.*,upMs,20,ms,/m);
  const failed=await check(true);
  for(const to of [500,850,1000]){
   const report=await failed.read(0,to,'local-a');
   assert.deepEqual([report.latency.statistics.count,report.availability.observedMs],[0,0],'a failed external check excludes the entire slot');
  }
 }finally{await f.close()}
}
