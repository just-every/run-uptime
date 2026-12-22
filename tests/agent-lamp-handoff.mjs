import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {dispatchNotifications} from '../runners/src/notification-dispatch.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {prepareIncident} from './agent-conformance/incident.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';

const origin='https://status.example.com';
await withDrillInstallation(async({c,cookie,bindings})=>{
 const client={request:fetch,origin:c.origin,cookie},http=nativeHttp(client);
 await freshFactor(client);
 const key=randomBytes(32).toString('base64url'),path='/api/intake/01JF8Z6W3Q4R5S6T7V8X9Y0ZAB/'+key;
 const joined=await c.tool('uptime.destinations.connect_lamp',{url:origin+path});
 assert.equal(joined.result.isError,false);
 await http.json('/api/notifications/destinations',{kind:'webhook',name:'Control',url:'https://other.example.com'+path});
 const {incident}=await prepareIncident(http);
 const read=async()=>{
  const answer=await c.tool('uptime.incidents.read',{id:incident.id});
  assert.equal(answer.result.isError,false);
  return answer.result.structuredContent.transport.jobs;
 };
 const rpc=(url,body)=>http.json(url,body,{headers:{'x-runner-key':bindings.UPTIME_RUNNER_KEY}});
 const receipt={status:202,incidentId:'01JF8Z6W3Q4R5S6T7V8X9Y0ZAC',receiptId:'01JF8Z6W3Q4R5S6T7V8X9Y0ZAD',replayed:false};
 const attempts=[];
 const send=()=>dispatchNotifications(rpc,{async send(wire,start){
  await start();
  if(wire.url===origin+path){
   attempts.push(wire.headers['webhook-id']);
   if(attempts.length===1)return {status:429,headers:{'retry-after':'2'},body:''};
  }
  return {status:202,headers:{},body:JSON.stringify(receipt)};
 }});
 await send();
 const pending=(await read()).find(job=>job.state==='queued');
 assert.equal(pending.lastAttempt.status,429);
 assert.ok(pending.nextAttemptAt>=pending.lastAttempt.finishedAt+2000);
 await delay(Math.max(0,pending.nextAttemptAt-Date.now()+20));
 await send();await send();
 const jobs=await read(),matched=jobs.filter(job=>job.lamp);
 assert.equal(jobs.length,2);
 assert.equal(matched.length,1,'a different origin returning the same JSON has no Lamp authority');
 assert.equal(matched[0].jobRef,pending.jobRef);
 assert.equal(matched[0].lamp.incidentId,receipt.incidentId);
 assert.equal(matched[0].lastAttempt.number,2);
 assert.equal(matched[0].nextAttemptAt,null);
 const [open]=(await c.tool('uptime.incidents.list',{})).result.structuredContent.items;
 assert.equal(open.id,incident.id);
 assert.deepEqual(open.lamp.map(notice=>notice.incidentId),[receipt.incidentId],'the open incident names its Lamp notice, and only the configured one');
 assert.ok(!JSON.stringify(jobs).includes(key)&&!JSON.stringify(jobs).includes(receipt.receiptId));
 assert.equal(attempts.length,2);assert.equal(attempts[0],attempts[1]);
 // Lamp has no component for this monitor: the alert it refused is told apart from one it never got.
 const {incident:unmapped}=await prepareIncident(http);
 await dispatchNotifications(rpc,{async send(wire,start){await start();return wire.url===origin+path?{status:400,headers:{},body:'{}'}:{status:202,headers:{},body:'{}'}}});
 const {items}=(await c.tool('uptime.incidents.list',{})).result.structuredContent,refused=items.find(item=>item.id===unmapped.id);
 assert.deepEqual([refused.lamp,refused.lampRefused.status],[[],400]);
 assert.equal(items.find(item=>item.id===incident.id).lampRefused,undefined);
 console.log('PASS incident MCP read links only the configured Lamp intake after a delayed retry');
},{bindings:{LAMP_INTAKE_ORIGIN:origin}});
