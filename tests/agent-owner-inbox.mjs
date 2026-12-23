import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {dispatchNotifications} from '../runners/src/notification-dispatch.mjs';
import {errorCode} from '../src/base/modules/agent-door/conformance/protocol.mjs';
import {freshFactor,nativeHttp} from './agent-conformance/http.mjs';
import {withDrillInstallation} from './agent-drill-journey.mjs';

// A new installation's owner's agent points alerts at the owner, sends a drill and reads back whether it arrived.
const mail=[],apiKey=randomUUID(),watched='https://watcher.example.test/ping/'+randomUUID();let calls=0;
await withDrillInstallation(async({c,db,cookie,bindings,worker})=>{
 mail.length=0; // The owner's own sign-in link.
 const http=nativeHttp({request:fetch,origin:c.origin,cookie});
 const ok=async(name,args)=>{const answer=await c.tool('uptime.destinations.'+name,args);assert.equal(answer.result?.isError,false,name+' '+errorCode(answer));return answer.result.structuredContent};
 const made=(await c.tool('uptime.monitors.create',{definition:{name:'Shop',type:'http',url:'https://shop.example.com/',enabled:false}})).result.structuredContent;
 assert.deepEqual([made.alerts.reaches,made.warnings.map(warning=>warning.code)],[[],['outage_reaches_nobody']],'a check that alerts nobody says so');
 assert.match(made.warnings[0].reason,/uptime\.destinations\.propose/);
 assert.deepEqual([made.watchedFrom.externalCheck.host,made.watchedFrom.externalCheck.chosen],['example.com','built_in_default']);
 assert.equal(errorCode(await c.tool('uptime.destinations.connect_owner',{address:'someone.else@example.test'})),'undeclared_arguments','an address the agent sends is never used');
 const joined=await ok('connect_owner',{});
 assert.deepEqual([joined.kind,joined.enabled,joined.recipient,joined.existing],['email',true,"the owner's own sign-in address",false]);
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

 // Another address: the agent proposes it, and only a person with a fresh second factor switches it on.
 const address='ops@example.test',proposed=await ok('propose',{address});
 assert.deepEqual([proposed.enabled,proposed.existing],[false,false]);assert.ok(!JSON.stringify(proposed).includes(address));
 for(const verb of ['test','drill'])assert.equal(errorCode(await c.tool('uptime.destinations.'+verb,{id:proposed.id})),'owner_confirmation_required');
 const enabling={enabled:true,name:'Operations'};
 assert.equal(errorCode(await c.tool('uptime.destinations.update',{id:proposed.id,destination:enabling})),'native_proof_required','the agent cannot confirm its own proposal');
 const confirm=()=>fetch(c.origin+'/api/notifications/destinations/'+proposed.id,{method:'PATCH',headers:{origin:c.origin,cookie,'content-type':'application/json'},body:JSON.stringify(enabling)});
 assert.equal((await confirm()).status,403);assert.equal((await ok('read',{id:proposed.id})).enabled,false);
 await freshFactor({request:fetch,origin:c.origin,cookie});
 assert.equal((await confirm()).status,200);
 await ok('test',{id:proposed.id});await dispatchNotifications(rpc,{async send(){throw Error('only email is expected')}});
 assert.deepEqual(mail.filter(sent=>sent.personalizations.some(to=>to.to.some(one=>one.email===address))).map(sent=>sent.subject),['Test notification: Uptime'],'nothing went there before the owner confirmed it');
 assert.equal((await ok('read',{id:proposed.id})).latestTest.state,'accepted');
 assert.deepEqual([(await ok('propose',{address})).id,(await ok('propose',{address})).enabled],[proposed.id,true]);
 console.log("PASS the owner's agent points alerts at the owner, drills it and reads acceptance apart from receipt");

 // Who notices when Uptime itself stops: the agent proposes an outside service, and Uptime calls it only after the owner's yes.
 const watcher=async(verb,args={})=>{const answer=await c.tool('uptime.watcher.'+verb,args);assert.equal(answer.result?.isError,false,verb+' '+errorCode(answer));return answer.result.structuredContent};
 const run=async()=>(await worker.getWorker()).scheduled({cron:'* * * * *'}),choose=body=>http.send('/api/outside-watcher',body);
 assert.equal((await watcher('read')).state,'missing');
 assert.equal((await c.tool('uptime.monitors.list')).result.structuredContent.outsideWatcher,'missing');
 for(const refused of ['http://watcher.example.test/x','https://10.0.0.8/x','https://localhost/x',c.origin.replace('http:','https:')+'/x'])
  assert.equal(errorCode(await c.tool('uptime.watcher.propose',{address:refused})),'invalid_address',refused);
 const offer=await watcher('propose',{address:watched});
 assert.deepEqual([offer.state,offer.proposed.host],['missing','watcher.example.test']);assert.ok(!JSON.stringify(offer).includes(watched),'the address is a secret');
 await run();assert.equal(calls,0,'nothing is called before the owner says yes');
 assert.equal((await choose({accept:offer.proposed.proposedAt-1})).status,400,'a yes counts for the proposal on the screen only');
 const agreed=await choose({accept:offer.proposed.proposedAt});assert.equal(agreed.status,200);assert.equal((await agreed.json()).state,'waiting');
 await run();assert.equal(calls,1);assert.equal((await watcher('read')).state,'working');
 assert.equal((await(await choose({url:null})).json()).state,'missing');
 console.log('PASS an outside service that notices when Uptime itself stops: proposed by the agent, called only after the owner agreed, read back as working');
},{bindings:{MAIL_PROVIDER:'sendgrid',SENDGRID_API_KEY:apiKey},async outbound(request){
 if(request.url===watched){calls++;return new Response(null,{status:204})}
 if(new URL(request.url).hostname!=='api.sendgrid.com')return new Response(null,{status:404});
 assert.equal(request.headers.get('authorization'),'Bearer '+apiKey);mail.push(await request.json());return new Response(null,{status:202});
}});
