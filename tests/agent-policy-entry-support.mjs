import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {allDeliveredMessages} from './mail-provider-fixture.mjs';
import {shownClasses} from './agent-relay-state-support.mjs';
import {policyEnvelope} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

// Exercise the same monitor update before binding, with no policy document,
// and under an autonomous policy.
export async function provePolicyEntry({c,worker,origin,cookie,providerRequests}){
 const db=await worker.getD1Database('DB');
 const native=async(path,body)=>{
  const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',redirect:'manual',headers:{origin,cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(response.status,body===undefined?200:201,'authenticated owner door');return response.json();
 };
 const monitor=await native('/api/monitors',{name:'synthetic-uptime-policy-entry',type:'http',network:'public',url:'https://example.com/health',method:'GET',assertions:{status:200},intervalMs:60000,timeoutMs:5000,retries:0,probes:['local-a'],failureQuorum:1,confirmSlots:1,recoverSlots:1,freshnessMs:120000,enabled:false});
 const original=await native('/api/v1/monitors/'+monitor.id);
 assert.equal(original.enabled,false);
 const args={id:monitor.id,version:monitor.revision,expected_revision:monitor.revision,definition:{name:'synthetic-uptime-policy-entry-renamed'},idempotency_key:randomUUID()};
 const snapshot=async()=>{
  const tables=(await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name<>'public_rate_limits' AND name NOT LIKE 'sqlite_%' AND name NOT GLOB '_cf_*' ORDER BY name").all()).results;
  const entries=[];
  for(const {name} of tables)entries.push([name,(await db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}" ORDER BY rowid`).all()).results]);
  return Object.fromEntries(entries);
 };
 const unbound=await snapshot(),networkBefore=structuredClone(providerRequests),mailBefore=allDeliveredMessages().length;
 assert.equal(c.calls.length,0,'the monitor rename is the first MCP invocation');
 assert.equal(c.adoptedPolicy,undefined,'the client has adopted no policy');
 assert.ok(unbound.agent_door_state.every(row=>row.envelope===null&&row.local_document===null&&row.local_revision===0),'no policy answer has been stored');
 const challenged=await c.tool('uptime.monitors.update',args);
 assert.equal(challenged.status,401,'a Business token requires the first signed envelope');
 assert.match(challenged.headers.get('www-authenticate')??'',/\bresource_metadata=/);
 assert.equal(challenged.result,undefined);
 assert.deepEqual(await snapshot(),unbound,'unbound Business authentication changes no durable rows');
 assert.deepEqual(providerRequests,networkBefore);
 assert.equal(allDeliveredMessages().length,mailBefore);

 const {policy,payload}=await policyEnvelope(c,null);
 const adopted=await c.request('/api/rer/agent-policy',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({policy})});
 assert.equal(adopted.status,200);
 assert.deepEqual((await adopted.json()).adopted,{seq:payload.seq,revision:payload.revision});
 c.seq=payload.seq;c.revision=payload.revision;
 const before=await snapshot(),callsBefore=c.calls.length;
 const adoptions=before.agent_door_events.filter(row=>row.uri===`${origin}/agents/policy/${payload.seq}`);
 assert.equal(adoptions.length,1,'the door records when it first adopted the sequence');
 assert.ok(Number.isFinite(Date.parse(JSON.parse(adoptions[0].event).at)));
 const storedEnvelope=JSON.parse(before.agent_door_state[0].envelope),[receipt]=before.uptime_policy_receipt;
 assert.deepEqual([receipt.seq,receipt.iat],[payload.seq,payload.iat]);assert.match(receipt.policy_sha256,/^[a-f0-9]{64}$/,'the door keeps the digest of the exact signed policy');
 assert.deepEqual(storedEnvelope,payload,'the signed null document is the current policy envelope');
 assert.deepEqual(before.agent_door_agents,[]);
 assert.deepEqual(before.agent_door_audit,[]);
 assert.deepEqual(before.agent_door_relay,[]);
 const refused=await c.tool('uptime.monitors.update',args);
 assert.equal(c.calls.length,callsBefore+1);
 assert.equal(refused.status,200,'MCP returns a policy refusal');
 assert.equal(errorCode(refused),'policy_unset');
 assert.equal(refused.result.isError,true);
 assert.equal(refused.result.resultType,'complete','no pending execution is returned');
 const error=refused.result._meta['com.runeditrun/error'];
 const setupUrl=`${c.signer.issuer}/business/${encodeURIComponent(c.business)}/settings/policy`;
 assert.equal(error.setup_url,setupUrl,'the refusal links to the bound Business policy settings');
 const {message,next,...said}=JSON.parse(refused.result.content[0].text);
 assert.deepEqual(said,error,'agent-readable content carries the same refusal and setup link');
 assert.match(message,/no answer yet/);assert.ok(next.includes(setupUrl),'the answer says where a person can set the policy');
 for(const field of ['structuredContent','requestState','inputRequests'])assert.equal(refused.result[field],undefined,'no success or pending result');
 for(const field of ['com.runeditrun/receipt','com.runeditrun/approval','com.runeditrun/review'])assert.equal(refused.result._meta[field],undefined,'no execution or review handle');
 assert.equal(refused.decision.disposition,'unset');
 assert.equal(refused.decision.revision,payload.revision);
 shownClasses(refused,[{class:'standard',facts:{measure:1}}],'the valid paused name edit was classified without scheduling or request effects');
 assert.ok(refused.decision.classes.every(row=>row.rule===null&&row.do==='unset'));
 const after=await snapshot();
 assert.deepEqual(Object.keys(after),Object.keys(before),'no durable table is created or removed');
 // The admitted identity and the Business refusal audit are the only writes.
 const refusalTables=['agent_door_agents','agent_door_audit','agent_door_relay'];
 for(const table of Object.keys(before))if(!refusalTables.includes(table))assert.deepEqual(after[table],before[table],`${table}: unset policy changes no durable rows`);
 assert.equal(after.agent_door_agents.length,1);
 const admitted=after.agent_door_agents[0],sponsor=before.oa_operators.find(row=>row.email===c.person.email);
 assert.ok(sponsor,'the admitted sponsor is the real native owner');
 assert.equal(admitted.id,c.agentId);assert.equal(admitted.sponsor,sponsor.id);assert.equal(admitted.revoked,0);assert.equal(admitted.requests,1);
 assert.equal(after.agent_door_audit.length,1);
 const audit=JSON.parse(after.agent_door_audit[0].row);
 assert.equal(audit.agent.id,c.agentId);assert.equal(audit.sponsor.id,sponsor.id);
 assert.equal(audit.door,'mcp');assert.equal(audit.tool,'uptime.monitors.update');assert.equal(audit.idempotency_key,args.idempotency_key);
 assert.deepEqual(audit.resource,{kind:'monitor',id:monitor.id});assert.deepEqual(audit.classes,[{class:'standard',facts:{measure:1}}]);
 assert.equal(audit.decision,'unset');assert.equal(audit.outcome,'refused');assert.equal(audit.code,'policy_unset');
 assert.equal(audit.revision,payload.revision);
 assert.equal(audit.approval,null);assert.equal(audit.review,null);
 assert.deepEqual(after.agent_door_relay.map(({business,decision_id})=>({business,decision_id})),[{business:c.business,decision_id:audit.id}]);
 assert.deepEqual(providerRequests,networkBefore,'no provider request leaves the Worker');
 assert.equal(allDeliveredMessages().length,mailBefore,'no intercepted mail leaves the Worker');
 assert.deepEqual(await native('/api/v1/monitors/'+monitor.id),original,'the owner still sees the original name, revision and paused state');
 console.log(`PROBE SURFACE-005 acceptance-5-first-call: MCP monitor rename before Business binding -> 401 with no durable changes; after signed null policy -> policy_unset with Business policy settings, no success or pending execution, no provider traffic; ${Object.keys(before).length-refusalTables.length} durable tables unchanged, only agent identity and the Business refusal audit added`);
 return {async proveAllowed(){
  const accepted=await c.tool('uptime.monitors.update',args);
  assert.equal(accepted.result?.isError,false,'the identical rename succeeds after explicit autonomous policy adoption');
  assert.equal(accepted.result.structuredContent.revision,monitor.revision+1);
  const current=await native('/api/v1/monitors/'+monitor.id);
  assert.equal(current.name,args.definition.name);assert.equal(current.revision,monitor.revision+1);assert.equal(current.enabled,false);
  assert.deepEqual(providerRequests,networkBefore);assert.equal(allDeliveredMessages().length,mailBefore);
  console.log('PASS SURFACE-005 first-call refusal and unchanged native state; the identical authorized rename completes once policy is adopted');
 }};
}
