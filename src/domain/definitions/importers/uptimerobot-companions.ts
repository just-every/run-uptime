import {DEFINITION_MONITORS} from '../format.ts'
import type {Mapping} from './types.ts'
import {dnsRecordTypes} from './uptimerobot-protocol.ts'

// One UptimeRobot monitor can watch what takes more than one Uptime monitor: a site and its certificate's expiry, or
// several DNS record types. Each further one is an entry of its own with a source id derived from its monitor's id, after
// all monitors, so no monitor's own identity moves.
// The default reminder days: https://help.uptimerobot.com/en/articles/11358746 (read 22 December 2026).
const REMINDER_DAYS=[30,14,7]
const stable=(m:any)=>typeof m?.id==='number'||typeof m?.id==='string'&&m.id.trim()
const named=(m:any,suffix:string)=>`${String(m.friendlyName).trim().slice(0,99-suffix.length)} ${suffix}`
export const remindsCertificate=(m:any)=>m?.sslExpirationReminder===true&&typeof m.url==='string'&&/^https:/i.test(m.url)
function warnDays(m:any){
 const days=m.config?.sslExpirationPeriodDays,set=Array.isArray(days)&&days.length?days:REMINDER_DAYS
 return [...new Set<number>(set.filter((day:unknown)=>Number.isInteger(day)&&(day as number)>0))].sort((a,b)=>b-a)
}
function origin(m:any){try{const url=new URL(m.url);return {host:url.hostname,port:Number(url.port)||443}}catch{return null}}

export function companions(monitors:any[]):any[]{
 const found:any[]=[],watched=new Set<string>()
 for(const m of monitors){
  if(!stable(m)||typeof m.friendlyName!=='string'||!m.friendlyName.trim())continue
  for(const type of m.type==='DNS'?dnsRecordTypes(m).slice(1):[])found.push({...m,id:`${m.id}:dns:${type}`,friendlyName:named(m,`(${type})`),config:{dnsRecords:{[type]:m.config.dnsRecords[type]}}})
  const at=remindsCertificate(m)&&['HTTP','KEYWORD','API'].includes(m.type)?origin(m):null
  if(!at)continue
  // Two monitors of one site share a certificate: one check warns once.
  const key=JSON.stringify([at,warnDays(m),m.status==='PAUSED'])
  if(watched.has(key))continue
  watched.add(key)
  found.push({...m,id:`${m.id}:tls`,friendlyName:named(m,'– certificate'),certificateSource:true})
 }
 // A file at the size limit keeps every monitor; its reminders are then named, not added.
 return monitors.length+found.length>DEFINITION_MONITORS?[]:found
}
export function certificateCheck(m:any,common:Record<string,unknown>,differences:string[]):Mapping{
 const days=warnDays(m),kept=days.slice(0,5)
 if(!kept.length)return {unsupported:'This certificate reminder names only the day of expiry; choose earlier days in a new TLS monitor.'}
 if(kept.length<days.length)differences.push(`Uptime warns on at most five days: ${kept.join(', ')} are kept and ${days.slice(5).join(', ')} are not.`)
 differences.push(`UptimeRobot's certificate reminder is a TLS monitor of its own in Uptime. It warns ${kept.join(', ')} days before expiry, checks once an hour, and also fails when the certificate is not trusted or the host cannot be reached.`)
 return {definition:{...common,type:'tls',tls:{...origin(m),warnDays:kept},intervalMs:3600000,freshnessMs:10800000,timeoutMs:10000,probes:['local-a'],failureQuorum:1,assertions:{}},differences}
}
