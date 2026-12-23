// @ts-expect-error Maintained Base AES-GCM primitive; product purpose and record AAD below.
import {keyedHash,seal,unseal} from '../base/modules/operator-auth/identity/oidc/crypto.mjs'
// @ts-ignore Edition URL validation is JavaScript.
import {isLoopbackHostname,publicTarget} from './public-target.mjs'
import {ownOrigin} from './hosted-runner.ts'
import {watchDuration} from './due-watch.server.ts'
import {InputError} from './request-boundary.ts'
import type {Bindings} from './control.server.ts'

// The outside watcher notices when Uptime itself stops: a heartbeat service elsewhere that Uptime calls while its checks and
// alerts work (monitoring-watch.server.ts), and that raises the alarm when the calls stop. Whoever hosts Uptime can set its
// address as UPTIME_HEARTBEAT_URL. The owner can set one in Settings, and an agent can propose one, which is called only after
// the owner's yes. Both addresses are called when both are set, so neither watcher raises a false alarm.
// The address is a secret: whoever knows it can report Uptime as working. It is kept sealed in monitoring_watch, which never
// travels in an archive, and only its host name is ever shown.
export const WATCHER='outside-watcher',PROPOSED='outside-watcher-proposed'
type Saved={id:string;at:number;outcome:string}
export type WatcherState='missing'|'waiting'|'working'|'failing'|'silent'|'unreadable'

async function key(env:Bindings){
 if(typeof env.SESSION_SECRET!=='string'||env.SESSION_SECRET.length<32)throw Error('The outside watcher address cannot be read')
 return keyedHash(env.SESSION_SECRET,'uptime-outside-watcher','aes-gcm-v1')
}
const identity=(id:string,at:number)=>JSON.stringify(['uptime-outside-watcher-v1',id,at])
const sealed=async(env:Bindings,id:string,at:number,url:string)=>seal(await key(env),identity(id,at),{url}) as Promise<string>
async function opened(env:Bindings,row:Saved|undefined):Promise<string|null>{
 if(!row)return null
 try{const {url}=await unseal(await key(env),identity(row.id,row.at),row.outcome);return typeof url==='string'?url:null}catch{return null}
}
const rows=async(env:Bindings)=>new Map((await env.DB.prepare('SELECT id,at,outcome FROM monitoring_watch WHERE id IN(?,?)').bind(WATCHER,PROPOSED).all<Saved>()).results.map(row=>[row.id,row]))

/** The address as it will be called. The owner reads a refusal beside the field, so it says why in plain words. */
export function watcherAddress(value:unknown,origin?:string){
 if(typeof value!=='string'||!value.trim())throw new InputError('Enter the address that the outside service gave you, such as https://hc-ping.com/….')
 let url:URL
 try{url=publicTarget(value.trim())}catch(error){
  const reason=(error as Error).message
  if(/forbidden/.test(reason))throw new InputError('That is a private, loopback or link-local address. The outside watcher must be a public service.')
  if(/requires HTTP/.test(reason))throw new InputError('The address must start with https:// and cannot contain a user name, password or # fragment.')
  throw new InputError('That is not a web address Uptime can call. Use the full address, starting with https://.')
 }
 if(url.protocol!=='https:')throw new InputError('The address must start with https://, so that nobody on the way can read it.')
 if(isLoopbackHostname(url.hostname))throw new InputError('That is a private, loopback or link-local address. The outside watcher must be a public service.')
 if(ownOrigin(url.href,origin))throw new InputError('That is this Uptime’s own address. When Uptime stops, it cannot notice that itself. Use a service that runs elsewhere.')
 return url.href
}

/** What a scheduled run calls: the host's address, the owner's, or both. `lost` is an address that can no longer be read. */
export async function watcherCalls(env:Bindings){
 const row=(await rows(env)).get(WATCHER),own=await opened(env,row),calls:{by:'host'|'settings';url:string}[]=[]
 if(env.UPTIME_HEARTBEAT_URL){
  const url=publicTarget(env.UPTIME_HEARTBEAT_URL);if(url.protocol!=='https:')throw Error('External heartbeat requires HTTPS')
  calls.push({by:'host',url:url.href})
 }
 if(own&&!calls.some(call=>call.url===own))calls.push({by:'settings',url:own})
 return {calls,lost:Boolean(row&&!own)}
}

