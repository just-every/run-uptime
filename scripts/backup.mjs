#!/usr/bin/env node
// A whole backup of an installation of any size, in bounded pages (src/domain/archive-pages.server.ts).
//   save  --origin https://uptime.example.com --output FILE   read every page into FILE; run it again to go on after a stop
//   check --input FILE                                        verify every page and say what the file holds
// The live session goes in UPTIME_ACCESS_COOKIE, never in an argument.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {open,truncate} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

class BackupError extends Error {}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Reads the file line by line. `done` holds the next position of each part; `size` is where the last whole page ends. */
export async function readBackup(file,{strict=true}={}){
 let header,size=0,pages=0;const done=new Map(),counts={},seen=new Map();
 const lines=createInterface({input:createReadStream(file,{encoding:'utf8'}),crlfDelay:Infinity});
 for await(const line of lines){
  let value;
  // Only the last line can be cut short, by a stop while it was written.
  try{value=JSON.parse(line)}catch{if(strict)throw new BackupError(`Page ${pages} is incomplete: run save again to go on`);break}
  if(!header){
   if(value.format!=='uptime-archive-pages'||value.version!==1||!Array.isArray(value.parts))throw new BackupError('This is not an Uptime backup in pages');
   header=value;
  }else{
   const part=header.parts.find(item=>item.part===value.part),from=done.has(value.part)?done.get(value.part):0;
   if(!part||from===null||value.after!==from||value.through!==part.through)throw new BackupError(`Page ${pages} does not follow the page before it`);
   if(digest(value.tables)!==value.sha256)throw new BackupError(`Page ${pages} was changed after it was saved`);
   done.set(value.part,value.next);
   if(value.part==='records'){const {payload}=value.tables;for(const [name,rows]of Object.entries({...payload.tables,...payload.productTables}))if(rows.length)counts[name]=rows.length}
   // A check that was packed while the backup ran stands in it twice, with the same content: count it once.
   else for(const [name,rows]of Object.entries(value.tables))for(const row of rows){
    const ids=seen.get(name)??seen.set(name,new Set()).get(name);
    if(!ids.has(row.id)){ids.add(row.id);counts[name]=(counts[name]??0)+1}
   }
   pages++;
  }
  size+=Buffer.byteLength(line)+1;
 }
 const missing=header?.parts.filter(({part})=>done.get(part)!==null).map(({part})=>part)??[];
 return {header,done,size,pages,counts,missing};
}

export async function saveBackup({origin,output},{env=process.env,fetcher=fetch,say=console.error,pause=100}={}){
 const url=new URL(origin);
 if(url.origin!==origin.replace(/\/$/,'')||url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new BackupError('Give the HTTPS address of the installation, without a path');
 const cookie=env.UPTIME_ACCESS_COOKIE;
 if(!cookie||/[\r\n]/.test(cookie))throw new BackupError('UPTIME_ACCESS_COOKIE must hold a live owner session');
 const read=async path=>{
  // A database that is busy with checks answers later. The same page is asked for again: reading it changes nothing.
  for(let turn=0;;turn++){
   const response=await fetcher(url.origin+path,{headers:{cookie,accept:'application/json'},redirect:'error'});
   if(response.ok)return response.json();
   const {error}=await response.json().catch(()=>({}));
   if(response.status===403||response.status===401)throw new BackupError(`${error??'Refused'}. Verify your second factor again and run the same command: it goes on where it stopped`);
   if(turn===4||response.status<500&&response.status!==429)throw new BackupError(`The installation answered ${response.status}: ${error??'no reason given'}. Run the same command to go on`);
   await new Promise(next=>setTimeout(next,pause*2**(turn+2)));
  }
 };
 // 'a+' creates the file for this account alone, and keeps one that is there.
 const file=await open(output,'a+',0o600);
 try{
  let state=await readBackup(output,{strict:false});
  if(!state.header){
   if((await file.stat()).size)throw new BackupError('The output file holds something else: name a new one');
   const header=await read('/api/archive/pages');
   await file.appendFile(JSON.stringify({...header,origin:url.origin})+'\n');
   state=await readBackup(output);
  }else if(state.header.origin!==url.origin)throw new BackupError(`This file is a backup of ${state.header.origin}`);
  await truncate(output,state.size);
  for(const {part,through}of state.header.parts){
   let after=state.done.has(part)?state.done.get(part):0;
   for(let pages=1;after!==null;pages++){
    const page=await read(`/api/archive/pages/${part}?after=${after}&through=${through}`);
    if(page.part!==part||page.after!==after||page.through!==through||digest(page.tables)!==page.sha256||page.next!==null&&page.next<=after)throw new BackupError('The installation sent a page that does not match its digest or position');
    await file.appendFile(JSON.stringify(page)+'\n');
    after=page.next;
    if(after===null||pages%20===0)say(after===null?`${part}: complete`:`${part}: ${pages} pages read`);
    // Checks and alerts share the database: leave it to them between two pages.
    if(after!==null)await new Promise(next=>setTimeout(next,pause));
   }
  }
  await file.sync();
 }finally{await file.close()}
 return checkBackup({input:output});
}

export async function checkBackup({input}){
 const {header,pages,counts,missing}=await readBackup(input);
 if(!header)throw new BackupError('The file is empty');
 if(missing.length)throw new BackupError(`The backup is not complete: ${missing.join(', ')}. Run save again to go on`);
 return {origin:header.origin,createdAt:new Date(header.createdAt).toISOString(),pages,rows:counts};
}

export async function main(argv=process.argv.slice(2)){
 const [command,...rest]=argv,flags={};
 for(let index=0;index<rest.length;index+=2){
  const name=rest[index]?.slice(2);
  if(!rest[index]?.startsWith('--')||!['origin','output','input'].includes(name)||!rest[index+1]||Object.hasOwn(flags,name))throw new BackupError('Use save --origin URL --output FILE, or check --input FILE');
  flags[name]=rest[index+1];
 }
 if(command==='save'&&flags.origin&&flags.output&&!flags.input)return saveBackup(flags);
 if(command==='check'&&flags.input&&!flags.origin&&!flags.output)return checkBackup(flags);
 throw new BackupError('Use save --origin URL --output FILE, or check --input FILE');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{console.log(JSON.stringify(await main(),null,2))}
 catch(error){console.error(error instanceof BackupError?error.message:`Backup stopped: ${error?.code??error?.name??'unknown'}. Run the same command to go on`);process.exitCode=1}
}
