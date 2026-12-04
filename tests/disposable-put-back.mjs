import {migratedWorker,ownerAPI} from './notify-acceptance-runtime.mjs';
import {testAuthBindings} from './auth-test-support.mjs';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {splitSql} from './migration-support.mjs';

export async function previousInstallation(path){
 const root=resolve(path);
 assert.equal(execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),'6ccac91af6de442886ebe0aaca404867f01994ae');
 const {migratedWorker}=await import(pathToFileURL(join(root,'tests/notify-acceptance-runtime.mjs')));
 const previous=new Set(await readdir(join(root,'migrations')));
 const additions=(await readdir('migrations')).filter(n=>n.endsWith('.sql')&&!previous.has(n)).sort();
 // Put-back keeps the existing database. Every applied migration must retain its original bytes.
 for(const name of previous){
  if(name.endsWith('.sql'))assert.deepEqual(await readFile(join('migrations',name)),await readFile(join(root,'migrations',name)),name);
 }
 return {migratedWorker,async upgrade(db){
  for(const name of additions)for(const sql of splitSql(await readFile(join('migrations',name),'utf8')))await db.prepare(sql).run();
 }};
}

export async function restoredWithoutGrant(directory,archive,id){
 let outbound=0;
 const {worker,DB}=await migratedWorker({persist:join(directory,'restored'),bindings:{...testAuthBindings,MAIL_PROVIDER:'none'},outboundService:()=>{outbound++;throw Error('Unexpected outbound request')}});
 try{
  const receiving=ownerAPI((await worker.ready).origin);
  await receiving.signIn(testAuthBindings);
  const result=await receiving.api('/api/restore','POST',archive);
  assert.equal(result.status,200,'receiving owner can restore the product archive');
  const inventory=await receiving.api('/api/overview');
  assert.equal(inventory.data.monitors.find(row=>row.id===id)?.state.state,'Paused');
  assert.equal(await DB.prepare('SELECT count(*) n FROM uptime_agent_disposable_monitors').first('n'),0);
  assert.equal(await DB.prepare('SELECT count(*) n FROM uptime_agent_disposable_receipts').first('n'),0);
  assert.equal(outbound,0);
  console.log('PASS product restore carries the paused monitor without a creator grant or replay witness');
 }finally{await worker.dispose()}
}
