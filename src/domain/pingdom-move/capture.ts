import {credential} from '../business-import/credential-shapes.ts'
import {canonical, DefinitionFileError} from '../definitions/format.ts'
import {pingdomImporter} from '../definitions/importers/pingdom.ts'
import {readCheckRoutingFields,refusedRead} from './api-responses.ts'
// @ts-expect-error The native monitor editor shares this JavaScript validator.
import {validateMaintenanceWindows} from '../planned-maintenance/schema.mjs'

export const fail = (message:string):never => { throw new DefinitionFileError(message) }
const list = (value:any, at:string):any[] => Array.isArray(value) ? value : fail(at+' needs an array')
const integer = (value:any) => Number.isSafeInteger(value) && value >= 0
function epoch(value:any, at:string) {
 if (!integer(value) || value > 253402300799) fail(at+' needs Unix seconds')
 return value*1000
}
function sourceId(value:any, at:string):number {
 return integer(value) && value > 0 ? value : fail(at+' needs a positive integer ID')
}
// Pingdom's example groups channels by name. The published schema also permits
// flat arrays distinguished by each target's own fields.
function contactChannels(targets:any, id:number):[string,any[]][] {
 if(!targets || typeof targets!=='object')fail('Expected notification targets on contact '+id)
 if(!Array.isArray(targets))return Object.entries(targets).map(([channel,items])=>[channel,list(items,channel)])
 return targets.map(target=>{
  if(!target || typeof target!=='object' || Array.isArray(target))fail('Invalid target on contact '+id)
  const channel=Object.hasOwn(target,'address')?'email':Object.hasOwn(target,'number')?'sms':'device'
  return [channel,[target]]
 })
}
// DNS domains compare without case. Preserve the source spelling for display
// and keep distinct local parts, which a receiving mail server may distinguish.
function mailboxKey(address:string){
 const host=address.lastIndexOf('@')+1
 return address.slice(0,host)+address.slice(host).toLowerCase()
}
const same = (a:any,b:any) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
function comparisonValue(field:string,value:any){
 if(field==='probe_filters'&&Array.isArray(value))return [...value].sort()
 if(field==='tags'&&Array.isArray(value))return value.map(tag=>tag?.name).sort()
 return value
}
export type Loss = {kind:string,id:number,field:string,reason:string}
const requestFields=['username','password','postdata']

