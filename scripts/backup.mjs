#!/usr/bin/env node
// A whole backup of an installation of any size, in bounded pages (src/domain/archive-pages.server.ts), and the way back.
//   save    --origin https://uptime.example.com --output FILE   read every page into FILE; run it again to go on after a stop
//   check   --input FILE                                        verify every page and say what the file holds
//   restore --origin https://new.example.com --input FILE [--journal FILE]
//                                                               bring FILE into an empty installation; run it again to go on
//   abandon --origin https://new.example.com                    remove what an unfinished restore brought
// The live session goes in UPTIME_ACCESS_COOKIE, never in an argument.
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {open,readFile,truncate} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

class BackupError extends Error {}
const digestText=text=>createHash('sha256').update(text).digest('hex'),digest=value=>digestText(JSON.stringify(value));
const FORMAT='uptime-archive-pages',VERSIONS=[2,3];

/** Reads the file line by line and never holds more than one page. `done` holds the next position of each part; `size` is where
 * the last whole page ends. `each` sees every page after its checks. */
export async function readBackup(file,{strict=true,each=async()=>{}}={}){
 let header,size=0,pages=0,began,ended;const done=new Map(),counts={};
 const count=(name,rows)=>{if(rows)counts[name]=(counts[name]??0)+rows};
 const lines=createInterface({input:createReadStream(file,{encoding:'utf8'}),crlfDelay:Infinity});
 for await(const line of lines){
  let value;
  // Only the last line can be cut short, by a stop while it was written.
  try{value=JSON.parse(line)}catch{if(strict)throw new BackupError(`Page ${pages} is incomplete: run save again to go on`);break}
  if(!header){
   if(value?.format!==FORMAT||!Array.isArray(value.parts))throw new BackupError('This is not an Uptime backup in pages');
   if(!VERSIONS.includes(value.version))throw new BackupError('This backup was saved by another version of Uptime: save it again');
   header=value;
  }else{
   const index=header.parts.findIndex(item=>item.part===value.part),part=header.parts[index],from=done.has(value.part)?done.get(value.part):0;
   if(!part||from===null||value.after!==from||value.through!==part.through||header.parts.slice(0,index).some(item=>done.get(item.part)!==null))throw new BackupError(`Page ${pages} does not follow the page before it`);
   if(digest(value.tables)!==value.sha256)throw new BackupError(`Page ${pages} was changed after it was saved`);
   if(value.part==='records'){
    const {payload}=value.tables;began=payload.erasureFence;
    // The checks that the records name follow with all others.
    for(const [name,rows]of Object.entries({...payload.tables,...payload.productTables}))if(!['slots','observations'].includes(name))count(name,rows.length);
   }else if(value.part==='end')ended=value.tables.erasure;
   else for(const [name,rows]of Object.entries(value.tables))count(name,rows.length);
   await each(value,header);
   done.set(value.part,value.next);
   pages++;
  }
  size+=Buffer.byteLength(line)+1;
 }
 const missing=header?.parts.filter(({part})=>done.get(part)!==null).map(({part})=>part)??[];
 return {header,done,size,pages,counts,missing,erased:!!ended&&(ended.epoch!==began?.epoch||ended.sourceIdentity!==began.sourceIdentity)};
}

