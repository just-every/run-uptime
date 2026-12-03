// @ts-ignore Shared signed job snapshot evaluation.
import {heartbeatEvaluation} from './heartbeat-job.mjs'
// The Worker judges a heartbeat from the receipt snapshot its claim took (snapshotHeartbeat), exactly as a private
// runner's probeHeartbeat does: no request leaves the Worker. Up while the newest accepted success is inside the
// expected period plus grace; Down once it is not; Unknown while the first success is still awaited.
export function workerHeartbeat(definition:any,probe:string,receipt:{receivedAt:number|null;job?:any}|undefined){
 if(!receipt?.job)throw Error('Heartbeat requires a signed scheduled receipt snapshot');
 const at=Date.now(),evaluated=heartbeatEvaluation(definition,receipt.job,at);
 return {id:crypto.randomUUID(),probe,startedAt:at,completedAt:at,durationMs:0,runnerVersion:'uptime-worker/0.1.0',heartbeatJob:receipt.job,
  ...(Number.isFinite(receipt.receivedAt)?{heartbeatReceivedAt:receipt.receivedAt}:{}),outcome:evaluated.outcome,checks:evaluated.checks};
}
