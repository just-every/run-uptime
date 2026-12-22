import type {Mapping} from './types.ts'
// @ts-ignore Shared record types of the DNS check.
import {RECORD_TYPES} from '../../protocol/dns.mjs'

/** UptimeRobot port, ping and DNS monitors as Uptime's own protocol checks. */
export function uptimeRobotProtocol(type:string,m:any,common:Record<string,unknown>,differences:string[]):Mapping{
 const target=typeof m.url==='string'?m.url.trim():''
 if(!target)return {refused:'This monitor has no host.'}
 const finish=(definition:Record<string,unknown>):Mapping=>({definition:{...common,...definition,probes:['local-a'],failureQuorum:1,assertions:{}},differences})
 if(type==='PORT'){
  if(!Number.isInteger(m.port)||m.port<1||m.port>65535)return {refused:'This port monitor has no usable port.'}
  const wanted=typeof m.timeout==='number'&&m.timeout>0?m.timeout*1000:10000,timeoutMs=Math.min(10000,Math.max(50,Math.round(wanted)))
  if(timeoutMs!==wanted)differences.push(`Timeout ${wanted/1000} s becomes ${timeoutMs/1000} s, the longest for a port check.`)
  return finish({type:'tcp',tcp:{host:target,port:m.port},timeoutMs})
 }
 if(type==='PING'){
  differences.push('A ping check needs a private runner with the ping command. The Cloudflare Worker cannot send one, so this monitor stays paused until you assign such a runner; no port check replaces it.')
  return finish({type:'ping',ping:{host:target},timeoutMs:10000})
 }
 const recordType=dnsRecordTypes(m)[0]
 if(!recordType)return {unsupported:'This DNS monitor names no expected records in the file. Create a DNS monitor in Uptime with the records it should answer.'}
 if(!RECORD_TYPES.includes(recordType))return {unsupported:`Uptime does not check ${recordType} records.`}
 differences.push(`Uptime asks for the ${recordType} records and expects exactly the values in the file. The file does not say how UptimeRobot compared them: check the first result before you rely on it.`)
 return finish({type:'dns',dns:{name:target,recordType,expect:{values:m.config.dnsRecords[recordType],match:'exact'}},timeoutMs:10000})
}
export const dnsRecordTypes=(m:any):string[]=>Object.entries(m?.config?.dnsRecords??{}).filter(([,values])=>Array.isArray(values)&&values.length).map(([type])=>type)
