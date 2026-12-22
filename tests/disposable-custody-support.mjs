import {accessToken,autonomousPolicy} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

/** The caller can read the monitor, so the refusal says who must remove it and why, never that it is missing. */
export function ownerRemoval(refused){
 assert.equal(errorCode(refused),'owner_removal_required');
 const {reason}=refused.result._meta['com.runeditrun/error'];
 assert.match(reason,/workspace owner must remove it/);
 return reason;
}

export async function completedExport(http){
 const base='/api/archive-transfer/exports',created=await http.json(base,{});
 const path=base+'/'+created.id;
 let progress=await http.json(path);
 while(progress.phase==='building')progress=await http.json(path+'/advance',{expectedPart:progress.completed,maxParts:16});
 assert.equal(progress.phase,'complete');
 const download=async()=>{const response=await http.send(path+'/download');assert.equal(response.status,200);return createHash('sha256').update(await response.text()).digest('hex')};
 return {download,downloadStatus:async()=>(await http.send(path+'/download')).status,abort:()=>http.json(path+'/abort',{})};
}

export async function interruptDisposal({db,c,invoke,ok,removal,restart}){
 // Fail only the final outcome write. The native transaction and its receipt
 // have already committed. Never alter a clock, credential or decision.
 const before=await db().prepare('SELECT count(*) n FROM uptime_erasure_receipts').first('n');
 await db().exec("CREATE TRIGGER test_completion_interrupt BEFORE UPDATE OF outcome ON agent_door_calls WHEN NEW.outcome IS NOT NULL BEGIN SELECT RAISE(ABORT,'synthetic result interruption'); END");
 try{const attempt=await invoke('monitors.dispose',removal);assert.ok(attempt.result?.isError||attempt.error||attempt.status>=400||!attempt.result?.structuredContent?.removed)}
 finally{await db().exec('DROP TRIGGER test_completion_interrupt')}
 assert.equal(await db().prepare('SELECT count(*) n FROM uptime_erasure_receipts').first('n'),before+1);
 const claim=await db().prepare('SELECT outcome,decision_id,digest FROM agent_door_calls WHERE key=?').bind(removal.idempotency_key).first();
 assert.equal(claim.outcome,null);
 const witness=await db().prepare('SELECT w.argument_digest,r.* FROM uptime_agent_disposable_receipts w JOIN uptime_erasure_receipts r ON r.id=w.receipt_id WHERE w.decision_id=?').bind(claim.decision_id).first();
 assert.equal(witness.argument_digest,claim.digest);
 await restart();
 const denied=autonomousPolicy();denied.rules.unshift({id:'retain-history',class:'destructive',do:'blocked'});
 await c.adopt(denied);
 assert.equal(errorCode(await invoke('monitors.dispose',removal)),'policy_blocked','current policy also governs interrupted recovery');
 await c.adopt(autonomousPolicy());
 assert.equal((await invoke('monitors.dispose',removal,{token:await accessToken(c,{consent:randomUUID()})})).result?.structuredContent?.receiptId,undefined);
 assert.equal((await db().prepare('SELECT outcome FROM agent_door_calls WHERE key=?').bind(removal.idempotency_key).first()).outcome,null);
 assert.equal(errorCode(await invoke('monitors.dispose',{...removal,version:removal.version+1})),'idempotency_conflict');
 assert.equal(errorCode(await invoke('monitors.dispose',{...removal,idempotency_key:randomUUID()})),'not_found');
 const expected={id:removal.id,removed:true,receiptId:witness.id,receipt:{id:witness.id,entityKind:'monitor',counts:JSON.parse(witness.counts),completedAt:witness.completed_at}};
 assert.deepEqual(await ok('monitors.dispose',removal),expected);
 assert.deepEqual(await ok('monitors.dispose',removal),expected);
 assert.equal(await db().prepare("SELECT COUNT(*) n FROM uptime_audit WHERE action='erase' AND subject_ref=?").bind(witness.id).first('n'),1);
 assert.equal(await db().prepare('SELECT count(*) n FROM uptime_erasure_receipts').first('n'),before+1);
 console.log('DISPOSAL_RECEIPT '+JSON.stringify(expected.receipt));
 console.log('PASS interrupted result write: exact retained claim and native receipt recovered after restart; one audit and erasure, original counts and time');
 return expected;
}

export async function attachedImport({http,name}){
 const post=(step,body)=>http.json('/api/operator/import/'+step,body,{headers:{'x-import-source':'uptimerobot'}});
 const bytes=Buffer.from(JSON.stringify({data:[{id:9131,friendlyName:name,url:'https://custody.example.test/',type:'HTTP',interval:60,timeout:5}],nextLink:null})+'\n');
 const digest=createHash('sha256').update(bytes).digest('hex');
 const {uploadId}=await post('uploads',{name:'synthetic.ndjson',bundleSha256:digest,totalBytes:bytes.length,totalChunks:1,index:0,chunkSha256:digest,base64:bytes.toString('base64')});
 return {uploadId,plan:()=>post('plan',{uploadId}),cancel:planId=>post('undo',{planId})};
}

