import {CRON_MINUTE} from './schedule.ts'

// Installation-local execution identity: no bearer credential is issued for the Worker.
export const HOSTED_RUNNER_ID='self-00000000-0000-4000-8000-000000000019'
// Checks the Cloudflare Worker runs: public HTTP(S) and keyword checks without runner-local credentials, and the TCP, TLS,
// DNS and domain checks (worker-protocols.server.ts says what a Worker can and cannot reach). It also judges heartbeat
// monitors itself: a heartbeat reads its own receipts and sends no request (worker-heartbeat.server.ts).
export const HOSTED_TYPES=['http','keyword','tcp','tls','dns','domain','heartbeat']
export const hostedHttp=(definition:any)=>definition.network==='public'&&HOSTED_TYPES.includes(definition.type??'http')&&!definition.request&&!definition.tlsTrust
// What the Worker can be assigned: a check it runs, at an interval of a minute or more (a heartbeat sends nothing, so any interval).
export const workerEligible=(definition:any)=>hostedHttp(definition)&&(definition.type==='heartbeat'||definition.intervalMs>=60000)
export const hostedInstallation=(env:{UPTIME_LOCAL_REVIEW?:string})=>env.UPTIME_LOCAL_REVIEW!=='true'
// PROBE-001: a hosted installation checks public HTTP and keyword monitors from its own regions (src/domain/region-probe.server.ts)
// when its Worker carries the RegionProbe Durable Object. A local installation has none: its regions come only from bound locations.
export const hostedRegions=(env:{UPTIME_LOCAL_REVIEW?:string;REGION_PROBE?:unknown})=>hostedInstallation(env)&&Boolean(env.REGION_PROBE)
// A probe the Worker checks from one of the installation's own regions (assigned to it with a region): it runs in that region's
// Durable Object, never in the Worker itself, and its result must carry the data center the object measured.
export const hostedRegionProbe=(definition:any,probe:string)=>Boolean(definition.assignments?.[probe]?.region)&&definition.assignments[probe].runnerId===HOSTED_RUNNER_ID
// The Worker's own refusal of a region's part (region-probe.server.ts refusedAttempts): it did not run in that region, or never
// returned. It has exactly that shape: attempt zero, no placement and no external check. Only this observation may lack its placement
// and its configured external check; any other result, including a later attempt or a placed one, still needs both.
export const hostedRefusal=(definition:any,o:any)=>hostedRegionProbe(definition,o?.probe)&&o.runnerVersion==='uptime-worker/0.1.0'&&
 o.attempt===0&&o.placement===undefined&&o.canary===undefined&&o.outcome==='runner_error'&&o.checks?.length===1&&o.checks[0]?.assertion==='vantage'
// A hosted demo has no private runner beside it, so the Worker answers website checks itself (worker-discovery.server.ts).
export const workerDiscovery=(env:{UPTIME_LOCAL_REVIEW?:string;RER_DEMO?:string})=>env.RER_DEMO==='1'&&hostedInstallation(env)
export const SELF_CHECK_REFUSAL='This app cannot monitor itself from inside the Cloudflare Worker. Choose a private runner for this address.'
// A heartbeat has no URL, so it never watches the app itself.
export const ownOrigin=(url:string,origin?:string)=>Boolean(origin&&url&&new URL(url).origin===new URL(origin).origin)

// A private vantage advances from when it actually runs; only Worker-only
// checks can share the hosted minute grid through every claim and result.
export function usesHostedMinuteGrid(definition:{intervalMs:number;probes:string[];assignments?:Record<string,{runnerId:string}>},runnerId:string){
 return runnerId===HOSTED_RUNNER_ID&&definition.intervalMs%CRON_MINUTE===0&&
  definition.probes.every(probe=>definition.assignments?.[probe]?.runnerId===HOSTED_RUNNER_ID);
}
