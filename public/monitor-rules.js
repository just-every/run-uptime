import {REGION_CHOICES} from './location-region.js';
// A monitor's pass/fail rules in plain words: what one check must see (Up when), when the monitor is down (Down when) and
// the locations it is checked from, for the rows of the "Up or down" table on the monitor's page and the list's quiet line.
// Only rules the code applies are named: the agreement between locations is fixed (src/domain/policy.mjs), so it is stated,
// not offered as a setting.
export const quoted=(text,max=40)=>`“${text.length>max?text.slice(0,max-1)+'…':text}”`;
// "3 s", "250 ms": a duration rule's value.
export const responseTime=ms=>ms<1000?`${ms.toLocaleString()} ms`:`${(ms/1000).toLocaleString()} s`;
export const statusText=status=>(Array.isArray(status)?status:[status]).map(code=>String(code).replace(/^(\d{3})-(\d{3})$/,'$1–$2')).join(', ');
export const httpType=definition=>!definition.type||['http','keyword'].includes(definition.type);
// The HTTP rules, one per assertion, in the order they are checked (src/domain/http-assertions.mjs): the assertion key, the
// name the check evidence gives it, the rule's words and its expected value (a chip on the page).
export function httpRules(definition){
 const a=definition.assertions??{},rules=[{key:'status',assertion:'status',label:'Status is',value:statusText(a.status??200)}];
 if(a.bodyIncludes!==undefined)rules.push({key:'bodyIncludes',assertion:'body',label:'Page contains',value:quoted(a.bodyIncludes,200)});
 if(a.bodyExcludes!==undefined)rules.push({key:'bodyExcludes',assertion:'body-absent',label:'Page does not contain',value:quoted(a.bodyExcludes,200)});
 if(a.bodyRegex)rules.push({key:'bodyRegex',assertion:'body-regex',label:'Page matches',value:`/${a.bodyRegex.pattern}/${a.bodyRegex.flags??''}`,mono:true});
 if(a.header)rules.push({key:'header',assertion:'header',label:`Header ${a.header.name} is`,value:quoted(a.header.equals,200)});
 if(a.json)rules.push({key:'json',assertion:'json',label:`JSON ${a.json.path} is`,value:JSON.stringify(a.json.equals)});
 if(a.latencyMs!==undefined)rules.push({key:'latencyMs',assertion:'latency',label:'Responds within',value:responseTime(a.latencyMs)});
 return rules;
}
// A probe pinned to a region (PROBE-001) is named for its region code (eu: Europe), whichever location or the Worker runs it: the
// Worker checks up to three regions, and renaming a location never merges two regional views. The name comes from the validated code,
// never from the saved free-text label. Any other probe is named for its location: the runner's current name (a renamed location
// shows its new name), else the name it had when assigned.
const regionNames=new Map(REGION_CHOICES);
const assignedName=(assignment,runners)=>regionNames.get(assignment.region)??
 runners.find(r=>r.runnerId===assignment.runnerId)?.networkLabel??assignment.networkLabel;
// The names of the locations and regions a monitor checks from.
export function checkedFrom(definition,runners=[]){
 const names=Object.values(definition.assignments??{}).map(a=>assignedName(a,runners)).filter(Boolean);
 return [...new Set(names)];
}
// A probe (local-a) as the location or region it runs from. A revision from before assignments ran every probe on this computer's
// own location.
export function locationNamer(definition,runners=[]){
 return probe=>{const assignment=definition?.assignments?.[probe];return (assignment?assignedName(assignment,runners):definition?.assignments?'No location yet':runners.find(r=>r.builtIn)?.networkLabel)??'Unavailable location'};
}
export const hostOf=url=>{try{return new URL(url).hostname.replace(/^www\./,'')}catch{return url}};
// How an outage is agreed for this revision (src/domain/policy.mjs): two locations, or one while the external check its checks
// use still loads there. A monitor that follows Settings names the URL Settings holds now (m.externalCheck, from the server).
export function agreementRule(m,runners=[]){
 const d=m.definition;
 if(!d.assignments)return `${d.failureQuorum} failing checks agree`;
 if(!Object.keys(d.assignments).length)return 'No location is chosen yet';
 const host=m.externalCheck?.url?hostOf(m.externalCheck.url):'',networks=new Set(Object.values(d.assignments).map(a=>a.networkLabel));
 if(networks.size<2)return host?`Fails from ${checkedFrom(d,runners)[0]} while ${host} still loads there`:`Fails from ${checkedFrom(d,runners)[0]}`;
 return host?`Fails from 2 locations, or from 1 while ${host} still loads there`:'Fails from 2 locations';
}
// Describe the requirement saved with a check. The recent history is bounded,
// so it cannot establish a streak or explain every decision to open an incident.
export function confirmationRule({revision,definition}){
 const {alarm,confirmSlots}=definition??{};
 if(!Number.isSafeInteger(revision)||(!alarm&&!Number.isSafeInteger(confirmSlots)))return 'The confirmation rule for this check is unavailable.';
 let rule;
 if(alarm){
  const {failures,periods,periodMs}=alarm;
  const window=periods===1?`one ${periodMs/1000} s period`:`each of ${periods} consecutive ${periodMs/1000} s periods`;
  rule=`Revision ${revision} used a combined alarm. It required at least ${failures} failed scheduled check${failures===1?'':'s'} in ${window} aligned to the clock.`;
 }else rule=`Revision ${revision} required ${confirmSlots} failed scheduled check${confirmSlots===1?'':'s in a row'} for confirmation.`;
 if(definition.assignments&&definition.type!=='heartbeat')rule+=definition.probes?.length===1
  ?' A failure counts only if the external check also passes.'
  :' For a failure to count, two networks must agree or the external check must pass on the failing network.';
 if(definition.maintenanceUntil||definition.maintenanceWindows?.length)rule+=' Maintenance can suppress new incidents.';
 return rule;
}
// A measured status and the immutable rule it was checked against, shared by incident and attempt evidence.
export function checkReason(check,observation,definition){
 return check.assertion==='status'&&Number.isInteger(observation?.status)&&definition?.assertions?.status!==undefined
  ?`Got ${observation.status}; expected ${statusText(definition.assertions.status)}`:check.reason;
}
export function checkLabel(check,definition){
 return httpType(definition)?httpRules(definition).find(rule=>rule.assertion===check.assertion)?.label??check.assertion.replaceAll(/[-_]/g,' '):check.assertion.replaceAll(/[-_]/g,' ');
}
