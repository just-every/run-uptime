import {constants,createReadStream} from 'node:fs';
import {link,open,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readArchive} from '@runeditrun/rer/modules/portability';
import {absent,privateFile} from '@runeditrun/rer/modules/portability/cli-options';

class ManagerError extends Error {}

async function credential(path){
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const stat=await file.stat();
  if(!stat.isFile()||stat.size>16384||stat.mode&0o077)throw new ManagerError('Use a private, mode-0600 agent credential file');
  const text=(await file.readFile('utf8')).trim();
  let token=text;
  if(text.startsWith('{')){
   try{token=JSON.parse(text).token}catch{throw new ManagerError('Invalid credential file')}
  }
  if(typeof token!=='string'||!token||/\s/.test(token))throw new ManagerError('Invalid credential file');
  return token;
 }finally{await file.close()}
}

export function managerClient(address,getToken){
 let url;try{url=new URL(address)}catch{throw new ManagerError('Invalid installation origin')}
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||
    (url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))))
  throw new ManagerError('Use the exact HTTPS installation origin or loopback HTTP origin');
 const endpoint=new URL('/mcp',url),recent=[];
 return async(name,args)=>{
  const token=await getToken();
  // Native API keys share a fixed 60/minute admission limit. Leave room for
  // other work on the key while downloading a multi-part backup.
  if(token.startsWith('int_')){
   while(recent.length&&recent[0]<=Date.now()-60000)recent.shift();
   if(recent.length>=55){await new Promise(done=>setTimeout(done,Math.max(0,recent.shift()+60001-Date.now())))}
   recent.push(Date.now());
  }
  const response=await fetch(endpoint,{method:'POST',redirect:'error',headers:{
   origin:url.origin,authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream',
   'mcp-protocol-version':'2025-11-25','mcp-method':'tools/call','mcp-name':name,
  },body:JSON.stringify({jsonrpc:'2.0',id:randomUUID(),method:'tools/call',params:{name,arguments:args}})});
  let body;try{body=await response.json()}catch{throw new ManagerError('Invalid MCP response (HTTP '+response.status+')')}
  const code=body?.error?.data?.code??body?.result?._meta?.['com.runeditrun/error']?.code;
  if(!response.ok||!body||body.error||body.result?.isError!==false||!body.result?.structuredContent)
   throw new ManagerError('Uptime refused '+name+' (HTTP '+response.status+(typeof code==='string'&&/^[a-z_]{1,80}$/.test(code)?', '+code:'')+')');
  return body.result.structuredContent;
 };
}

export async function exportBackup(call,path){
 await absent(path);
 const partial=path+'.'+randomUUID()+'.partial',file=await privateFile(partial);
 const prepare=(action,args={})=>call('uptime.backups.prepare',{action,...args,idempotency_key:randomUUID()});
 let id;
 try{
  try{
   ({id}=await prepare('start'));
   let completed=0,status;
   do{
    status=await prepare('advance',{job:id,expectedPart:completed});
    if(status.phase!=='complete'&&(status.phase!=='building'||status.completed<=completed))throw new ManagerError('Backup failed to advance');
    completed=status.completed;
   }while(status.phase!=='complete');
   for(let line=0;line<=completed+1;line++){
    const record=await call('uptime.backups.read',{job:id,line});
    await file.writeFile(record.line);
   }
   await file.sync();
  }finally{await file.close()}
  // Verify Base's manifest, every part and both closing hashes before the
  // archive appears at its final path. An existing file is never overwritten.
  for await(const record of readArchive(Readable.toWeb(createReadStream(partial)))){}
  await link(partial,path);
 }finally{
  try{await unlink(partial)}finally{if(id)await prepare('release',{job:id})}
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{
  const [origin,verb,path,...extra]=process.argv.slice(2);
  if(!origin||extra.length||!(verb==='export'&&path||verb==='save'&&!path))throw new ManagerError('Use manager.mjs ORIGIN save or manager.mjs ORIGIN export OUTPUT');
  if(!process.env.UPTIME_AGENT_TOKEN_FILE)throw new ManagerError('Set UPTIME_AGENT_TOKEN_FILE to the private credential file');
  const call=managerClient(origin,()=>credential(process.env.UPTIME_AGENT_TOKEN_FILE));
  if(verb==='export'){await exportBackup(call,resolve(path));console.log('Verified Uptime archive saved')}
  else{
   let input='';for await(const chunk of process.stdin){input+=chunk;if(Buffer.byteLength(input)>8192)throw new ManagerError('Monitor request too large')}
   let args;try{args=JSON.parse(input)}catch{throw new ManagerError('Supply monitor arguments as JSON on standard input')}
   const record=await call('uptime.manager.save',{...args,idempotency_key:args.idempotency_key??randomUUID()});
   console.log(JSON.stringify({id:record.id,revision:record.revision,enabled:record.enabled}));
  }
 }catch(error){
  // File, parser and transport exceptions may carry private paths or bytes.
  console.error(error instanceof ManagerError?error.message:'Manager command failed during file handling, transport or archive verification');
  process.exitCode=1;
 }
}
