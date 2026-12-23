import {DEFINITION_MONITORS,DefinitionFileError,boundEntries,jsonValues} from '../format.ts'
import type {Importer,Mapping} from './types.ts'
import {thirdPartyService} from './third-party.ts'
import {QUIET_FIELDS,stateNotes} from './betterstack-notes.ts'
// Saved monitor resources: https://betterstack.com/docs/uptime/api/list-all-existing-monitors/
// Field semantics/defaults: https://betterstack.com/docs/uptime/api/create-a-new-monitor/
// Read 23 October 2026. This reader never calls a provider or carries source request secrets.
const present=(v:any)=>v!==undefined&&v!==null&&v!==''&&v!==false&&!(Array.isArray(v)&&!v.length)
// Better Stack's region codes as Uptime's own (src/domain/region.mjs).
const PLACES={us:['na','North America'],eu:['eu','Europe'],as:['apac','Asia-Pacific']} as const
const named=(value:any)=>typeof value.attributes.pronounceable_name==='string'&&value.attributes.pronounceable_name.trim()?` (“${value.attributes.pronounceable_name.trim().slice(0,100)}”)`:''
function records(text:string){
 const values=jsonValues(text,'Better Stack monitor file'),pages=values.length===1&&Array.isArray(values[0])?values[0] as any[]:values
 if(!pages.length||pages.some((p:any)=>!p||!Array.isArray(p.data)||!p.data.length||p.data.some((r:any)=>r?.type!=='monitor'||!r.attributes)))throw new DefinitionFileError('Use saved Better Stack pages containing monitor resources. Save heartbeat and status-page resources separately.')
 return pages.flatMap((p:any)=>p.data)
}
// A site's certificate reminder is a TLS monitor of its own in Uptime. Each is an entry after all monitors, with an id derived
// from its monitor's, so no monitor's own identity moves; two monitors of one site with the same day and state warn once.
const warned=(a:any)=>a.ssl_expiration>0&&typeof a.pronounceable_name==='string'&&a.pronounceable_name.trim()&&/^https:/i.test(String(a.url))&&URL.canParse(a.url)
const siteOf=({attributes:a}:any)=>warned(a)?JSON.stringify([new URL(a.url).host,a.ssl_expiration,a.paused===true]):null
function certificates(monitors:any[]){
 const found:{at:string;value:any}[]=[]
 for(const m of monitors){
  const at=present(m.id)?siteOf(m):null
  if(at&&!found.some(c=>c.at===at))found.push({at,value:{...m,id:`${m.id}:tls`,certificateSource:true,attributes:{...m.attributes,pronounceable_name:`${m.attributes.pronounceable_name.trim().slice(0,85)} – certificate`}}})
 }
 // A file at the size limit keeps every monitor; its reminders are then named, not added.
 return monitors.length+found.length>DEFINITION_MONITORS?[]:found
}
function certificateCheck(a:any):Mapping{
 const url=new URL(a.url)
 return {definition:{name:a.pronounceable_name,type:'tls',tls:{host:url.hostname,port:Number(url.port)||443,warnDays:[a.ssl_expiration]},enabled:false,intervalMs:3600000,freshnessMs:10800000,timeoutMs:10000,probes:['local-a'],failureQuorum:1,retries:0,confirmSlots:2,recoverSlots:2,assertions:{}},
  differences:[...stateNotes({paused:a.paused,paused_at:a.paused_at,policy_id:a.expiration_policy_id??a.policy_id}),`Better Stack's certificate reminder is a TLS monitor of its own in Uptime. It warns ${a.ssl_expiration} days before expiry, checks once an hour, and also fails when the certificate is not trusted or the host cannot be reached.`]}
}
function map(value:any,companion=false):Mapping{
 const a=value.attributes,kind=a.monitor_type
 if(typeof a.url!=='string'||typeof a.pronounceable_name!=='string'||!a.pronounceable_name.trim())return {refused:'Better Stack monitor requires url and pronounceable_name.'}
 const third=thirdPartyService(a.url,a.pronounceable_name)
 if(third&&'definition' in third)return {definition:third.definition,differences:[...third.differences,'Better Stack regions, groups, contacts, maintenance and history require separate review.']}
 const handoffs:Record<string,string>={playwright:'browser or multi-step checks',udp:'UDP payload and response bytes',dns:'DNS resolver and answer criteria',smtp:'mail protocol and credentials',pop:'mail protocol and credentials',imap:'mail protocol and credentials'}
 if(!['status','expected_status_code','keyword','keyword_absence','ping','tcp'].includes(kind))return {unsupported:`Better Stack ${String(kind)} needs reviewed ${handoffs[kind]??'monitor-type'} conversion; it is not reduced to an HTTP check.${['smtp','pop','imap'].includes(kind)?` To watch that the port answers, add a TCP monitor for ${a.url.slice(0,200)}${a.port?` port ${String(a.port).slice(0,20)}`:''}; a mail monitor needs a private runner.`:''}`,differences:stateNotes(a)}
 if(!Number.isInteger(a.check_frequency)||a.check_frequency<5||a.check_frequency>86400)return {refused:'Better Stack check_frequency must be whole seconds from 5 to 86400.'}
 const protocol=['ping','tcp'].includes(kind),sourceTimeout=a.request_timeout??(protocol?5000:30)
 if(!Number.isInteger(sourceTimeout)||sourceTimeout<=0)return {refused:'Better Stack request_timeout must be a positive whole number.'}
 // A slow page that is healthy at the source must not arrive failing: a web check keeps up to Uptime's 60 s.
 const timeoutMs=Math.max(kind==='ping'?8000:50,Math.min(protocol?10000:60000,sourceTimeout*(protocol?1:1000)))
 const blocked=['auth_username','auth_password','request_headers','request_body','proxy_url','proxy_username','proxy_password'].filter(key=>present(a[key]))
 if(blocked.length)return {unsupported:`Better Stack ${kind}: ${blocked.join(', ')} need a request credential kept on your runner; no request values are copied.`,differences:stateNotes(a)}
 if(a.verify_ssl!==undefined&&typeof a.verify_ssl!=='boolean')return {refused:'Better Stack verify_ssl must be a boolean.'}
 const regions=a.regions==null||Array.isArray(a.regions)&&!a.regions.length?['us','eu','as','au']:a.regions
 if(!Array.isArray(regions)||regions.some((r:any)=>!['us','eu','as','au'].includes(r))||new Set(regions).size!==regions.length)return {refused:'Better Stack regions must name distinct documented us, eu, as or au regions.'}
 const group=a.monitor_group_id
 if(group!=null&&!(typeof group==='string'&&/^\d+$/.test(group)||Number.isSafeInteger(group)&&group>0))return {refused:'Better Stack monitor_group_id must be a group identifier.'}
 const differences=[...stateNotes(a),`Imported paused. check_frequency ${a.check_frequency} seconds becomes ${a.check_frequency*1000} ms; request_timeout ${sourceTimeout} ${protocol?'milliseconds':'seconds'} becomes ${timeoutMs} ms.`,'Confirmation and recovery use two scheduled results, with no retries. Source history is not transferred.',...(third&&'notes' in third?third.notes:[])]
 if(group!=null)differences.push(`Group ${group} becomes a label; the saved monitor page supplies its identifier, not its name or membership settings.`)
 // Better Stack saves -1 or null for a reminder that is off.
 if(a.ssl_expiration>0&&!companion)differences.push(`Better Stack warned ${a.ssl_expiration} days before the certificate expired. Add a TLS monitor for this host with that warning day.`)
 if(a.domain_expiration>0)differences.push(`Better Stack warned ${a.domain_expiration} days before the domain name expired. Add a domain monitor for the registered name with that warning day.`)
 if(a.effective_check_frequency!==undefined&&a.effective_check_frequency!==a.check_frequency)differences.push(`effective_check_frequency is ${a.effective_check_frequency}; the saved requested frequency is ${a.check_frequency}. Review the source frequency reason before enabling.`)
 if(a.follow_redirects===false&&!protocol)differences.push('Better Stack did not follow redirects; Uptime follows them, validating each hop.')
 const mapped=new Set([...QUIET_FIELDS,'follow_redirects','ssl_expiration','domain_expiration','expiration_policy_id','url','pronounceable_name','monitor_type','check_frequency','request_timeout','regions','monitor_group_id','verify_ssl','http_method','required_keyword','expected_status_codes','port'])
 if(kind==='ping')mapped.add('ip_version')
 for(const key of Object.keys(a))if(!mapped.has(key)&&present(a[key]))differences.push(`Source field ${key} is not converted; retain it for review before cutover.`)
 // Uptime's own regions; it has none in Australia, so au stays a label and is named.
 const own=regions.filter((r:string)=>r!=='au').map((r:string)=>PLACES[r as keyof typeof PLACES]),australia=regions.includes('au')?' Region au has no Uptime region: nothing checks from Australia.':''
 const places={regions:own.map(([id]:readonly string[])=>id),kept:`Better Stack checked from ${regions.join(', ')}. Uptime checks from ${own.map(([,name]:readonly string[])=>name).join(', ')}${own.length>1?`, and counts a failure when ${Math.floor(own.length/2)+1} of the ${own.length} regions see it`:''}.${australia}`,
  lost:regions.map((r:string)=>`Region ${r} is retained as a label; no installed geographic location matches it. Assign and verify your own runner location before enabling.`)}
 const common={name:a.pronounceable_name,enabled:false,intervalMs:a.check_frequency*1000,timeoutMs,probes:['local-a'],failureQuorum:1,retries:0,confirmSlots:2,recoverSlots:2,freshnessMs:Math.min(86400000,Math.max(180000,a.check_frequency*3000)),tags:regions.map((r:string)=>`betterstack-region:${r}`),...(group==null?{}:{group:`Better Stack group ${group}`})}
 if(kind==='ping'){
  if(a.ip_version!=null&&!['ipv4','ipv6'].includes(a.ip_version))return {refused:'Better Stack ip_version must be ipv4, ipv6 or null.'}
  differences.push('Ping uses one family, three packets, zero allowed loss and 1000 ms RTT; review this against the source ping policy. An unspecified source family becomes IPv4, not dual-stack.')
  return {definition:{...common,type:'ping',ping:{host:a.url,family:a.ip_version==='ipv6'?6:4},assertions:{}},differences,places:{...places,regions:[]}}
 }
 if(kind==='tcp'){
  if(typeof a.port!=='string'||!/^\d+$/.test(a.port))return {unsupported:'Better Stack TCP requires one explicit port; multi-port checks need separate TCP monitors.'}
  differences.push('TCP performs one connection check and sends no payload; source banner criteria are not inferred.')
  return {definition:{...common,type:'tcp',tcp:{host:a.url,port:Number(a.port)},assertions:{}},differences,places:{...places,regions:[]}}
 }
 const method=typeof a.http_method==='string'?a.http_method.toUpperCase():'GET'
 if(!['GET','HEAD','POST','PUT','PATCH','OPTIONS'].includes(method))return {refused:'Better Stack http_method is not a request method Uptime supports.'}
 const assertions:Record<string,unknown>={status:['2xx']}
 if(kind==='expected_status_code'){
  if(!Array.isArray(a.expected_status_codes)||!a.expected_status_codes.length||a.expected_status_codes.some((n:any)=>!Number.isInteger(n)||n<100||n>599))return {refused:'Better Stack expected_status_codes must contain explicit HTTP status codes.'}
  assertions.status=a.expected_status_codes
 }
 if(kind==='keyword'||kind==='keyword_absence'){
  if(method==='HEAD')return {refused:'Better Stack keyword checks require a response body; HEAD is not a valid keyword method.'}
  differences.push('The required keyword becomes a literal, case-sensitive Uptime body assertion and also requires a 2xx response; review source matching and status behavior before enabling.')
  if(typeof a.required_keyword!=='string'||!a.required_keyword)return {refused:'Better Stack keyword checks require required_keyword.'}
  assertions[kind==='keyword'?'bodyIncludes':'bodyExcludes']=a.required_keyword
 }
 if(a.verify_ssl===false)differences.push('The explicit source SSL verification exception applies only to the initial HTTPS origin and requires a private runner; it grants no credential authority.')
 return {definition:{...common,type:kind.startsWith('keyword')?'keyword':'http',url:a.url,method,assertions,...(a.verify_ssl===false?{tlsTrust:{mode:'ignore',acknowledged:true}}:{})},differences,places}
}
export const betterStackMonitorImporter:Importer={source:'betterstack-monitors',label:'Better Stack saved monitor pages',detect(text){try{records(text);return true}catch{return false}},
 entries(text){const own=boundEntries(records(text)),added=certificates(own);return [...own.map((value:any)=>added.some(c=>c.at===siteOf(value))?{...value,certificateCompanion:true}:value),...added.map(c=>c.value)].map((value,index)=>({index,label:`Better Stack monitor ${index+1}${named(value)}`,value}))},
 map({value}){
  const mapped=value.certificateSource?certificateCheck(value.attributes):map(value,value.certificateCompanion),id=value.id
  // Better Stack lets several monitors share a name; the source id tells them apart.
  return 'definition' in mapped&&present(id)?{...mapped,distinctName:`${String(mapped.definition.name).trim().slice(0,70)} (${String(id).slice(0,27)})`}:mapped
 }}
