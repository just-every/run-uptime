import type {Bindings} from './control.server.ts'
import type {DueMonitor} from './due-hosted-checks.server.ts'
import type {CronTrace} from './cron-telemetry.server.ts'

export interface MonitorWake {
 monitorId:string;
 revision:number;
 dueThrough:number;
 scheduledAt:number;
 invocationId:string;
}

export function isMonitorWake(body:unknown):body is MonitorWake{
 if(!body||typeof body!=='object')return false;
 const wake=body as Partial<MonitorWake>;
 return typeof wake.monitorId==='string'&&wake.monitorId.length>0&&wake.monitorId.length<=256&&
  Number.isSafeInteger(wake.revision)&&Number.isSafeInteger(wake.dueThrough)&&Number.isSafeInteger(wake.scheduledAt)&&
  typeof wake.invocationId==='string'&&/^[a-f0-9-]{36}$/i.test(wake.invocationId)&&
  Object.keys(wake).every(key=>['monitorId','revision','dueThrough','scheduledAt','invocationId'].includes(key));
}

// Four consumers can make progress independently even on a cold queue. Bindings
// are a deployment unit; never silently send only part of a tick.
export function monitorQueues(env:Bindings){
 const queues=[env.MONITOR_CHECKS_0,env.MONITOR_CHECKS_1,env.MONITOR_CHECKS_2,env.MONITOR_CHECKS_3];
 if(queues.every(queue=>!queue))return null;
 if(!queues.every((queue):queue is Queue<MonitorWake>=>Boolean(queue)))throw Error('Incomplete monitor queue configuration');
 return queues;
}

export async function dispatchMonitorChecks(queues:Queue<MonitorWake>[],rows:DueMonitor[],dueThrough:number,scheduledAt:number,invocationId:string,trace?:CronTrace){
 const partitions=queues.map(()=>[] as MessageSendRequest<MonitorWake>[]);
 rows.forEach((row,index)=>partitions[index%queues.length].push({body:{
  monitorId:row.id,revision:row.revision,dueThrough,scheduledAt,invocationId,
 }}));
 let enqueued=0;
 const results=await Promise.allSettled(queues.map(async(queue,index)=>{
  const messages=partitions[index];
  for(let i=0;i<messages.length;i+=100){
   const batch=messages.slice(i,i+100);
   await queue.sendBatch(batch);
   enqueued+=batch.length;
  }
 }));
 if(trace)trace.counts.enqueued=enqueued;
 const failure=results.find(result=>result.status==='rejected');
 if(failure)throw failure.reason;
}
