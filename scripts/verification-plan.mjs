// Whole owner/business journeys, balanced from CI wall-clock timings.
import {readFile} from 'node:fs/promises';
const {scripts}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const groups=['runtime','delivery','protocols','data','transactions','console','identity','operations'];
const commands=groups.flatMap(group=>scripts['test:'+group].split(/\s+&&\s+/));
if(new Set(commands).size!==commands.length)throw Error('A journey is selected twice');
export const tasks={push:commands.map(command=>{
 const name=/tests\/(.+)\.mjs$/.exec(command)?.[1];
 if(!name)throw Error('Unknown journey command: '+command);
 return {name,browser:true,...(name==='browser-suites'?{hosted:true}:{}),commands:[...(name==='browser-suites'?['pnpm run build','pnpm run spec:check','pnpm run typecheck','pnpm run test:base']:[]),command]};
}),nightly:[]};
// A standalone local suite builds before opening its first Worker.
tasks.push.sort((a,b)=>Number(Boolean(b.hosted))-Number(Boolean(a.hosted)));
export const allTasks=tasks.push;
// Rounded command timings from push Verify 51306754949.
// The browser-suites weight includes its hosted verification checks.
const seconds={
 "control-runtime": 260,
 "signed-runner": 135,
 "regional-locations": 35,
 "hosted-regions": 20,
 "combined-alarm": 35,
 "probe-native-evidence": 35,
 "network-mixed-dns": 10,
 "private-network": 40,
 "cron-d1-budget": 410,
 "notify-delivery": 145,
 "notification-recovery": 315,
 "notification-fallback": 150,
 "hosted-alerts": 90,
 "webhook-custom": 25,
 "protocol-monitors": 230,
 "udp-monitors": 50,
 "mail-journey": 140,
 "ping-monitors": 55,
 "tls-auth": 125,
 "archive-roundtrip": 270,
 "definitions-import": 135,
 "imported-history-cutover": 40,
 "erasure-audit": 65,
 "agent-erasure": 15,
 "roster-erasure": 10,
 "catalog": 15,
 "alert-routes": 60,
 "incident-work": 140,
 "read-api": 40,
 "flow-journey": 335,
 "flow-timing": 40,
 "flow-scheduled": 155,
 "api-transaction-journey": 55,
 "browser-suites": 410,
 "hosted-auth-browser": 115,
 "command-journey": 275,
 "operator-security": 155,
 "access-matrix": 30,
 "agent-door": 595,
 "agent-rate-overrun": 135,
 "agent-query-token": 10,
 "resilience/watches": 130,
 "maintenance-windows": 60,
 "slow-responses": 140,
 "reporting": 65,
 "metrics": 65,
 "failure-page-journey": 45,
 "discovery-jobs": 180,
 "alert-drill": 150,
 "contact-schedules": 140,
 "public-paths": 70,
 "owner-deploy-lifecycle": 85,
 "run-site-deploy": 5,
 "business-provisioned": 15,
 "owner-editor-browser": 55,
 "regional-console-browser": 10,
 "agent-disposable-monitors": 45,
 "agent-flow-capacity": 80,
 "agent-history-window": 30,
 "agent-monitor-lifecycle": 50,
 "agent-monitor-pages": 50,
 "agent-owner-inbox": 10,
 "company-first-run": 25,
 "company-setup": 10,
 "flow-capacity": 20,
 "owner-alert": 15,
 "pingdom-capture.test": 5,
 "pingdom-company": 15,
 "pingdom-move-in": 25,
 "scheduled-run": 35
};
function shards(weights){
const bins=Array.from({length:10},(_,index)=>({name:'push-'+(index+1),seconds:0,tasks:[]}));
for(const task of [...tasks.push].sort((a,b)=>(weights[b.name]??60)-(weights[a.name]??60))){
 const bin=[...bins].sort((a,b)=>a.seconds-b.seconds||a.name.localeCompare(b.name))[0];
 bin.tasks.push(task);bin.seconds+=weights[task.name]??60;
}
return bins.map(bin=>({...bin,browser:true,engines:bin.tasks.some(task=>task.name==='flow-journey')?'all':'chromium',evidence:bin.tasks.some(task=>task.name==='browser-suites')}));
}
// All Verify events run the same allocation of public-door journeys.
export const allShards=shards(seconds);
export const plan={push:allShards,nightly:allShards};
