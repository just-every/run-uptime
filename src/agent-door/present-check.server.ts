import {shownAddress} from '../domain/failure-snapshot.mjs'
import {redactFailureText} from '../domain/failure-snapshot-text.mjs'

// These settings hold steps, request bodies or mail content. They stay in the console.
const PRIVATE=['flow','api','mail']
const SETTINGS=['tcp','udp','ping','dns','tls','domain','heartbeat','pagespeed']

function address(url:string,web:boolean){
 if(!url)return null
 if(!web)return url
 try{return shownAddress(url)}catch{return new URL(url).origin+'/[redacted]'}
}
const shown=(value:any):any=>typeof value==='string'?redactFailureText(value):Array.isArray(value)?value.map(shown):
 value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,shown(item)])):value

/** What a monitor checks now, for an agent that may replace it: the address and the rules, without the secrets either may hold. */
export function presentCheck(d:any){
 const web=!SETTINGS.includes(d.type)||d.type==='pagespeed',rules=shown(d.assertions??{})
 // The value of a sign-in header is a secret whatever it looks like.
 if(rules.header&&/cookie|auth|token|key|secret/i.test(rules.header.name))rules.header.equals='[redacted]'
 const present={address:address(d.url,web),...(d.method?{method:d.method}:{}),assertions:rules,
  ...(SETTINGS.includes(d.type)&&d[d.type]?{[d.type]:shown(d[d.type])}:{})}
 const redacted=[
  ...(present.address!==null&&present.address!==d.url?['address']:[]),
  ...(JSON.stringify(rules)!==JSON.stringify(d.assertions??{})?['assertions']:[]),
  ...(SETTINGS.includes(d.type)&&JSON.stringify(shown(d[d.type]))!==JSON.stringify(d[d.type])?[d.type]:[]),
  ...PRIVATE.filter(key=>d[key]!==undefined),...(d.request?['request']:[])]
 return {...present,redacted}
}
