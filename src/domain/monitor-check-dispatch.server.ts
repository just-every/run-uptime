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

// One envelope costs one queue write, read and delete even when several
// monitors are due together. The consumer still invokes each check separately.
export const CHECKS_PER_MESSAGE=8;
export interface MonitorCheckMessage {checks:MonitorWake[]}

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
 if(!queues.every((queue):queue is Queue<MonitorCheckMessage>=>Boolean(queue)))throw Error('Incomplete monitor queue configuration');
 return queues;
}

export async function dispatchMonitorChecks(queues:Queue<MonitorCheckMessage>[],rows:DueMonitor[],dueThrough:number,scheduledAt:number,invocationId:string,trace?:CronTrace){
 if(!rows.length)return;
 const groups=Array.from({length:Math.ceil(rows.length/CHECKS_PER_MESSAGE)},()=>[] as MonitorWake[]);
 rows.forEach((row,index)=>groups[index%groups.length].push({
  monitorId:row.id,revision:row.revision,dueThrough,scheduledAt,invocationId,
 }));
 const partitions=queues.map(()=>[] as MessageSendRequest<MonitorCheckMessage>[]);
 groups.forEach((checks,index)=>partitions[index%queues.length].push({body:{checks}}));
 let enqueued=0;
 const results=await Promise.allSettled(queues.map(async(queue,index)=>{
  const messages=partitions[index];
  if(!messages.length)return;
  // Even 500 due monitors fit within one sendBatch per queue.
  await queue.sendBatch(messages);
  enqueued+=messages.reduce((count,message)=>count+message.body.checks.length,0);
 }));
 if(trace)trace.counts.enqueued=enqueued;
 const failure=results.find(result=>result.status==='rejected');
 if(failure)throw failure.reason;
}
