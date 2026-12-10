import assert from 'node:assert/strict';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';

// The company manager joins Uptime to the company's own Lamp through the owner's Business agent: no second factor,
// even with one enrolled, and only for the Lamp address on the deploy's LAMP_INTAKE_ORIGIN in the default signed JSON.
// Every other address is refused at the same door with nothing saved.
export async function proveLampJoin({c,db,lampOrigin,providerRequests}){
 const tool='uptime.destinations.connect_lamp',intake=`${lampOrigin}/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/${'k'.repeat(43)}`;
 const owner=await db.prepare("SELECT id FROM oa_operators WHERE role='owner'").first();
 assert.ok(await db.prepare('SELECT 1 FROM uptime_mfa_factors WHERE operator_id=?').bind(owner.id).first(),'the owner holds a second factor');
 const destinations=async()=>(await db.prepare('SELECT COUNT(*) n FROM notification_destinations').first()).n,before=await destinations();
 const exemptions=async()=>(await db.prepare("SELECT actor_kind,actor_ref,subject_kind FROM uptime_audit WHERE action='step_up_exempt_lamp'").all()).results;
 for(const url of['https://hooks.example.com/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/'+'k'.repeat(43),lampOrigin+'/',intake+'?k=1',intake.replace(lampOrigin,lampOrigin+'.attacker.example'),`${lampOrigin}/api/other/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/${'k'.repeat(43)}`]){
  const refused=await c.tool(tool,{url,enabled:false});
  assert.equal(errorCode(refused),'lamp_address_required',`a wider destination is refused: ${url}`);
 }
 assert.equal(await destinations(),before,'no refusal saves a destination');
 assert.deepEqual(await exemptions(),[],'no refusal is recorded as an exemption');
 const joined=await c.tool(tool,{url:intake,name:'12ui Lamp',enabled:false});
 assert.equal(joined.result?.isError,false,errorCode(joined));
 const saved=joined.result.structuredContent;
 assert.deepEqual([saved.name,saved.kind,saved.enabled],['12ui Lamp','webhook',false]);
 assert.equal(saved.signingSecret,undefined,'the signing secret stays in Uptime');
 assert.equal(await destinations(),before+1);
 const audit=await exemptions();
 assert.equal(audit.length,1);assert.equal(audit[0].actor_kind,'feature');assert.equal(audit[0].subject_kind,'destination');
 assert.equal(audit[0].actor_ref,'agent:'+c.agentId,'the exemption is audited to the agent');
 assert.equal(providerRequests.length,0,'joining sends nothing');
 for(const table of['agent_door_audit','agent_door_calls'])assert.ok(!JSON.stringify((await db.prepare(`SELECT * FROM ${table}`).all()).results).includes('k'.repeat(43)),`${table} never holds Lamp's key`);
 console.log('PASS the owner\'s Business agent joins Uptime to the deploy-named Lamp with a factor enrolled and no proof; every wider address is refused with nothing saved');
}