/** One installation, asked with the session in UPTIME_ACCESS_COOKIE. */
function installation(origin,{env,fetcher,pause}){
 const url=new URL(origin);
 if(url.origin!==origin.replace(/\/$/,'')||url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new BackupError('Give the HTTPS address of the installation, without a path');
 const cookie=env.UPTIME_ACCESS_COOKIE;
 if(!cookie||/[\r\n]/.test(cookie))throw new BackupError('UPTIME_ACCESS_COOKIE must hold a live owner session');
 return {origin:url.origin,async ask(path,{method='GET',body}={}){
  // A database that is busy with checks answers later, and is asked the same again. Reading a page changes nothing, and a piece
  // of a restore that already arrived is not taken twice.
  for(let turn=0;;turn++){
   const response=await fetcher(url.origin+path,{method,redirect:'error',headers:{cookie,accept:'application/json',...(method==='GET'?{}:{origin:url.origin}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
   if(response.ok)return response.json();
   const {error}=await response.json().catch(()=>({}));
   if(response.status===403||response.status===401)throw new BackupError(`${error??'Refused'}. Verify your second factor again and run the same command: it goes on where it stopped`);
   if(response.status<500&&response.status!==429)throw new BackupError(`The installation answered ${response.status}: ${error??'no reason given'}`);
   if(turn===4)throw new BackupError(`The installation answered ${response.status}: ${error??'no reason given'}. Run the same command to go on`);
   await wait(pause*2**(turn+2));
  }
 }};
}
const wait=ms=>new Promise(next=>setTimeout(next,ms));

export async function saveBackup({origin,output},{env=process.env,fetcher=fetch,say=console.error,pause=100}={}){
 const source=installation(origin,{env,fetcher,pause});
 // 'a+' creates the file for this account alone, and keeps one that is there.
 const file=await open(output,'a+',0o600);
 try{
  let state=await readBackup(output,{strict:false});
  if(!state.header){
   if((await file.stat()).size)throw new BackupError('The output file holds something else: name a new one');
   const header=await source.ask('/api/archive/pages');
   await file.appendFile(JSON.stringify({...header,origin:source.origin})+'\n');
   state=await readBackup(output);
  }else if(state.header.origin!==source.origin)throw new BackupError(`This file is a backup of ${state.header.origin}`);
  await truncate(output,state.size);
  for(const {part,through}of state.header.parts){
   let after=state.done.has(part)?state.done.get(part):0;
   for(let pages=1;after!==null;pages++){
    const page=await source.ask(`/api/archive/pages/${part}?after=${after}&through=${through}`);
    if(page.part!==part||page.after!==after||page.through!==through||digest(page.tables)!==page.sha256||page.next!==null&&page.next<=after)throw new BackupError('The installation sent a page that does not match its digest or position');
    await file.appendFile(JSON.stringify(page)+'\n');
    after=page.next;
    if(after===null||pages%20===0)say(after===null?`${part}: complete`:`${part}: ${pages} pages read`);
    // Checks and alerts share the database: leave it to them between two pages.
    if(after!==null)await wait(pause);
   }
  }
  await file.sync();
 }finally{await file.close()}
 return checkBackup({input:output});
}

async function wholeBackup(input,options){
 const state=await readBackup(input,options),{header,missing}=state;
 if(!header)throw new BackupError('The file is empty');
 if(missing.length)throw new BackupError(`The backup is not complete: ${missing.join(', ')}. Run save again to go on`);
 if(state.erased)throw new BackupError('Something was erased while this backup was saved, and the file may still hold it. Remove the file and save a new one');
 return state;
}
const summary=({header,pages,counts})=>({origin:header.origin,createdAt:new Date(header.createdAt).toISOString(),pages,rows:counts});
export async function checkBackup({input}){return summary(await wholeBackup(input))}

// The records are one long page: their text goes in pieces that a request can carry, never cut inside a character.
const PIECE=400_000;
function* recordPieces(text,sha256){
 for(let from=0;from<text.length;){
  let to=Math.min(text.length,from+PIECE);
  if(to<text.length&&(text.charCodeAt(to-1)&0xFC00)===0xD800)to--;
  yield {records:text.slice(from,to),...(to===text.length?{sha256}:{})};
  from=to;
 }
}

export async function restoreBackup({origin,input,journal},{env=process.env,fetcher=fetch,say=console.error,pause=100}={}){
 const target=installation(origin,{env,fetcher,pause}),laterJournal=journal===undefined?undefined:JSON.parse(await readFile(journal,'utf8'));
 // Nothing is sent before the whole file has been read once and found complete.
 say('Checking the whole file');
 const whole=await wholeBackup(input),{header}=whole;
 const began=await target.ask('/api/restore/pages',{method:'POST',body:{header,laterJournal}});
 if(began.restore?.abandoned)throw new BackupError('This restore is being abandoned: run abandon until it is done');
 if(!began.restored){
  const {id,pieces}=began.restore;
  if(pieces)say(`Going on after ${pieces} pieces`);
  let number=0,chain=digest(header),sent=0;
  const same=()=>{if(number===pieces&&chain!==began.restore.chain)throw new BackupError('This is not the file this restore began with. Use that file, or abandon the restore')};
  same();
  await wholeBackup(input,{each:async page=>{
   const parts=page.part==='records'?[...recordPieces(JSON.stringify(page.tables.payload),page.sha256)]:[{page}];
   for(const piece of parts){
    number++;chain=digestText(chain+'\n'+(piece.page?`${page.part}:${page.after}:${page.next}:${page.sha256}`:`records:${digestText(piece.records)}`));
    same();
    if(number<=pieces)continue;
    const {restore}=await target.ask('/api/restore/pages/next',{method:'POST',body:{restore:id,number,...piece}});
    if(restore?.chain!==chain)throw new BackupError('The installation holds something else than this file. Run the same command to go on');
    if(++sent%20===0)say(`${page.part}: ${number} pieces sent`);
    if(page.next===null&&piece===parts.at(-1))say(`${page.part}: complete`);
    await wait(pause);
   }
  }});
  await target.ask('/api/restore/pages/finish',{method:'POST',body:{restore:id}});
 }
 return {restored:true,into:target.origin,...summary(whole),
  leftOut:'What happened after the backup began, and all authority: sign-ins, people, runners, keys, alert addresses other than email, alert routes and page settings',
  next:'Every monitor is paused and every alert destination is off. Review them, add what was left out, and resume each monitor'};
}

/** Removes what an unfinished restore brought. The installation is then empty again. */
export async function abandonRestore({origin},{env=process.env,fetcher=fetch,say=console.error,pause=100}={}){
 const target=installation(origin,{env,fetcher,pause});
 if(!(await target.ask('/api/restore/pages')).restore)return {abandoned:false,reason:'No restore is under way'};
 for(let turn=1;;turn++){
  if((await target.ask('/api/restore/pages',{method:'DELETE'})).abandoned)return {abandoned:true};
  if(turn%20===0)say(`Removing: ${turn} steps`);
  await wait(pause);
 }
}

const commands={save:[saveBackup,['origin','output']],check:[checkBackup,['input']],restore:[restoreBackup,['origin','input'],['journal']],abandon:[abandonRestore,['origin']]};
const USAGE='Use save --origin URL --output FILE, check --input FILE, restore --origin URL --input FILE [--journal FILE], or abandon --origin URL';
export async function main(argv=process.argv.slice(2)){
 const [command,...rest]=argv,flags={};
 if(!Object.hasOwn(commands,command??''))throw new BackupError(USAGE);
 const [run,required,optional=[]]=commands[command];
 for(let index=0;index<rest.length;index+=2){
  const name=rest[index]?.slice(2);
  if(!rest[index]?.startsWith('--')||![...required,...optional].includes(name)||!rest[index+1]||Object.hasOwn(flags,name))throw new BackupError(USAGE);
  flags[name]=rest[index+1];
 }
 if(required.some(name=>!Object.hasOwn(flags,name)))throw new BackupError(USAGE);
 return run(flags);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 try{console.log(JSON.stringify(await main(),null,2))}
 catch(error){console.error(error instanceof BackupError?error.message:`Stopped: ${error?.cause?.code??error?.code??error?.name??'unknown'}. Run the same command to go on`);process.exitCode=1}
}
