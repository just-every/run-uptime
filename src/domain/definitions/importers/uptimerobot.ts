// @ts-ignore Shared read-only saved-contact guidance.
import {CONTACT_EXPORT_GUIDANCE} from '../../webhook-contact-import.mjs'
import {DEFINITION_MONITORS,DefinitionFileError,boundEntries,jsonValues} from '../format.ts'
import type {Importer,Mapping,SourceEntry} from './types.ts'
import {thirdPartyService} from './third-party.ts'
import {certificateCheck,companions,remindsCertificate} from './uptimerobot-companions.ts'
import {stateNotes} from './uptimerobot-notes.ts'
import {uptimeRobotProtocol} from './uptimerobot-protocol.ts'

// UptimeRobot API v3 `GET /monitors` responses: {"data": [monitor, ...], "nextLink": string|null}, one page or several
// pages saved one after another (or as one JSON array of pages). Field names follow UptimeRobot's published OpenAPI
// document (https://cdn.uptimerobot.com/api/openapi.yaml, loaded by https://uptimerobot.com/api/v3/). Nothing here
// calls UptimeRobot; the owner supplies the saved responses.
const MIN_INTERVAL_S=5,MAX_INTERVAL_S=86400,MAX_PERIOD_S=2678400,DEFAULT_TIMEOUT_MS=10000,MAX_TIMEOUT_MS=60000,MIN_TIMEOUT_MS=50
// A heartbeat is judged this often, so a missed run is found a minute after its deadline, not a whole period later.
const HEARTBEAT_EVALUATION_MS=60000
const isPage=(value:any)=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Array.isArray(value.data)&&Object.hasOwn(value,'nextLink')
function pages(text:string){
 const values=jsonValues(text,'UptimeRobot file'),flat=values.length===1&&Array.isArray(values[0])?values[0] as unknown[]:values
 if(!flat.length||!flat.every(isPage))throw new DefinitionFileError('This is not an UptimeRobot v3 monitor list: expected one or more saved GET /monitors pages, each {"data": [...], "nextLink": ...}.')
 return flat as {data:unknown[]}[]
}
const seconds=(ms:number)=>`${(ms/1000).toLocaleString('en-US')} s`
const list=(values:string[])=>values.join(', ')
const present=(value:unknown)=>value!==null&&value!==undefined&&value!==''&&!(Array.isArray(value)&&!value.length)&&!(typeof value==='object'&&!Array.isArray(value)&&!Object.keys(value as object).length)

// Preserve the whole accepted set: exact codes, status classes and inclusive ranges. Missing/empty lists use
// UptimeRobot's default 2xx/3xx set; an unrecognised value must never silently narrow or broaden that set.
function expectedStatus(codes:unknown):{status:number|(number|string)[]}|{unsupported:string}{
 if(codes!==undefined&&codes!==null&&!Array.isArray(codes))return {unsupported:'Expected status codes must be a list of exact HTTP codes, classes such as 2xx or ranges such as 200-299.'}
 const values=Array.isArray(codes)&&codes.length?codes:['2xx','3xx'],accepted:(number|string)[]=[]
 for(const value of values){
  if(typeof value==='number'&&Number.isInteger(value)&&value>=100&&value<=599){accepted.push(value);continue}
  if(typeof value==='string'){
   if(/^[1-5][0-9]{2}$/.test(value)){accepted.push(Number(value));continue}
   if(/^[1-5]xx$/.test(value)){accepted.push(value);continue}
   const range=/^([1-5][0-9]{2})-([1-5][0-9]{2})$/.exec(value)
   if(range&&Number(range[1])<=Number(range[2])){accepted.push(value);continue}
  }
  return {unsupported:'Expected status codes include an unsupported value; use exact HTTP codes, classes such as 2xx or ranges such as 200-299.'}
 }
 return {status:accepted.length===1&&typeof accepted[0]==='number'?accepted[0]:accepted}
}

