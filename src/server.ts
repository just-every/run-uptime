// Load the demo boundary first so it can wrap effects before either handler loads.
import {withDemo} from '@runeditrun/rer/modules/demo'
import {scheduledRun} from './domain/worker-cron.server.ts'
import {CronTrace} from './domain/cron-telemetry.server.ts'
import type {MinuteWork} from './domain/minute-work.server.ts'
import {CHECKS_PER_MESSAGE,isMonitorWake} from './domain/monitor-check-dispatch.server.ts'
import type {ScheduledWork as CheckWork} from './domain/minute-work.server.ts'
export {ScheduledWork,completeWorkerCheck} from './domain/minute-work.server.ts'
export {checkWorkerTask} from './domain/worker-probe-task.server.ts'
export {runWorkerBackground} from './domain/worker-background.server.ts'
export {RegionProbe} from './domain/region-probe.server.ts'
import type {Bindings} from './domain/control.server.ts'

export default withDemo({
 async fetch(request,env,execution){
  const {default:server}=await import('./server-fetch.ts');
  return server.fetch(request,env,execution);
 },
 async queue(batch,env,ctx){
  const local=ctx.exports as unknown as {ScheduledWork:(options:{props:{cron:true}})=>CheckWork};
  const work=local.ScheduledWork({props:{cron:true}});
  for(const message of batch.messages){
   const checks=(message.body as {checks?:unknown}|null)?.checks;
   if(!Array.isArray(checks)||!checks.length||checks.length>CHECKS_PER_MESSAGE||!checks.every(isMonitorWake)){
    console.warn({event:'uptime_invalid_check_message'});
    message.ack();
    continue;
   }
   // Each due monitor gets a private invocation and nested result writer.
   // A redelivered envelope repeats discovery; only untaken slots can probe.
   const outcomes=await Promise.allSettled(checks.map(wake=>work.queued(wake)));
   if(outcomes.some(outcome=>outcome.status==='rejected'))message.retry({delaySeconds:1});
   else message.ack();
  }
 },
 async scheduled(controller,env,ctx){
  const getWork=(ctx.exports as unknown as {ScheduledWork:(options:{props:{cron:true}})=>MinuteWork}).ScheduledWork;
  const work=getWork({props:{cron:true}});
  await scheduledRun(env,controller.scheduledTime,work,new CronTrace(),crypto.randomUUID(),controller.cron);
 },
} satisfies ExportedHandler<Bindings>,{
 seed:async (env:Bindings,options:{ownerEmail:string;now:Date})=>(await import('./demo.ts')).seedDemo(env,options),
})
