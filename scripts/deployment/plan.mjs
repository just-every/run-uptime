import {validatePlan,resourceName} from '@runeditrun/rer/internal/modules/deploy-kit/validation.mjs';
import {ownerResourceName} from '@runeditrun/rer/modules/deploy-kit/owner';
import declaration from '../../deploy.json' with {type:'json'};
import {mailBindings} from './mail-config.mjs';
export function deploymentPlan(artifact,env){
 const worker=env.UPTIME_WORKER_NAME;
 if(!resourceName(worker))throw Error('UPTIME_WORKER_NAME must be a valid Cloudflare Worker name');
 const origin=new URL(env.UPTIME_ORIGIN);
 if(origin.origin!==env.UPTIME_ORIGIN||origin.protocol!=='https:')throw Error('UPTIME_ORIGIN must be an exact HTTPS origin');
 if(artifact.migrations.some(m=>m.binding!=='DB'))throw Error('Unexpected migration binding');
 const configured = ['UPTIME_HEARTBEAT_URL', 'BUSINESS_NAME', 'UPTIME_FIRST_RUN', 'UPTIME_START_URL',
  'ONCALL_HANDOFF_URL', 'UPTIME_DECLARED_HEARTBEATS', 'LAMP_INTAKE_ORIGIN', 'UPTIME_TIME_ZONE'].filter(name => env[name]);
 const secrets = ['SESSION_SECRET', 'SETUP_TOKEN', 'OWNER_EMAIL', 'UPTIME_RUNNER_KEY', ...mailBindings(env), ...configured]
  .map(binding => ({binding, environment: binding}));
 secrets.push({binding:'UPTIME_INSTALLER_MONITOR_ID', environment:'UPTIME_INSTALLER_MONITOR_ID', optional:true});
 const queues=declaration.queues.map(queue=>({...queue,name:ownerResourceName(worker,queue.binding)}));
 return validatePlan({version:1,worker,compatibilityDate:'2026-09-08',compatibilityFlags:['nodejs_compat','global_fetch_strictly_public'],d1:[{binding:'DB',name:`${worker}-db`,migrations:artifact.migrations.map(({binding,...m})=>m)}],r2:[],queues,durableObjects:declaration.durableObjects,crons:['* * * * *'],vars:{UPTIME_ORIGIN:origin.origin},secrets});
}