function map(entry:SourceEntry):Mapping{
 const m=entry.value,label=entry.label
 if(!m||typeof m!=='object'||Array.isArray(m))return {refused:`${label} is not a monitor object.`}
 const type=String(m.type??'').toUpperCase(),differences:string[]=[]
 if(!['HTTP','KEYWORD','HEARTBEAT','PORT','PING','DNS'].includes(type)&&!m.certificateSource)return {unsupported:type==='API'?'This importer does not convert API monitors with response assertions. Create an API monitor in Uptime with the same assertions.':`This importer does not convert ${type||'untyped'} monitors. It converts HTTP(S), keyword, port, ping, DNS and heartbeat monitors.`,differences:stateNotes(m)}
 if(typeof m.friendlyName!=='string'||!m.friendlyName.trim())return {refused:`${label} has no friendlyName.`}
 if(typeof m.interval!=='number'||!Number.isFinite(m.interval)||m.interval<=0)return {refused:`${label} has no usable interval.`}
 if(m.interval<MIN_INTERVAL_S)return {unsupported:`Interval ${m.interval} s is below Uptime's ${MIN_INTERVAL_S} s floor.`}
 if(m.interval>(type==='HEARTBEAT'?MAX_PERIOD_S:MAX_INTERVAL_S))return {unsupported:`Interval ${m.interval.toLocaleString('en-US')} s is above Uptime's ${type==='HEARTBEAT'?'31-day':'one-day'} ceiling (${(type==='HEARTBEAT'?MAX_PERIOD_S:MAX_INTERVAL_S).toLocaleString('en-US')} s).`}
 const intervalMs=Math.round(m.interval*1000)
 if(intervalMs!==m.interval*1000)differences.push(`Cadence change: UptimeRobot checked every ${m.interval} s; Uptime checks every ${seconds(intervalMs)}.`)
 const freshnessMs=Math.min(86400000,Math.max(180000,3*intervalMs))
 const tags=[...new Set((Array.isArray(m.tags)?m.tags:[]).map((tag:any)=>typeof tag?.name==='string'?tag.name.trim():'').filter(Boolean))]
 const common={name:m.friendlyName,...(tags.length?{tags}:{}),intervalMs,freshnessMs,retries:1,confirmSlots:2,recoverSlots:2,enabled:false}
 const contacts=Array.isArray(m.assignedAlertContacts)?m.assignedAlertContacts.length:present(m.assignedAlertContacts)?1:0
 for(const [present_,text] of [
  [contacts>0,`${contacts} alert contact${contacts===1?'':'s'} not imported: reconnect destinations locally. Nothing is sent from import.`],
  [present(m.psps),'Status pages are not imported: a public status page is a different product (Lamp).'],
  [present(m.groupId)&&m.groupId!==0,'UptimeRobot groups are not imported.'],
 ] as [boolean,string][])if(present_)differences.push(text)
 differences.unshift(...stateNotes(m))
 if(m.certificateSource)return certificateCheck(m,common,differences)
 if(['PORT','PING','DNS'].includes(type))return uptimeRobotProtocol(type,m,common,differences)
 if(type==='HEARTBEAT'){
  if(m.gracePeriod!==undefined&&(typeof m.gracePeriod!=='number'||!Number.isFinite(m.gracePeriod)||m.gracePeriod<0))return {refused:'Heartbeat grace must be from 0 to 86400 seconds.'}
  const graceMs=Math.round((m.gracePeriod??0)*1000)
  differences.push(`Heartbeat jobs must be repointed: ${typeof m.heartbeatUrl==='string'&&m.heartbeatUrl?m.heartbeatUrl:'the UptimeRobot heartbeat URL'} stops being used. Issue a new Uptime heartbeat token on the monitor page after import; the old URL and token are not imported.`)
  differences.push('Local heartbeat policy: one scheduled missed-deadline result confirms failure and one scheduled success confirms recovery. Source alert delays, repeats and escalation settings are not converted; review them separately before activation.')
  if(!Number.isSafeInteger(graceMs)||graceMs>86400000)return {refused:'Heartbeat grace must be from 0 to 86400 seconds.'}
  differences.push(`Heartbeat schedule: expected period ${intervalMs/1000} seconds plus ${graceMs/1000} seconds grace. Missing that deadline is a missed run.`)
  return {definition:{...common,intervalMs:Math.min(intervalMs,HEARTBEAT_EVALUATION_MS),freshnessMs:180000,type:'heartbeat',heartbeat:{maxAgeMs:intervalMs,graceMs},confirmSlots:1,recoverSlots:1,assertions:{status:200},probes:['local-a'],failureQuorum:1},differences}
 }
 if(contacts)differences.push(CONTACT_EXPORT_GUIDANCE)
 if(typeof m.url!=='string'||!m.url)return {refused:`${label} has no URL.`}
 // DEPENDENCY-002: a monitor of a provider's status address maps onto its catalog entry.
 const third=thirdPartyService(m.url,m.friendlyName)
 if(third&&'definition' in third)return {definition:third.definition,differences:[...third.differences,...differences]}
 let method=String(m.httpMethodType??'HEAD').toUpperCase()
 if(!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(method))return {unsupported:`HTTP method ${method} is not supported.`}
 if(type==='KEYWORD'&&method==='HEAD'){method='GET';differences.push('Keyword checks need the page body: Uptime uses GET where UptimeRobot used HEAD.')}
 const status=expectedStatus(m.successHttpResponseCodes)
 if('unsupported' in status)return {unsupported:status.unsupported}
 const assertions:Record<string,unknown>={status:status.status}
 if(type==='KEYWORD'){
  // ALERT_NOT_EXISTS requires the keyword; ALERT_EXISTS requires its absence.
  const keywordType=String(m.keywordType??'').toUpperCase()
  if(!['ALERT_NOT_EXISTS','ALERT_EXISTS'].includes(keywordType))return {refused:`${label} has no recognised keywordType.`}
  if(typeof m.keywordValue!=='string'||!m.keywordValue)return {refused:`${label} has no keyword.`}
  assertions[keywordType==='ALERT_EXISTS'?'bodyExcludes':'bodyIncludes']=m.keywordValue
  const keywordCase=String(m.keywordCaseType??'').toLowerCase()
  if(['0','caseinsensitive'].includes(keywordCase))differences.push('UptimeRobot matched the keyword ignoring case; Uptime matches it exactly.')
  else if(!['1','casesensitive'].includes(keywordCase))differences.push('UptimeRobot did not specify a recognised keyword case-sensitivity setting; Uptime matches the text exactly. Check the condition before enabling it.')
 }
 const timeoutMs=typeof m.timeout==='number'&&m.timeout>0?Math.round(m.timeout*1000):null
 const chosenTimeout=Math.min(MAX_TIMEOUT_MS,Math.max(MIN_TIMEOUT_MS,timeoutMs??DEFAULT_TIMEOUT_MS))
 if(timeoutMs===null)differences.push(`No timeout was set; Uptime uses ${seconds(chosenTimeout)}.`)
 else if(chosenTimeout!==timeoutMs)differences.push(`Timeout ${seconds(timeoutMs)} becomes ${seconds(chosenTimeout)}, Uptime's ${chosenTimeout===MAX_TIMEOUT_MS?'longest':'shortest'}.`)
 const secrets=[...(present(m.authType)&&String(m.authType).toUpperCase()!=='NONE'||present(m.httpUsername)||present(m.httpPassword)?['authentication']:[]),...(present(m.customHttpHeaders)?['custom request headers']:[]),...(present(m.postValueData)?['the request body']:[])]
 const headerNames=m.customHttpHeaders&&typeof m.customHttpHeaders==='object'&&!Array.isArray(m.customHttpHeaders)?Object.keys(m.customHttpHeaders):[]
 const request=secrets.length?{credentialRef:`uptimerobot-${String(m.id??entry.index+1).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,60)||entry.index+1}`}:undefined
 if(request)differences.push(`Needs a local credential reference “${request.credentialRef}”: ${list(secrets)} ${secrets.length===1?'was':'were'} not imported.${headerNames.length?` Headers to set again: ${list(headerNames.map(name=>name.slice(0,60)))}.`:''}`)
 if(m.checkSSLErrors===false&&/^https:/i.test(m.url))differences.push('Certificate errors were ignored in UptimeRobot. The reviewed exception is preserved for the initial HTTPS origin only, requires a private runner and grants no credential authority.')
 if(m.followRedirections===false)differences.push('UptimeRobot did not follow redirects; Uptime follows them, validating each hop.')
 if(remindsCertificate(m)&&!m.certificateCompanion)differences.push('The certificate expiry reminder is not reproduced: add a TLS monitor for this host.')
 if(m.domainExpirationReminder===true)differences.push('The domain expiry reminder is not reproduced: add a domain monitor for the registered name.')
 const limits=Object.values(m.regionalData?.THRESHOLD??{}).filter((ms):ms is number=>typeof ms==='number'&&ms>0),slowMs=limits.length?Math.max(...limits):m.responseTimeThreshold
 let slow
 if(m.responseTimeThresholdMode==='auto')differences.push('UptimeRobot learned the slow-response threshold itself. Uptime uses a threshold you choose: set one on the monitor.')
 else if(m.responseTimeThresholdMode!=='off'&&Number.isInteger(slowMs)&&slowMs>0){
  if(slowMs<chosenTimeout){slow={thresholdMs:slowMs,mode:'consecutive',slots:1};if(new Set(limits).size>1)differences.push(`UptimeRobot had a slow-response threshold per region; Uptime uses the highest, ${slowMs} ms.`)}
  else differences.push(`The slow-response threshold of ${slowMs} ms is not below the ${chosenTimeout} ms timeout, so it is not imported.`)
 }
 const regions=Array.isArray(m.regionalData?.REGION)?m.regionalData.REGION.map(String):[]
 differences.push(`UptimeRobot's ${regions.length?`${list(regions)} region`:'own'} vantage is not reproduced. Uptime checks from your first location; add a second runner network or a canary URL before enabling it.`)
 if(third&&'notes' in third)differences.push(...third.notes)
 return {definition:{...common,type:type==='KEYWORD'?'keyword':'http',url:m.url,method,assertions,timeoutMs:chosenTimeout,...(slow?{slow}:{}),probes:['local-a'],failureQuorum:1,...(request?{request}:{}),...(m.checkSSLErrors===false&&/^https:/i.test(m.url)?{tlsTrust:{mode:'ignore',acknowledged:true}}:{})},differences}
}