const iso=(at:number)=>new Date(at).toISOString()
const interval=(env:Bindings)=>watchDuration(env.UPTIME_HEARTBEAT_INTERVAL_MS,300000)
const minutes=(env:Bindings)=>Math.max(1,Math.ceil(interval(env)/60000))
/** What the owner and an agent read: host names only, never an address. */
export async function readWatcher(env:Bindings,now=Date.now()){
 const [saved,last]=await Promise.all([rows(env),env.DB.prepare(`SELECT started_at,outcome,code FROM auxiliary_attempts
  WHERE scope='watch' AND job_id='external-heartbeat' AND finished_at IS NOT NULL ORDER BY started_at DESC,rowid DESC LIMIT 1`).first<{started_at:number;outcome:string;code:string}>()])
 const row=saved.get(WATCHER),own=await opened(env,row),offered=saved.get(PROPOSED),offer=await opened(env,offered)
 const host=env.UPTIME_HEARTBEAT_URL?new URL(env.UPTIME_HEARTBEAT_URL):null,same=Boolean(own&&host&&own===host.href)
 const judge=(by:'host'|'settings',since:number):WatcherState=>!last||last.started_at<since?'waiting':
  last.outcome!=='accepted'&&last.code!==(by==='host'?'heartbeat_settings_failed':'heartbeat_host_failed')?'failing':now-last.started_at>3*interval(env)?'silent':'working'
 const addresses=[
  ...(host?[{setBy:'host' as const,host:host.hostname,state:judge('host',0)}]:[]),
  ...(row?[{setBy:'settings' as const,host:own?new URL(own).hostname:null,state:own?judge(same?'host':'settings',row.at):'unreadable' as WatcherState}]:[]),
 ]
 const state=(['working','silent','waiting','failing','unreadable'] as const).find(wanted=>addresses.some(row=>row.state===wanted))??'missing' as const
 const at=last?iso(last.started_at):''
 const explanation={
  missing:'No outside address is set, so nobody is told when Uptime itself stops.',
  waiting:`Uptime has not called it yet. It calls about every ${minutes(env)} minutes while its checks and alerts work.`,
  working:'It took Uptime’s last call.',
  failing:`It did not take Uptime’s call at ${at}. Check the address with the outside service.`,
  silent:`Uptime has not called it since ${at}, because its schedule or a part of it does not work. The outside service should have raised its alarm.`,
  unreadable:'The saved address can no longer be read, so it is not called. Enter it again.',
 }[state]
 return {state,explanation,lastCallAt:last&&addresses.length?last.started_at:null,callsEveryMinutes:minutes(env),addresses,
  proposed:offered&&offer?{host:new URL(offer).hostname,proposedAt:offered.at}:null}
}
export type WatcherView=Awaited<ReturnType<typeof readWatcher>>

const put=(env:Bindings,id:string,at:number,text:string)=>env.DB.prepare('INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,outcome=excluded.outcome').bind(id,at,text)
const drop=(env:Bindings,id:string,at?:number)=>env.DB.prepare(`DELETE FROM monitoring_watch WHERE id=?${at===undefined?'':' AND at=?'}`).bind(id,...(at===undefined?[]:[at]))

/** The owner's own act in Settings: an address, null to stop calling one, or an answer to what an agent proposed. */
export async function saveWatcher(env:Bindings,input:any,now=Date.now()){
 const keys=input&&typeof input==='object'&&!Array.isArray(input)?Object.keys(input):[]
 if(keys.length!==1||!['url','accept','dismiss'].includes(keys[0]))throw new InputError('Give one of url, accept or dismiss.')
 if(keys[0]==='url'){
  if(input.url===null)await drop(env,WATCHER).run()
  else{const url=watcherAddress(input.url,env.UPTIME_ORIGIN);await put(env,WATCHER,now,await sealed(env,WATCHER,now,url)).run()}
  return readWatcher(env,now)
 }
 // The answer names the proposal that was on the owner's screen; one made since is another address.
 const at=input[keys[0]],offered=(await rows(env)).get(PROPOSED),url=await opened(env,offered)
 if(!Number.isSafeInteger(at)||!offered||!url||offered.at!==at)throw new InputError('That proposal is no longer there, or a new one took its place. Read the page again.')
 if(keys[0]==='dismiss')await drop(env,PROPOSED,at).run()
 else await env.DB.batch([put(env,WATCHER,now,await sealed(env,WATCHER,now,watcherAddress(url,env.UPTIME_ORIGIN))),drop(env,PROPOSED,at)])
 return readWatcher(env,now)
}
/** An agent's proposal: kept beside the address in force and never called. The newest one counts. */
export async function proposeWatcher(env:Bindings,value:unknown,now=Date.now()){
 const url=watcherAddress(value,env.UPTIME_ORIGIN),saved=await rows(env)
 if(await opened(env,saved.get(WATCHER))===url||env.UPTIME_HEARTBEAT_URL&&new URL(env.UPTIME_HEARTBEAT_URL).href===url)return {saved:false}
 const offered=saved.get(PROPOSED)
 if(await opened(env,offered)!==url){const at=Math.max(now,(offered?.at??0)+1);await put(env,PROPOSED,at,await sealed(env,PROPOSED,at,url)).run()}
 return {saved:true}
}