// Retain presence for reconciliation only. In particular, a saved check can contain its actual Basic Auth password.
export function withholdPingdomRequestValues(capture:unknown):unknown {
 if(!capture||typeof capture!=='object'||!('responses' in capture)||!capture.responses||typeof capture.responses!=='object')return capture
 const copy=structuredClone(capture as {responses:Record<string,any>})
 const contacts=copy.responses['/alerting/contacts']
 for(const page of [contacts].flat()){
  if(!Array.isArray(page?.contacts))continue
  for(const contact of page.contacts){
   if(!contact?.notification_targets)continue
   const targets=contact.notification_targets
   if(Array.isArray(targets)){
    contact.notification_targets=targets.map(target=>{
     if(!target||typeof target!=='object'||Array.isArray(target)||Object.hasOwn(target,'address'))return target
     return Object.hasOwn(target,'number')?{number:'[withheld]'}:{}
    })
   }else if(typeof targets==='object'){
    for(const [channel,items] of Object.entries(targets)){
     if(channel!=='email'&&Array.isArray(items))targets[channel]=items.map(()=>({}))
    }
   }
  }
 }
 for(const [path,response] of Object.entries(copy.responses)){
  if(!/^\/checks\/[1-9]\d*$/.test(path))continue
  for(const page of Array.isArray(response)?response:[response]){
   const check=page?.check, http=check?.type?.http, smtp=check?.type?.smtp
   if(check?.custom_message)check.custom_message='[withheld]'
   for(const protocol of [http,smtp])if(protocol&&typeof protocol==='object')for(const key of requestFields)if(protocol[key])protocol[key]='[withheld]'
   if(http?.requestheaders&&Object.keys(http.requestheaders).length){
    const headers=http.requestheaders
    const names=Array.isArray(headers)?headers.map(value=>typeof value==='string'?value.split(':',1)[0]:''):Object.keys(headers)
    http.requestheaders=names.every(name=>/^user-agent$/i.test(name))?['User-Agent: [withheld]']:['[withheld]']
   }
  }
 }
 return copy
}
export function readMove(capture:any) {
 if (capture?.format !== 'pingdom-api-3.1' || !capture.responses || Array.isArray(capture.responses)) fail('Expected saved Pingdom API 3.1 responses')
 for(const key of Object.keys(capture))if(!['format','capturedAt','responses','savedSettings'].includes(key))fail('Unsupported field in capture envelope')
 const capturedAt=epoch(capture.capturedAt,'capturedAt'), responses=capture.responses
 const losses:Loss[]=[], used=new Set<string>(), duplicates={checks:0,contacts:0,teams:0,windows:0,states:0,targets:0}
 const heldTargets:{source:number;channel:'sms';status:'held';sourceEnabled:boolean}[]=[]
 const note=(kind:string,id:number,field:string,reason:string)=>{losses.push({kind,id,field,reason})}
 function fields(row:any,allowed:string[],kind:string,id:number,prefix='') {
  for(const key of Object.keys(row)) if(!allowed.includes(key)) note(kind,id,prefix+key,'No native mapping for this field')
 }
 function pages(path:string) {
  used.add(path)
  const page=responses[path]
  if (!page || Array.isArray(page) && !page.length) fail('Missing saved response for '+path)
  return Array.isArray(page)?page:[page]
 }
 function unique(rows:any[],kind:'checks'|'contacts'|'teams'|'windows') {
  const byId=new Map<number,any>()
  for(const row of rows) {
   const id=sourceId(row?.id,kind)
   if (byId.has(id)) {
    if(!same(byId.get(id),row)) fail('Conflicting '+kind+' ID '+id)
    duplicates[kind]++
   } else byId.set(id,row)
  }
  return [...byId.values()]
 }
 const checkPages=pages('/checks')
 const summaries=unique(checkPages.flatMap(p=>list(p.checks,'checks')),'checks')
 for(const page of checkPages) if(page.counts && page.counts.total!==summaries.length) fail('Incomplete /checks listing')
 if(!summaries.length || summaries.length>500) fail('Supply 1–500 distinct checks')
 const contacts=unique(pages('/alerting/contacts').flatMap(p=>list(p.contacts,'contacts')),'contacts').map(c=>{
  fields(c,['id','name','paused','notification_targets','type','owner','teams'],'contact',c.id)
  if(typeof c.paused!=='boolean'||typeof c.name!=='string'||!c.name.trim()||c.name.length>100)fail('Invalid name or pause state on contact '+c.id)
  if(c.type==='user'||c.owner)note('contact',c.id,'type/owner','Contact preferences only. Source login and ownership confer no local access')
  if(c.teams?.length) note('contact',c.id,'teams','Source team membership has no native operator identity')
  const targets=c.notification_targets
  const emails=new Map<string,{address:string,severities:Set<string>}>()
  for(const [channel,items] of contactChannels(targets,c.id)) for(const t of items){
   if(channel!=='email'){
    if(channel==='sms')heldTargets.push({source:c.id,channel,status:'held',sourceEnabled:!c.paused})
    note('contact',c.id,channel,'No portable destination for this channel');continue
   }
   const severity=String(t?.severity??'').toUpperCase()
   if(typeof t?.address!=='string'||!['HIGH','LOW'].includes(severity))fail('Invalid email target or severity on contact '+c.id)
   fields(t,['address','severity'],'contact',c.id,'notification_targets.email.')
   const key=mailboxKey(t.address)
   const email=emails.get(key)??{address:t.address,severities:new Set<string>()}
   if(email.severities.has(severity))duplicates.targets++
   email.severities.add(severity)
   emails.set(key,email)
  }
  if(!emails.size)note('contact',c.id,'notification_targets','No portable email destination was supplied')
  return {id:c.id,name:c.name,enabled:!c.paused,emails}
 })
 const teams=new Map<number,number[]>()
 if(Object.hasOwn(responses,'/alerting/teams')){
  for(const team of unique(pages('/alerting/teams').flatMap(p=>list(p.teams,'teams')),'teams')){
   fields(team,['id','name','members'],'team',team.id)
   teams.set(team.id,list(team.members,'team.members').map(m=>sourceId(m?.id,'team member')))
   note('team',team.id,'members','Saved team membership expands to individual contact targets on each check')
  }
 }
 const checksById=new Set(summaries.map(c=>c.id))
 // A read key can be refused GET /maintenance (403). The windows are then unknown, not absent: the move
 // carries none and the preview says so. A missing response is still refused.
 const unknown:string[]=[]
 if(!Object.hasOwn(responses,'/maintenance'))fail('Missing saved response for /maintenance. If Pingdom refused the read (HTTP 403), save its error response as /maintenance')
 const maintenanceRefused=refusedRead(responses['/maintenance'])
 if(maintenanceRefused){used.add('/maintenance');unknown.push('maintenance windows: unknown (Pingdom refused the read)')}
 const windows:any[]=[], byMonitor=new Map<number,any[]>()
 for(const w of maintenanceRefused?[]:unique(pages('/maintenance').flatMap(p=>list(p.maintenance,'maintenance')),'windows')){
  fields(w,['id','description','from','to','effectiveto','recurrencetype','repeatevery','checks'],'window',w.id)
  const from=epoch(w.from,'maintenance.from'),to=epoch(w.to,'maintenance.to'),end=epoch(w.effectiveto??w.to,'maintenance.effectiveto')
  const base={id:'pingdom-'+w.id,name:w.description,timeZone:'UTC',mode:'pause'}
  let window:any={...base,startsAt:from,endsAt:to}
  if(w.recurrencetype!=='none'){
   if(!['day','week'].includes(w.recurrencetype)||w.repeatevery!==1||from%60000||to%60000||end<to)fail('Window '+w.id+' needs explicit occurrences for this recurrence')
   const start=new Date(from),weekdays=w.recurrencetype==='day'?[0,1,2,3,4,5,6]:[start.getUTCDay()]
   const lastStart=end-(to-from),day=86400000
   const lastDate=lastStart-(lastStart%day<from%day?day:0)
   note('window',w.id,'recurrencetype','Recurrence uses the recorded UTC instants. The API supplies no wall-clock timezone')
   window={...base,weekly:{weekdays,localTime:start.toISOString().slice(11,16),durationMinutes:(to-from)/60000,fromDate:start.toISOString().slice(0,10),untilDate:new Date(lastDate).toISOString().slice(0,10)}}
  }
  // One window that cannot be held here does not keep the company's checks out. It is left out, named with its reason.
  try{validateMaintenanceWindows([window])}
  catch(error){
   note('window',w.id,'left out',`"${String(w.description??'').slice(0,100)}" was not brought in, so its checks run and alert during it. ${(error as Error).message}. Plan it in Uptime after the move`)
   continue
  }
  windows.push(w)
  if(w.checks?.tms?.length)note('window',w.id,'checks.tms','Transaction checks have no uptime monitor')
  for(const id of new Set(list(w.checks?.uptime,'maintenance.checks.uptime'))){
   if(!checksById.has(id))fail('Window '+w.id+' references missing check '+id)
   byMonitor.set(id,[...(byMonitor.get(id)??[]),window])
  }
 }
 const checks=summaries.map(summary=>{
  const id=summary.id,path='/checks/'+id
  const details=summary.type==='ping'&&!responses[path]?[]:pages(path).map(p=>p.check)
  if(details.some(d=>!same(d,details[0])))fail('Conflicting check details for '+id)
  const detail=details.length?details[0]:{}
  if(!detail||detail.id!==undefined&&detail.id!==id)fail('Mismatched detail for check '+id)
  const saved=capture.savedSettings?.[id]??{}, check={...summary,...detail}
  const evidenceRows=[summary,detail,saved].map(row=>({...row,...readCheckRoutingFields(row,id)}))
  // A changing live status is expected during extraction. A change to whether a
  // monitor runs, or to its configuration, needs one consistent capture.
  const reviewedFields=['name','hostname','resolution','tags','severity','userids','teamids','probe_filters','sendnotificationwhendown','notifyagainevery','notifywhenbackup']
  for(const field of reviewedFields){
   const evidence=evidenceRows.filter(row=>Object.hasOwn(row,field)).map(row=>comparisonValue(field,row[field]))
   if(evidence.some(value=>!same(value,evidence[0])))fail('Check '+id+' has conflicting '+field+' settings')
  }
  if(summary.status!==undefined && detail.status!==undefined && (summary.status==='paused')!==(detail.status==='paused'))
   fail('Check '+id+' has conflicting status (paused or active)')
  if(summary.type==='ping'&&check.type==='ping')check.type={ping:{}}
  if(!check.type||Object.keys(check.type).length!==1||!Object.hasOwn(check.type,summary.type))fail('Mismatched protocol for check '+id)
  if(!['up','down','unknown','unconfirmed_down','paused'].includes(check.status))fail('Missing or invalid status on check '+id)
  const common=['id','name','type','hostname','resolution','status','tags','probe_filters','sendnotificationwhendown','notifyagainevery','notifywhenbackup','userids','teamids','teams','severity','severity_level','custom_message','integrationids']
  const statusFields=['created','lastdownend','lastdownstart','lasterrortime','lastresponsetime','lasttesttime','ipv6','responsetime_threshold']
  const topLevelHttp=summary.type==='http'?['url','verify_certificate']:[]
  fields(summary,[...common,...statusFields,...topLevelHttp],'check',id)
  fields(detail,[...common,...statusFields,...topLevelHttp],'check',id)
  fields(saved,['httpStatus','userids','teamids','severity','probe_filters','sendnotificationwhendown','notifyagainevery','notifywhenbackup'],'check',id,'savedSettings.')
  if(!Array.isArray(check.tags))fail('Check '+id+' needs its saved tags (an empty list for no tags)')
  for(const tag of check.tags)if(tag.type!==undefined||tag.count!==undefined){note('check',id,'tags.type/count','Names become labels. Pingdom tag metadata stays at source');break}
  if(check.integrationids?.length)note('check',id,'integrationids','Integrations are not contact IDs or portable delivery credentials')
  if(check.custom_message)note('check',id,'custom_message','No per-check delivery template. Linked material is never fetched')
  const protocol=check.type[summary.type]
  const headers=summary.type==='http'?protocol.requestheaders:undefined
  const headerNames=headers&&typeof headers==='object'?(Array.isArray(headers)?headers.map((value:unknown)=>typeof value==='string'?value.split(':',1)[0]:''):Object.keys(headers)):[]
  const requestHeld=(summary.type==='http'||summary.type==='smtp')&&(requestFields.some(key=>Boolean(protocol[key]))||headerNames.some((name:string)=>!/^user-agent$/i.test(name)))
  if(headerNames.length)note('check',id,'requestheaders','Source headers are withheld. The native runner has its own User-Agent')
  if(requestHeld)note('check',id,'request','Check held paused until required request credentials, headers or body are configured locally')
  const supported:Record<string,string[]>={http:['url','port','encryption','verify_certificate','shouldcontain','shouldnotcontain'],tcp:['port','stringtoexpect'],ping:[],dns:['nameserver','expectedip'],smtp:['port','encryption']}
  if(!supported[summary.type])fail('Unsupported check protocol on '+id+': '+summary.type)
  for(const [key,value] of Object.entries(protocol)){
   if(supported[summary.type].includes(key))continue
   const unusedHttp=summary.type==='http'&&(
    (requestFields.includes(key)&&typeof value==='string')||
    (key==='requestheaders'&&value!==null&&typeof value==='object')||
    (key==='ssl_down_days_before'&&value===0))
   const unusedTcp=summary.type==='tcp'&&key==='stringtosend'&&value===''
   const unusedSmtp=summary.type==='smtp'&&(requestFields.includes(key)&&typeof value==='string'||key==='stringtoexpect'&&value==='')
   if(!unusedHttp&&!unusedTcp&&!unusedSmtp)fail('Check '+id+' needs separate review for '+summary.type+'.'+key)
  }
  if(protocol.shouldcontain&&protocol.shouldnotcontain)fail('Conflicting keyword conditions on '+id)
  if(check.ipv6||check.responsetime_threshold)fail('Check '+id+' requires an unsupported address family or response-time rule')
  const filters=check.probe_filters??saved.probe_filters??(!capture.savedSettings?[]:undefined), policy={...evidenceRows[2],...evidenceRows[0],...evidenceRows[1],type:check.type}
  if(!Array.isArray(filters)||filters.some((f:any)=>typeof f!=='string'||!/^region:\s*[A-Za-z]+$/.test(f)))fail('Supply probe_filters (an empty list for no region selection) on '+id)
  const settings={...protocol}
  if(summary.type==='http'||summary.type==='smtp')for(const key of [...requestFields,'requestheaders'])delete settings[key]
  const mapped=pingdomImporter.map({index:0,label:'Pingdom check '+id,value:{...policy,type:{[summary.type]:settings},probe_filters:[]}})
  if(!('definition' in mapped))fail('Check '+id+': '+('refused' in mapped?mapped.refused:mapped.unsupported))
  const definition:any={...(mapped as {definition:any}).definition,maintenanceWindows:byMonitor.get(id)??[],recoverSlots:1}
  if(requestHeld)definition.enabled=false
  // The check names where its withheld values go, so switching it on can never send the request without them.
  if(requestHeld&&summary.type==='http')definition.request={credentialRef:'pingdom-'+id}
  if(summary.type==='http'&&protocol.postdata)definition.method='POST'
  if(credential(definition))fail('Check '+id+' contains credential material in a stored field')
  if(saved.httpStatus!==undefined && (summary.type!=='http'||!Number.isInteger(saved.httpStatus)||saved.httpStatus<100||saved.httpStatus>599))
   fail('A reviewed HTTP status must be an exact status code on an HTTP check: '+id)
  if(summary.type==='http')definition.assertions={...definition.assertions,status:saved.httpStatus??200}
  const down=policy.sendnotificationwhendown,repeat=policy.notifyagainevery,recovery=policy.notifywhenbackup
  if(!integer(down)||down<1||down>10||!integer(repeat)||typeof recovery!=='boolean')fail('Missing or unsupported alert timing for '+id)
  const omittedDirect=policy.userids===undefined&&!capture.savedSettings
  if(omittedDirect&&contacts.length)note('rule',id,'userids','No direct recipient IDs in the source response. Verify the source selection before enabling this held route')
  const recipients=policy.userids??(contacts.length===0||omittedDirect?'':undefined)
  if(typeof recipients!=='string'||!/^([1-9]\d*(,[1-9]\d*)*)?$/.test(recipients))fail('Supply saved userids (empty for no recipients) on '+id)
  const recipientIds=new Set<number>(recipients.split(',').filter(Boolean).map(Number))
  const omittedTeams=policy.teamids===undefined&&!capture.savedSettings
  if(omittedTeams&&teams.size)note('rule',id,'teams','No teams in the detail response. Use include_teams=true to verify team recipients before enabling this held route')
  const selectedTeams=policy.teamids??(used.has('/alerting/teams')&&teams.size===0||omittedTeams?'':undefined)
  if(typeof selectedTeams!=='string'||!/^([1-9]\d*(,[1-9]\d*)*)?$/.test(selectedTeams))fail('Supply saved teamids (empty for no teams) on '+id)
  for(const teamId of selectedTeams.split(',').filter(Boolean).map(Number)){
   const members=teams.get(teamId)
   if(!members)fail('Check '+id+' needs saved membership for team '+teamId)
   for(const member of members!)recipientIds.add(member)
  }
  const severity=String(policy.severity??'').toUpperCase()
  if(!['HIGH','LOW'].includes(severity)&&recipientIds.size)fail('Supply saved alert severity for '+id+' from the check list with include_severity=true')
  const states=new Map<number,{from:number,to:number,status:string}>()
  for(const p of pages('/summary.outage/'+id))for(const s of list(p.summary?.states,'summary.states')){
   const from=epoch(s.timefrom,'timefrom'),to=epoch(s.timeto,'timeto')
   if(to<=from||to>capturedAt||!['up','down','unknown'].includes(s.status))fail('Invalid history interval for '+id)
   fields(s,['timefrom','timeto','status'],'history',id)
   const row={from,to,status:s.status}
   if(states.has(from)){if(!same(states.get(from),row))fail('Conflicting history interval for '+id);duplicates.states++}else states.set(from,row)
  }
  const history=[...states.values()].sort((a,b)=>a.from-b.from)
  if(history.some((s,i)=>i>0&&s.from<history[i-1].to))fail('Overlapping history intervals for '+id)
  return {id,definition,status:check.status,filters,requestHeld,recipients:[...recipientIds],severity,repeatMinutes:repeat*check.resolution,recovery,history}
 })
 for(const key of Object.keys(responses))if(!used.has(key))fail('Unsupported response path: '+key)
 for(const key of Object.keys(capture.savedSettings??{}))if(!checksById.has(Number(key)))fail('Settings reference a missing check')
 return {capturedAt,contacts,teams,windows,maintenanceRefused,unknown,checks,duplicates,losses,heldTargets}
}