export const uptimeRobotImporter:Importer={
 source:'uptimerobot',label:'UptimeRobot v3 monitor list',
 detect(text){try{pages(text);return true}catch{return false}},
 entries(text){
  const monitors=pages(text).flatMap(page=>page.data)
  if(monitors.length>DEFINITION_MONITORS)boundEntries(monitors)
  const added=companions(monitors),reminded=new Set(added.filter(value=>value.certificateSource).map(value=>new URL(value.url).host))
  const own=monitors.map((value:any)=>remindsCertificate(value)&&URL.canParse(value.url)&&reminded.has(new URL(value.url).host)?{...value,certificateCompanion:true}:value)
  return [...own,...added].map((value:any,index)=>({index,label:`Monitor ${index+1}${typeof value?.friendlyName==='string'&&value.friendlyName.trim()?` (“${value.friendlyName.trim().slice(0,100)}”)`:typeof value?.id==='number'?` (id ${value.id})`:''}`,value}))
 },
 map(entry){
  const mapped=map(entry),id=entry.value?.id
  // UptimeRobot lets several monitors share a name; the source id tells them apart.
  return 'definition' in mapped&&present(id)?{...mapped,distinctName:`${String(mapped.definition.name).trim().slice(0,70)} (${String(id).slice(0,27)})`}:mapped
 },
}
