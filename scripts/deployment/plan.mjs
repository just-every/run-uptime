import {validatePlan,resourceName} from '@runeditrun/rer/internal/modules/deploy-kit/validation.mjs';
import {mailBindings} from './mail-config.mjs';
export function deploymentPlan(artifact,env){
 const worker=env.UPTIME_WORKER_NAME;
 if(!resourceName(worker))throw Error('UPTIME_WORKER_NAME must be a valid Cloudflare Worker name');
 const origin=new URL(env.UPTIME_ORIGIN);
 if(origin.origin!==env.UPTIME_ORIGIN||origin.protocol!=='https:')throw Error('UPTIME_ORIGIN must be an exact HTTPS origin');
 if(artifact.migrations.some(m=>m.binding!=='DB'))throw Error('Unexpected migration binding');
 return validatePlan({version:1,worker,compatibilityDate:'2026-09-08',compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],d1:[{binding:'DB',name:`${worker}-db`,migrations:artifact.migrations.map(({binding,...m})=>m)}],r2:[],queues:[],durableObjects:[],crons:['* * * * *'],vars:{UPTIME_ORIGIN:origin.origin},secrets:['SESSION_SECRET','SETUP_TOKEN','OWNER_EMAIL','UPTIME_RUNNER_KEY',...mailBindings(env),...(env.UPTIME_HEARTBEAT_URL?['UPTIME_HEARTBEAT_URL']:[]),...['BUSINESS_NAME','UPTIME_FIRST_RUN','UPTIME_START_URL'].filter(name=>env[name]),...(env.ONCALL_HANDOFF_URL?['ONCALL_HANDOFF_URL']:[]),...(env.UPTIME_DECLARED_HEARTBEATS?['UPTIME_DECLARED_HEARTBEATS']:[]),...(env.LAMP_INTAKE_ORIGIN?['LAMP_INTAKE_ORIGIN']:[])].map(binding=>({binding,environment:binding}))});
}
