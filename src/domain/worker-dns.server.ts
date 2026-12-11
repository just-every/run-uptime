// Worker DNS validation through Cloudflare DNS over HTTPS. Workers fetch then resolves on its own (no pinning): this
// rejects private answers and reports a name that does not resolve; Cloudflare egress is the transport boundary.
// @ts-ignore Shared public-address policy.
import {publicAddress} from './public-target.mjs'
import type {Allowance} from './worker-budget.ts'
export class ProbeError extends Error {constructor(readonly category:string,readonly reason?:string){super(category)}}
async function dnsJson(response:Response){
 const reader=response.body?.getReader();if(!reader)return {};
 let text='',bytes=0;const decoder=new TextDecoder();
 try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>16384)throw new ProbeError('dns');text+=decoder.decode(value,{stream:true})}}finally{await reader.cancel()}
 return JSON.parse(text+decoder.decode());
}
// Return the failure only when a fresh query could recover. All other refusals end validation.
async function query(host:string,type:string,signal:AbortSignal,allowance:Allowance){
 allowance.spend();
 let response:Response;
 try{
  response=await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,{headers:{accept:'application/dns-json'},redirect:'manual',signal});
 }catch(error){
  if(error instanceof TypeError&&!signal.aborted)return error;
  throw error;
 }
 if(!response.ok){
  await response.body?.cancel();
  if([408,429,500,502,503,504].includes(response.status))return new ProbeError('dns');
  throw new ProbeError('dns');
 }
 const data=await dnsJson(response);
 if(data.Status===2&&!data.TC)return new ProbeError('dns'); // SERVFAIL
 if(![0,3].includes(data.Status)||data.TC)throw new ProbeError('dns');
 return {nxdomain:data.Status===3,addresses:(data.Answer??[]).filter((row:any)=>[1,28].includes(row.type)).map((row:any)=>row.data as string)};
}
async function lookup(host:string,signal:AbortSignal,allowance:Allowance,retry:{available:boolean}){
 const families=['A','AAAA'];
 const results=await Promise.all(families.map(async type=>{
  const answer=await query(host,type,signal,allowance);
  if(answer instanceof Error&&!retry.available)throw answer;
  return answer;
 }));
 const answers=[];
 for(const [index,result] of results.entries()){
  let answer=result;
  if(answer instanceof Error){
   if(!retry.available||signal.aborted||results.every(item=>item instanceof Error))throw answer;
   retry.available=false;
   answer=await query(host,families[index],signal,allowance);
   if(answer instanceof Error)throw answer;
  }
  answers.push(answer);
 }
 const addresses=answers.flatMap(answer=>answer.addresses);
 if(!addresses.length)throw new ProbeError('unresolved',answers.some(answer=>answer.nxdomain)?'DNS: the hostname does not exist (NXDOMAIN)':'DNS: the hostname has no A or AAAA records');
 if(addresses.some(address=>!publicAddress(address)))throw new ProbeError('network');
}
/** One scheduled run validates each hostname once; retries and shared canaries reuse the answer. */
export function dnsCache(validated=new Set<string>(),{retryTransient=false}={}){
 const retry={available:retryTransient};
 const seen=new Map<string,Promise<void>>();
 return (url:URL,signal:AbortSignal,allowance:Allowance)=>{
  const host=url.hostname.replace(/^\[|\]$/g,'');
  if(host.includes(':')||/^[0-9.]+$/.test(host))return publicAddress(host)?Promise.resolve():Promise.reject(new ProbeError('network'));
  if(validated.has(host))return Promise.resolve();
  let pending=seen.get(host);
  // A budget refusal or timeout is about this run, not the name: the next caller looks it up again.
  if(!pending){pending=lookup(host,signal,allowance,retry);seen.set(host,pending);pending.then(()=>validated.add(host),error=>{if(!(error instanceof ProbeError)||error.category==='dns')seen.delete(host)})}
  return pending;
 };
}
export type PublicDNS=ReturnType<typeof dnsCache>
