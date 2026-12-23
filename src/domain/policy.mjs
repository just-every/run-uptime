import {validateMailSettings,mailUrl} from './mail-probe/schema.mjs';
import {validateApiTransaction} from './api-transaction.mjs';
import {normalizeSlow} from './slow-policy.mjs';
import {normalizeTlsTrust} from './tls-trust.mjs';
import {heartbeatSettings} from './heartbeat-job.mjs'
import {validateMonitorMetadata} from './monitor-metadata.mjs';
import {validateMaintenanceWindows} from './planned-maintenance.mjs';
import {privateTarget} from './private-target.mjs';
import {publicTarget} from './public-target.mjs';
import {FLOW_LIMITS,validateFlow} from './flow.mjs';
import {PAGESPEED_LIMITS,validatePageSpeed} from './pagespeed.mjs';
import {REGION_IDS,validateRegions} from './region.mjs';
import {validateAlarm} from './alarm.mjs';
import {PROTOCOL_TYPES,PROTOCOL_TIMING,isProtocol,protocolSettings} from './protocol/settings.mjs';
import {HTTP_ASSERTIONS,assertionObject} from './http-assertions/config.mjs';
import {validateStatus} from './http-assertions/status.mjs';
import {compileBodyRegex} from './http-assertions/regex.mjs';
import {validateJsonPath} from './http-assertions/json.mjs';
export {ASSERTION_FIELDS} from './http-assertions/config.mjs';
export const RUNNER_VERSION = 'uptime-node/0.1.0';
export {MAX_BODY} from './http-assertions/limits.mjs';
export {evaluate} from './policy-evaluation.mjs';
const LOCAL_GRANT_REFUSAL = 'Target outside the local practice grant. The practice target address belongs to the running checkout. Run rer run practice-target there to read it again.';
const integer = (v, min, max, label) => { if (!Number.isInteger(v) || v < min || v > max) throw Error(`Invalid ${label}`); return v; };
export function validateMonitorName(name) {
  if (typeof name !== 'string' || !name.trim() || name.length > 100) throw Error('Name required (100 characters max)');
  return name.trim();
}
export function validateDefinition(input, grants) {
  if (!input || typeof input !== 'object') throw Error('Definition required');
  const name=validateMonitorName(input.name),url=input.url;
  const type=input.type??'http';
  if(!['http','keyword','heartbeat','flow','pagespeed','api','mail',...PROTOCOL_TYPES].includes(type))throw Error('Unsupported monitor type');
  // TCP, UDP, ping, DNS, TLS and domain monitors check public targets with their own settings; they send no HTTP request.
  const protocol=isProtocol(type)||type==='mail';
  if(type!=='mail'&&input.mail!==undefined)throw Error('Mail settings require the mail type');
  if(type!=='api'&&input.api!==undefined)throw Error('API transaction settings require the api type');
  if(type==='api'&&input.network!==undefined&&input.network!=='public')throw Error('API transactions require public targets on a private runner');
  for(const other of PROTOCOL_TYPES)if(other!==type&&input[other]!==undefined)throw Error(`${other.toUpperCase()} settings require the ${other} type`);
  let settings;
  if(protocol){
   if(input.network!==undefined&&input.network!=='public'&&!(type==='tcp'&&input.network==='private'))throw Error('TCP, UDP, ping, DNS, TLS and domain monitors check public targets');
   if(input.method!==undefined)throw Error('A TCP, UDP, ping, DNS, TLS or domain monitor sends no HTTP request method');
   if(input.flow!==undefined||input.heartbeat!==undefined)throw Error('Unsupported settings for this monitor type');
   if(type==='mail'){const mail=validateMailSettings(input.mail);settings={url:mailUrl(mail),settings:mail}}else settings=protocolSettings(type,input);
   if(url!==undefined&&url!==''&&url!==settings.url)throw Error(`This monitor's address is ${settings.url}, from its ${type.toUpperCase()} settings`);
  }
  if(type==='flow'){if(input.method!==undefined&&input.method!=='GET')throw Error('A flow starts with GET');if(input.request!==undefined)throw Error('A flow names its credentials in its fill steps');if(input.assertions!==undefined&&JSON.stringify(input.assertions)!=='{"status":200}')throw Error('A flow has required outcomes, not HTTP assertions')}else if(input.flow!==undefined)throw Error('Flow settings require the flow type');
  // PERF-001: a page-speed check loads one page with GET in the runner's browser; its budgets are its assertions.
  if(type==='pagespeed'){if(input.method!==undefined&&input.method!=='GET')throw Error('A page-speed check loads its page with GET');if(input.request!==undefined)throw Error('A page-speed check takes no request credential');if(input.assertions!==undefined&&JSON.stringify(input.assertions)!=='{"status":200}')throw Error('A page-speed check has budgets, not HTTP assertions');if(input.slow!==undefined)throw Error('A page-speed check has budgets, not a slow-response policy')}else if(input.pagespeed!==undefined)throw Error('Page-speed settings require the pagespeed type');
  const network=protocol?(type==='tcp'&&input.network==='private'?'private':'public'):input.network??(typeof url==='string'&&/^http:\/\/127\.0\.0\.1:[0-9]+\//.test(url)?'synthetic':'public');
  if(!['public','synthetic','private'].includes(network))throw Error('Invalid network scope');
  let privateGrantRef;
  if(network==='private'){
    if(!['http','keyword','tcp','flow','pagespeed'].includes(type))throw Error('Private locations support HTTP, TCP and browser checks');
    if(typeof input.privateGrantRef!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.privateGrantRef))throw Error('Private checks require a runner-local private grant reference');
    privateGrantRef=input.privateGrantRef;
  }else if(input.privateGrantRef!==undefined)throw Error('A private grant reference requires private network scope');
  let u;
  if(type!=='heartbeat'&&!protocol){
    if(network==='synthetic'){
      if(typeof url!=='string'||url.length>2048||!/^http:\/\/127\.0\.0\.1:[0-9]+\//.test(url))throw Error('Invalid URL');
      u=new URL(url);
      if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.username||u.password||u.hash||u.search||!grants.includes(Number(u.port)))throw Error(LOCAL_GRANT_REFUSAL);
    }else u=network==='private'?privateTarget(url):publicTarget(url);
  }else if(type==='heartbeat'&&url!==undefined&&url!=='')throw Error('Heartbeat has no outgoing URL');
  const tlsTrust=normalizeTlsTrust(input.tlsTrust,{type,network,url:u?.href});
  const method=input.method??'GET';
  if(!(network==='synthetic'?['GET','HEAD']:['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS']).includes(method))throw Error('Invalid request method');
  if(['headers','body','auth'].some(k=>input[k]!==undefined))throw Error('Request secrets require an installation-local credential reference');
  // DEPENDENCY-002: a followed service names its catalog part; its checks read the provider's claim with the catalog reader.
  let catalog;
  if(input.catalog!==undefined){
    const c=input.catalog,id=value=>typeof value==='string'&&/^[a-z0-9-]{1,80}$/.test(value);
    if(type!=='http'||network!=='public'||method!=='GET'||!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).sort().join()!=='entry,key,ref,scope'||!id(c.entry)||!['whole','component'].includes(c.scope)||(c.scope==='whole'?c.key!==null:!id(c.key))||!(c.ref===null||typeof c.ref==='string'&&c.ref.length>0&&c.ref.length<=100&&!/[\x00-\x1f\x7f]/.test(c.ref)))throw Error('Invalid catalog part');
    if(!input.tags?.includes('dependency')||!input.service||input.request!==undefined||input.tlsTrust!==undefined||input.assertions!==undefined&&Object.keys(input.assertions??{}).some(k=>k!=='status'))throw Error('A followed service is a dependency monitor that asserts only its provider\'s claim');
    catalog={entry:c.entry,scope:c.scope,key:c.key,ref:c.ref};
  }
  if(protocol&&input.request!==undefined)throw Error('A TCP, UDP, ping, DNS, TLS or domain monitor takes no request credential');
  let request;
  if(input.request!==undefined){
    if(type==='heartbeat'||network==='synthetic'||!input.request||Object.keys(input.request).join(',')!=='credentialRef'||typeof input.request.credentialRef!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(input.request.credentialRef))throw Error('Invalid request credential reference');
    request={credentialRef:input.request.credentialRef};
  }
  let heartbeat;
  if(type==='heartbeat'){
    heartbeat=heartbeatSettings(input.heartbeat);
  }else if(input.heartbeat!==undefined)throw Error('Heartbeat settings require heartbeat type');
  // PROBE-001: regions are the owner's intent (where to check from); the installation resolves each to a runner it has observed there.
  const regions=input.regions===undefined?undefined:validateRegions(input.regions);
  if(regions&&(!['http','keyword'].includes(type)||network!=='public'))throw Error('Regions apply to public HTTP and keyword checks');
  const probes = regions ? ['local-a','local-b','local-c'].slice(0,regions.length) : input.probes ?? ['local-a'];
  if(regions&&input.probes!==undefined&&JSON.stringify(input.probes)!==JSON.stringify(probes))throw Error('A monitor that names regions takes its probes from them');
  if (!Array.isArray(probes) || probes.length < 1 || probes.length > 3 || new Set(probes).size !== probes.length || probes.some(p => !['local-a','local-b','local-c'].includes(p))) throw Error('Invalid local probes');
  // Whose External check URL the checks use: the installation's, live (settings), or the monitor's own (src/domain/external-check.server.ts).
  if(input.externalCheck!==undefined&&!['settings','own'].includes(input.externalCheck))throw Error('Invalid external check');
  let assignments;
  if(input.assignments!==undefined){
    if(!input.assignments||typeof input.assignments!=='object'||Array.isArray(input.assignments)||Object.keys(input.assignments).some(p=>!probes.includes(p)))throw Error('Invalid assignments');
    // None at all: a paused check that waits for a location of the owner's (src/domain/check-setup.server.ts).
    assignments=Object.keys(input.assignments).length===0?{}:Object.fromEntries(probes.map(p=>{const a=input.assignments[p];if(typeof a==='string'){if(!/^self-[0-9a-f-]{36}$/.test(a))throw Error('Invalid runner assignment');return [p,{runnerId:a}];}if(!a||typeof a.runnerId!=='string'||!/^self-[0-9a-f-]{36}$/.test(a.runnerId)||(a.networkLabel!==undefined&&(typeof a.networkLabel!=='string'||!a.networkLabel.trim()||a.networkLabel.length>80||/[\x00-\x1f\x7f]/.test(a.networkLabel)))||Object.keys(a).some(k=>!['runnerId','networkLabel','canaryUrl','region'].includes(k))||a.region!==undefined&&!REGION_IDS.includes(a.region))throw Error('Invalid runner assignment');return [p,{runnerId:a.runnerId,...(a.region?{region:a.region}:{}),...(a.networkLabel?{networkLabel:a.networkLabel}:{}),...(a.canaryUrl?{canaryUrl:publicTarget(a.canaryUrl).href}:{})}]}));
  }
  if(protocol&&input.assertions!==undefined&&(!input.assertions||typeof input.assertions!=='object'||Array.isArray(input.assertions)||Object.keys(input.assertions).some(k=>k!=='latencyMs')))throw Error('A TCP, UDP, ping, DNS, TLS or domain monitor takes only a latencyMs assertion');
  if(type==='mail'&&input.assertions&&Object.keys(input.assertions).length)throw Error('Mail checks use their saved protocol requirements');
  if(type==='ping'&&input.assertions&&Object.keys(input.assertions).length)throw Error('Ping thresholds belong in ping.maxLossPercent and ping.maxRttMs');
  const assertions = input.assertions ?? (protocol?{}:{ status: 200 });
  if (!assertions || typeof assertions !== 'object' || Array.isArray(assertions) || Object.keys(assertions).some(k => !Object.hasOwn(HTTP_ASSERTIONS,k))) throw Error(`Invalid assertions: use an object with any of ${Object.keys(HTTP_ASSERTIONS).join(', ')}`);
  if(!protocol)validateStatus(assertions.status ?? 200);
  if(type==='keyword'&&![assertions.bodyIncludes,assertions.bodyExcludes].some(value=>typeof value==='string'&&value.length))throw Error('A keyword check needs Page contains or Page does not contain');
  if(type==='heartbeat'&&Object.keys(assertions).some(k=>k!=='status'))throw Error('Heartbeat cannot have HTTP assertions');
  if (assertions.bodyIncludes !== undefined && (typeof assertions.bodyIncludes !== 'string' || assertions.bodyIncludes.length > 200)) throw Error('Invalid body assertion');
  if (assertions.bodyExcludes !== undefined && (typeof assertions.bodyExcludes !== 'string' || assertions.bodyExcludes.length > 200)) throw Error('Invalid body absence assertion');
  if (assertions.bodyRegex !== undefined) compileBodyRegex(assertionObject(assertions.bodyRegex,'bodyRegex'));
  if (assertions.header !== undefined && (!assertionObject(assertions.header, 'header') || !/^[a-zA-Z0-9-]{1,80}$/.test(assertions.header.name) || typeof assertions.header.equals !== 'string' || assertions.header.equals.length > 200)) throw Error('Invalid header assertion');
  if (assertions.json !== undefined) {
    const json=assertionObject(assertions.json, 'json');
    validateJsonPath(json.path);
    if(!['string','number','boolean'].includes(typeof json.equals)||typeof json.equals==='number'&&!Number.isFinite(json.equals))throw Error('Invalid JSON assertion: equals must be a string, number or boolean.');
  }
  if (assertions.latencyMs !== undefined) integer(assertions.latencyMs, 1, 10000, 'latency assertion');
  let flow;
  if(type==='flow'){
    if(input.flow===undefined)throw Error('A flow monitor needs its flow: intent, steps and required outcomes');
    // A synthetic flow may only visit granted local addresses; a public flow only public targets.
    const synthetic=value=>{if(typeof value!=='string'||value.length>2048||!/^http:\/\/127\.0\.0\.1:[0-9]+\//.test(value))throw Error('Invalid URL');const v=new URL(value);if(v.hostname!=='127.0.0.1'||v.username||v.password||v.hash||v.search||!grants.includes(Number(v.port)))throw Error(LOCAL_GRANT_REFUSAL);return v.href};
    flow=validateFlow(input.flow,{network,startUrl:u.href,synthetic});
    if(probes.length>2)throw Error('A flow runs on at most two probes');
  }
  const pagespeed=type==='pagespeed'?validatePageSpeed(input.pagespeed):undefined;
  if(pagespeed&&probes.length>2)throw Error('A page-speed check runs on at most two probes');
  const api=type==='api'?validateApiTransaction(input.api,{network,startUrl:u.href}):undefined;
  const maintenanceWindows=validateMaintenanceWindows(input.maintenanceWindows);
  const timing=PROTOCOL_TIMING[type];
  const slow=normalizeSlow(input.slow,probes,type);
  const timeout=input.timeoutMs??(timing?timing.timeout[2]:['api','mail'].includes(type)?30000:type==='flow'?FLOW_LIMITS.wallMs:type==='pagespeed'?PAGESPEED_LIMITS.wallMs:2000);
  if(slow&&slow.thresholdMs>=timeout)throw Error('Slow threshold must be below the saved request timeout');
  // Default evidence covers the configured cadence, whatever the check type. An explicit window,
  // including one saved by an older revision, remains authoritative.
  const intervalMs=type==='mail'?integer(input.intervalMs??60000,5000,86400000,'mail interval'):type==='api'?integer(input.intervalMs??60000,60000,86400000,'API transaction interval'):timing?integer(input.intervalMs??timing.interval[2],timing.interval[0],timing.interval[1],`interval (${type.toUpperCase()} checks run every ${timing.interval[0]/1000} seconds to ${timing.interval[1]/60000} minutes)`):type==='flow'?integer(input.intervalMs??FLOW_LIMITS.defaultIntervalMs,FLOW_LIMITS.minIntervalMs,86400000,'interval (a flow runs at most every 2 minutes)'):type==='pagespeed'?integer(input.intervalMs??PAGESPEED_LIMITS.minIntervalMs,PAGESPEED_LIMITS.minIntervalMs,86400000,'interval (a page-speed check runs at most every 5 minutes)'):integer(input.intervalMs??60000,5000,86400000,'interval');
  // A flow that runs more often than every 5 minutes has the shorter hard deadline, shared by every page it visits, and all its
  // attempts must fit inside one interval so a run can never overlap the next.
  const flowWallMs=type==='flow'&&intervalMs<FLOW_LIMITS.slowIntervalMs?FLOW_LIMITS.scheduledWallMs:FLOW_LIMITS.wallMs;
  if(type==='flow'){const attempts=(input.retries??0)+1,limit=input.timeoutMs??flowWallMs;if(Number.isInteger(attempts)&&Number.isInteger(limit)&&attempts*limit>intervalMs)throw Error(`A flow's attempts (${attempts} of up to ${limit/1000} s) must fit in its ${intervalMs/1000} s interval so one run never overlaps the next`)}
  // MONITOR-ALARM: an alarm replaces consecutive-run confirmation; a saved alarm carries confirmSlots 1, so only another value conflicts.
  if(input.alarm!==undefined&&input.confirmSlots!==undefined&&input.confirmSlots!==1)throw Error('An alarm confirms the monitor in place of confirmSlots; leave confirmSlots out');
  const alarm=input.alarm===undefined?undefined:validateAlarm(input.alarm,intervalMs);
  const cadenceFreshness=Math.min(86400000,Math.max(180000,(input.intervalMs??60000)*3));
  return { ...(slow?{slow}:{}), ...validateMonitorMetadata(input), name, type, network, ...(privateGrantRef?{privateGrantRef}:{}), url:protocol?settings.url:u?.href??'', ...(protocol?{[type]:settings.settings}:{method}), ...(catalog?{catalog}:{}), ...(request?{request}:{}), ...(tlsTrust?{tlsTrust}:{}), ...(heartbeat?{heartbeat}:{}), ...(flow?{flow}:{}), ...(pagespeed?{pagespeed}:{}), ...(api?{api}:{}), probes, ...(regions?{regions}:{}), ...(assignments?{assignments}:{}), ...(assignments&&input.externalCheck?{externalCheck:input.externalCheck}:{}), assertions:protocol?{...assertions}:{...assertions,status:assertions.status??200}, intervalMs, timeoutMs:['api','mail'].includes(type)?integer(input.timeoutMs??30000,100,60000,'API transaction timeout'):timing?integer(input.timeoutMs??timing.timeout[2],timing.timeout[0],timing.timeout[1],'timeout'):type==='flow'?integer(input.timeoutMs??flowWallMs,FLOW_LIMITS.minTimeoutMs,flowWallMs,`flow time limit (at most ${flowWallMs/1000} seconds${flowWallMs<FLOW_LIMITS.wallMs?', the hard deadline of a journey that runs more often than every 5 minutes':''})`):type==='pagespeed'?integer(input.timeoutMs??PAGESPEED_LIMITS.wallMs,PAGESPEED_LIMITS.minTimeoutMs,PAGESPEED_LIMITS.wallMs,'page-speed time limit'):integer(input.timeoutMs??2000,50,60000,'timeout'), retries:['api','mail'].includes(type)?integer(input.retries??0,0,0,'API transactions cannot automatically replay writes'):type==='flow'?integer(input.retries??0,0,flowWallMs<FLOW_LIMITS.wallMs?0:1,flowWallMs<FLOW_LIMITS.wallMs?'retries (a journey that runs more often than every 5 minutes is one whole run of at most 45 seconds and never retries)':'flow retries'):type==='pagespeed'?integer(input.retries??0,0,0,'A page-speed check keeps its one measured load; it never retries'):integer(input.retries??1,0,2,'retries'), failureQuorum:integer(input.failureQuorum??probes.length,1,probes.length,'failure quorum'), confirmSlots:integer(input.confirmSlots??(alarm?1:2),1,10,'confirmation'), ...(alarm?{alarm}:{}), recoverSlots:integer(input.recoverSlots??2,1,10,'recovery'), freshnessMs:integer(input.freshnessMs??(timing?Math.min(86400000,Math.max(180000,(input.intervalMs??timing.interval[2])*2)):['flow','pagespeed'].includes(type)?Math.min(86400000,Math.max(180000,intervalMs*3)):cadenceFreshness),5000,86400000,'freshness'), enabled:input.enabled === undefined ? true : (()=>{if(typeof input.enabled!=='boolean')throw Error('Invalid enabled flag');return input.enabled;})(), maintenanceUntil:integer(input.maintenanceUntil??0,0,Number.MAX_SAFE_INTEGER,'maintenance end'), ...(input.maintenanceWindows!==undefined?{maintenanceWindows}:{}) };
}
