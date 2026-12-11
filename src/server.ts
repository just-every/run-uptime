// Load the demo boundary first so it can wrap effects before either handler loads.
import {withDemo} from '@runeditrun/rer/modules/demo'
import {scheduledRun} from './domain/worker-cron.server.ts'
import {CronTrace} from './domain/cron-telemetry.server.ts'
import type {MinuteWork} from './domain/minute-work.server.ts'
import {isMonitorWake} from './domain/monitor-check-dispatch.server.ts'
import type {ScheduledWork as CheckWork} from './domain/minute-work.server.ts'
export {ScheduledWork,completeWorkerCheck} from './domain/minute-work.server.ts'
export {checkWorkerTask} from './domain/worker-probe-task.server.ts'
export {runWorkerBackground} from './domain/worker-background.server.ts'
import type {Bindings} from './domain/control.server.ts'

export default withDemo({
 async fetch(request,env,execution){
  const {default:server}=await import('./server-fetch.ts');
  return server.fetch(request,env,execution);
 },
 async queue(batch,env,ctx){
  const local=ctx.exports as unknown as {ScheduledWork:(options:{props:{cron:true}})=>CheckWork};
  const work=local.ScheduledWork({props:{cron:true}});
  // Up to 12 monitor messages, each with its own check and result invocation.
  // A failed sibling retries only its own immutable minute.
  await Promise.all(batch.messages.map(async message=>{
   if(!isMonitorWake(message.body)){console.warn({event:'uptime_invalid_check_message'});message.ack();return}
   try{await work.queued(message.body);message.ack()}
   catch{message.retry({delaySeconds:1})}
  }));
 },
 async scheduled(controller,env,ctx){
  const getWork=(ctx.exports as unknown as {ScheduledWork:(options:{props:{cron:true}})=>MinuteWork}).ScheduledWork;
  const work=getWork({props:{cron:true}});
  await scheduledRun(env,controller.scheduledTime,work,new CronTrace(),crypto.randomUUID());
 },
} satisfies ExportedHandler<Bindings>,{
 seed:async (env:Bindings,options:{ownerEmail:string;now:Date})=>(await import('./demo.ts')).seedDemo(env,options),
})
