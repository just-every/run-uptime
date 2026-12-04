import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

export async function decide(http,pending,tool,action){
 const handle=pending.result?._meta?.['com.runeditrun/error']?.approval??pending.result?._meta?.['com.runeditrun/approval'];
 assert.ok(handle?.id,tool+' must enter the named approval queue: '+errorCode(pending)+' '+Object.keys(pending.result?._meta??{}));
 const path='/agents/api/approvals/'+encodeURIComponent(handle.id);
 const {approval}=await http.json(path);
 assert.equal(approval.tool,'uptime.'+tool);assert.equal(approval.state,'pending');
 const decision=await http.json(path+'/'+action,{revision:approval.revision,summary_sha256:approval.summary_sha256});
 assert.equal(decision.approval.state,action==='approve'?'executed':'rejected',decision.approval.code??tool);
}

export async function checkHeldRequests({manager,policy,http,mutate,invoke,ok,ordinary,owned,cleanup}){
 await manager.policy(policy({do:'approval',approver:['sponsor'],wait:'PT1H'}));
 const before=await ok('monitors.list',{});
 await decide(http,await mutate('monitors.create',owned),'monitors.create','reject');
 await decide(http,await mutate('monitors.dispose',{id:cleanup.id,version:cleanup.version}),'monitors.dispose','reject');
 const args={id:ordinary.id,confirmation:ordinary.name};
 assert.equal(errorCode(await mutate('privacy.erase',args)),'native_proof_required');
 const proof=await http.json('/agents/native-proof',{agent_id:manager.agentId,tool:'uptime.privacy.erase',arguments:args});
 const wider=await invoke('privacy.erase',{...args,idempotency_key:randomUUID()},undefined,{'com.runeditrun/native-proof':proof.reference});
 await decide(http,wider,'privacy.erase','reject');
 assert.deepEqual((await ok('monitors.list',{})).items.map(m=>[m.id,m.revision]),before.items.map(m=>[m.id,m.revision]));
}