export async function proveSharedActivity({definition,http,ok,invoke,foreign,db}){
 const create=name=>ok('monitors.create',{lifecycle:'creator_managed',definition:{...definition,name}});
 const remove=m=>invoke('monitors.dispose',{id:m.id,version:m.revision});
 const ownerErase=m=>http.json('/api/monitors/'+m.id+'/erase',{name:m.name});
 for(const source of ['foreign consent','native owner']){
  const m=await create('Route custody '+source);
  const route={scope:'monitor',mode:'selected',destinationIds:[],expectedRevision:0};
  const preview=await ok('routes.preview',{id:m.id,route});
  if(source==='foreign consent'){
   const edited=await invoke('routes.update',{id:m.id,route,digest:preview.digest},{token:foreign});
   assert.equal(edited.result?.isError,false);
  }else await http.json('/api/monitors/'+m.id+'/alert-route/apply',{...route,digest:preview.digest});
  assert.match(ownerRemoval(await remove(m)),/edited its alert route/);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM alert_route_changes WHERE scope_kind='monitor' AND scope_value=?").bind(m.id).first('n'),1);
  await ownerErase(m);
 }
 for(const source of ['creator','foreign consent','native owner']){
  const m=await create('Manual custody '+source);
  const running=await ok('monitors.resume',{id:m.id,version:m.revision});
  if(source==='native owner')await http.json('/api/monitors/'+m.id+'/run',{});
  else{
   const queued=await invoke('checks.run',{id:m.id,version:running.revision},source==='creator'?{}:{token:foreign});
   assert.equal(queued.result?.structuredContent?.queued,true);
  }
  const paused=await ok('monitors.pause',{id:m.id,version:running.revision});
  if(source==='creator')assert.equal((await remove(paused)).result.structuredContent.removed,true);
  else{
   assert.match(ownerRemoval(await remove(paused)),/manual check/);
   assert.equal(await db.prepare('SELECT COUNT(*) n FROM slots WHERE monitor_id=? AND manual=1').bind(m.id).first('n'),1);
   await ownerErase(m);
  }
 }
 console.log('PASS creator and foreign consent route/manual activity, native owner route/manual history; owner retains shared custody');
}

export async function proveNativeRevocation({definition,http,c,invoke}){
 const agent=randomUUID(),token=await accessToken(c,{act:{sub:agent,name:'Synthetic custody operator',specialist:'monitoring-operator'}});
 const call=(name,args)=>invoke(name,args,{token});
 const creation={lifecycle:'creator_managed',definition};
 const first=(await call('monitors.create',creation)).result.structuredContent;
 const second=(await call('monitors.create',creation)).result.structuredContent;
 const removal={id:first.id,version:first.revision,idempotency_key:randomUUID()};
 assert.equal((await call('monitors.dispose',removal)).result.structuredContent.removed,true);
 await http.json('/agents/api/agents/'+agent+'/revoke',{});
 for(const [name,args] of [['monitors.create',creation],['monitors.dispose',{id:second.id,version:second.revision}],['monitors.dispose',removal]]){
  const refused=await call(name,args);
  assert.equal(refused.status,401,'native agent revoke stops '+name);
 }
 await http.json('/api/monitors/'+second.id+'/erase',{name:second.name});
}

export async function interruptedApproval({c,definition,http,db,invoke,ok}){
 const m=await ok('monitors.create',{lifecycle:'creator_managed',definition});
 const policy=autonomousPolicy();
 policy.rules.unshift({id:'owner-disposal',class:'destructive',do:'approval',approver:['sponsor'],wait:'PT1H'});
 await c.adopt(policy);
 const args={id:m.id,version:m.revision,idempotency_key:randomUUID()};
 const retry=()=>invoke('monitors.dispose',args);
 const pending=await retry(),meta=pending.result._meta;
 const handle=meta['com.runeditrun/error']?.approval??meta['com.runeditrun/approval'];
 const path='/agents/api/approvals/'+handle.id;
 const {approval}=await http.json(path);
 assert.equal(approval.state,'pending');
 const count=()=>db.prepare('SELECT COUNT(*) n FROM uptime_erasure_receipts').first('n');
 const before=await count();
 await db.exec("CREATE TRIGGER test_approved_completion BEFORE UPDATE OF outcome ON agent_door_calls WHEN NEW.state='done' BEGIN SELECT RAISE(ABORT,'synthetic approval result interruption'); END");
 try{
  const response=await http.send(path+'/approve',{revision:approval.revision,summary_sha256:approval.summary_sha256});
  assert.ok(!response.ok);
 }finally{await db.exec('DROP TRIGGER test_approved_completion')}
 assert.equal(await count(),before+1);
 const recovered=await retry();
 assert.equal(recovered.result?.structuredContent?.removed,true,'approved disposal recovers its native receipt: '+errorCode(recovered));
 assert.equal((await http.json(path)).approval.state,'executed');
 assert.deepEqual((await retry()).result.structuredContent,recovered.result.structuredContent);
 assert.equal(await count(),before+1);
 await c.adopt(autonomousPolicy());
 console.log('PASS interrupted named approval completes the original admission and approval from a single native receipt');
}

export async function importArchiveCall(origin,sign,installationId,action,body){
 const bearer=await sign('rer-import-grant+jwt',{installationId,action,namespace:'uptimerobot',maxBytes:65536,maxChunks:2,maxRecords:10});
 return fetch(origin+'/api/rer/import/'+action,{method:'POST',headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},body:JSON.stringify(body)});
}
