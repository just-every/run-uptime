import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {dispatchNotifications} from '../runners/src/notification-dispatch.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {nativeHttp} from './agent-conformance/http.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';

// A new installation's owner's agent points alerts at the owner, sends a drill and reads back whether it arrived.
const mail=[],apiKey=randomUUID();
await withDrillInstallation(async({c,db,cookie,bindings})=>{
 const http=nativeHttp({request:fetch,origin:c.origin,cookie});
 const ok=async(name,args)=>{const answer=await c.tool('uptime.destinations.'+name,args);assert.equal(answer.result?.isError,false,name+' '+errorCode(answer));return answer.result.structuredContent};
 const joined=await ok('connect_owner',{address:'someone.else@example.test'});
 assert.deepEqual([joined.kind,joined.enabled,joined.recipient,joined.existing],['email',true,"the owner's own sign-in address",false],'an address the agent sends is never used');
 assert.ok(!JSON.stringify(joined).includes(bindings.OWNER_EMAIL),'the address stays in Uptime');
 const {id}=joined,read=()=>ok('read',{id});
 let seen=await read();
 assert.deepEqual([seen.proof.state,seen.latestDrill],['never',null]);

 await ok('drill',{id});
 const rpc=(url,body)=>http.json(url,body,{headers:{'x-runner-key':bindings.UPTIME_RUNNER_KEY}});
 await dispatchNotifications(rpc,{async send(){throw Error('only email is expected')}});
 assert.equal(mail.length,1);assert.deepEqual(mail[0].personalizations[0].to.map(to=>to.email),[bindings.OWNER_EMAIL]);
 seen=await read();
 assert.deepEqual([seen.latestDrill.state,seen.latestDrill.confirmation,seen.proof.state],['accepted','pending','never'],'provider acceptance is not receipt');

 // The recipient's own step: open the link in the message and confirm.
 const token=/alert-drill\?token=(\S+)/.exec(mail[0].content.find(part=>part.type==='text/plain').value)[1];
 assert.ok(!JSON.stringify(seen).includes(token),'the agent never holds the confirmation link');
 const confirmed=await fetch(c.origin+'/alert-drill',{method:'POST',headers:{origin:c.origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})});
 assert.equal(confirmed.status,200);
 seen=await read();
 assert.deepEqual([seen.latestDrill.confirmation,seen.proof.state],['confirmed','proven']);

 // The owner switches it off. Joining again neither adds a second one nor turns it back on.
 await db.prepare('UPDATE notification_destinations SET enabled=0 WHERE id=?').bind(id).run();
 assert.deepEqual(await ok('connect_owner',{enabled:true}),{id,name:'Owner email',kind:'email',enabled:false,recipient:joined.recipient,existing:true});
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM notification_destinations').first()).n,1);
 console.log("PASS the owner's agent points alerts at the owner, drills it and reads acceptance apart from receipt");
},{bindings:{MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:apiKey},async outbound(request){
 if(new URL(request.url).hostname!=='api.sendgrid.com')return new Response(null,{status:404});
 assert.equal(request.headers.get('authorization'),'Bearer '+apiKey);mail.push(await request.json());return new Response(null,{status:202});
}});
