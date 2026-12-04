import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';

const hash=value=>createHash('sha256').update(value).digest('hex');
const snapshotTables=['monitors','revisions','uptime_business_import_targets','uptime_business_import_writes','uptime_business_import_undos','ik_provenance','ik_d1_history','ik_batches','ik_d1_reversal_reports','ik_door_plans','ik_door_plan_chunks'];
export async function importDependencyIntegrity({http,db,origin,sign,installationId,definition,disposedId}){
 const native=(name,dependencies=[])=>({...definition,name,type:'http',network:'public',enabled:false,dependencies});
 const file=(name,deps)=>{const {assignments,...fields}=native(name,deps);return fields};
 const create=(name,deps)=>http.json('/api/monitors',native(name,deps));
 const snapshot=async()=>{
  const rows=await Promise.all(snapshotTables.map(async table=>[table,(await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results]));
  const audit=await db.prepare("SELECT * FROM uptime_audit WHERE action GLOB 'business_import_*' ORDER BY rowid").all();
  return {...Object.fromEntries(rows),audit:audit.results};
 };
 const get=async name=>db.prepare("SELECT id,revision,definition FROM monitors WHERE json_extract(definition,'$.name')=?").bind(name).first();
 for(const mount of ['operator','rer']){
  async function prepare(definitions,namespace='uptime.monitors:'+randomUUID()){
   const approval={approvalRecordId:randomUUID(),approvedAt:new Date().toISOString()};
   async function send(step,body,fields={}){
    if(mount==='operator')return http.send('/api/operator/import/'+step,body,{headers:{'x-import-source':namespace}});
    const token=await sign('rer-import-grant+jwt',{installationId,action:step,namespace,maxBytes:65536,maxChunks:1,maxRecords:20,...fields});
    return fetch(origin+'/api/rer/import/'+step,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
   }
   const bytes=Buffer.from(JSON.stringify(JSON.stringify({format:'uptime.monitors',version:8,monitors:definitions}))+'\n');
   const uploaded=await send('uploads',{name:'fixture.ndjson',bundleSha256:hash(bytes),totalBytes:bytes.length,totalChunks:1,index:0,chunkSha256:hash(bytes),base64:bytes.toString('base64')});
   assert.equal(uploaded.status,200);
   const planned=await send('plan',{uploadId:(await uploaded.json()).uploadId});
   assert.equal(planned.status,200);
   const {planId,fingerprint}=await planned.json();
   return {planId,apply:()=>send('apply',{planId,reviewedFingerprint:fingerprint},{...approval,fingerprint}),undo:()=>send('undo',{planId})};
  }
  const target=await create(mount+' target'),existing=mount+' replacement',peer=mount+' peer';
  await create(existing,[target.id]);
  const original=await get(existing);
  const namespace='uptime.monitors:'+randomUUID();
  const sibling='uptime-monitors-'+hash(JSON.stringify(['uptime-monitor',namespace,'#0.1']));
  const valid=await prepare([file(existing,[sibling]),file(peer,[target.id])],namespace);
  const apply=await valid.apply();assert.equal(apply.status,200,JSON.stringify(await apply.clone().json()));
  assert.equal((await get(peer)).id,sibling);
  assert.deepEqual(JSON.parse((await get(existing)).definition).dependencies,[sibling]);
  assert.deepEqual(JSON.parse((await get(peer)).definition).dependencies,[target.id]);
  assert.equal((await valid.undo()).status,200);
  assert.deepEqual(JSON.parse((await get(existing)).definition),JSON.parse(original.definition));
  assert.equal((await get(existing)).revision,original.revision+2);
  for(const replacement of [true,false]){
   const failed=await prepare([file(mount+' innocent '+replacement,[]),file(replacement?existing:mount+' missing new',[disposedId])]);
   const before=await snapshot();
   const first=await failed.apply();assert.equal(first.status,409);
   const {details}=await first.json();
   assert.equal(details.requiresNewApproval,true);
   const draft=before.ik_door_plans.find(row=>row.id===failed.planId);
   assert.equal(draft.job_id,null);
   draft.job_id=details.jobId; // The door retains the failed admission and requires a new approval.
   assert.deepEqual(await db.prepare('SELECT state,checkpoint FROM ik_jobs WHERE id=?').bind(details.jobId).first(),{state:'failed',checkpoint:0});
   assert.deepEqual(await snapshot(),before);
   const retry=await failed.apply();assert.equal(retry.status,409);assert.equal((await retry.json()).error,'import_door_plan_failed');
   assert.deepEqual(await snapshot(),before);
   const repairedName=replacement?existing:mount+' missing new';
   const corrected=await prepare([file(mount+' innocent '+replacement,[]),file(repairedName,[sibling])]);
   assert.equal((await corrected.apply()).status,200);
   assert.deepEqual(JSON.parse((await get(repairedName)).definition).dependencies,[sibling]);
  }
  const restore=mount+' restore',lostName=mount+' temporary target',lostNamespace='uptime.monitors:'+randomUUID();
  const initialTarget=await prepare([file(lostName,[])],lostNamespace);
  assert.equal((await initialTarget.apply()).status,200);
  const lost=await get(lostName);
  await create(restore,[lost.id]);
  const job=await prepare([file(restore,[target.id]),file(mount+' undo peer',[])]);
  assert.equal((await job.apply()).status,200);
  await http.json('/api/monitors/'+lost.id+'/erase',{name:mount+' temporary target'});
  const beforeUndo=await snapshot();
  const progress=()=>db.prepare('SELECT state,checkpoint,reversal_cursor,reversal_hash,fence FROM ik_jobs WHERE id=(SELECT job_id FROM ik_door_plans WHERE id=?)').bind(job.planId).first();
  const committed=await progress();assert.equal(committed.state,'completed');
  for(let attempt=0;attempt<2;attempt++){
   const refusal=await job.undo();assert.equal(refusal.status,409);
   assert.deepEqual(await snapshot(),beforeUndo);
   assert.deepEqual(await progress(),{...committed,state:'undoing',fence:committed.fence+1});
  }
  const restoredTarget=await prepare([file(lostName,[])],lostNamespace);
  assert.equal((await restoredTarget.apply()).status,200);
  assert.equal((await get(lostName)).id,lost.id);
  assert.equal((await job.undo()).status,200);
  assert.deepEqual(JSON.parse((await get(restore)).definition).dependencies,[lost.id]);
  console.log('PASS '+mount+' import linked create, replace, forward sibling, restore, atomic refused apply/undo and retry');
 }
}
