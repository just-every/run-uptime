import {slackContent} from '../src/domain/notification-content.ts';
import {incidentUrl,notificationLocalTime} from '../src/domain/notification-context.ts';
import {validateDefinition} from '../src/domain/policy.mjs';
import {sealCredential} from '../src/domain/notification-credentials.server.ts';
export async function populateArchiveFixture(env){
 const now=Date.now()-1000,definition=JSON.stringify(validateDefinition({name:'Archive health',url:'https://example.test/health',enabled:true,retries:0,confirmSlots:1,alarm:{failures:1,periods:2,periodMs:60000},project:'Storefront',environment:'production',owner:'Payments team',outcome:'Customers can check out',tags:['checkout'],dependencies:[],maintenanceWindows:[{id:'archive-deploy',name:'Shipping deployment',timeZone:'America/New_York',mode:'pause',startsAt:now+60000,endsAt:now+120000}]},[]));
 const evidence=JSON.stringify({id:'observation',probe:'local-a',attempt:0,runnerVersion:'uptime-node/0.1.0',startedAt:now,completedAt:now,durationMs:0,outcome:'target_failure',status:503,bytes:0,checks:[{assertion:'status',pass:false,reason:'Status differs'}]});
 const event=JSON.stringify({schemaVersion:2,id:'event',kind:'trigger',eventType:'uptime.incident.firing',incidentKey:'incident:slot',state:'firing',title:'Down: Archive health',monitorId:'monitor',monitorRevision:1,monitorName:'Archive health',url:'https://example.test/health',slotId:'slot',observedAt:now,visibility:'private',evidenceRef:'/api/monitors/monitor/history',explanation:'Target failed',probes:[{name:'local-a',outcome:'target_failure',reason:'Status differs'}],consoleUrl:'http://127.0.0.1:15503'});
 const statements=[env.DB.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)').bind('monitor',1,definition,now,JSON.stringify({state:'Failing',confirmedFailure:true,notificationOpen:true,incidentKey:'incident:slot',recent:[[now,'F']],alarmWindows:{counts:[1,0],met:true}})),env.DB.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind('monitor',1,definition,now),env.DB.prepare('INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,?,?,?,?,?,?)').bind('slot','monitor',1,now,'complete',definition,'private-lease',now+60000,0,0),env.DB.prepare('INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,?,?,?,?,?,?)').bind('queued','monitor',1,now+1,'queued',definition,'private-queued-lease',now+60000,0,1),env.DB.prepare('INSERT INTO observations VALUES(?,?,?,?,?)').bind('observation','slot','local-a',0,evidence),env.DB.prepare('INSERT INTO outbox VALUES(?,?,?,?,?,?,?,?)').bind('event','monitor','slot','trigger',event,'pending',0,null)];
 for(const [kind,address] of [['email','archive-owner@example.test'],['webhook','https://example.test/private-destination'],['slack','https://hooks.slack.com/services/fixture/private/token']]){
  const identity={id:`credential-${kind}`,destination_id:kind,created_at:now},ciphertext=await sealCredential(env,identity,{endpoint:address,signing_secret:kind==='webhook'?'fixture-signing-secret':null});
  statements.push(env.DB.prepare('INSERT INTO notification_credentials(id,destination_id,created_at,ciphertext) VALUES(?,?,?,?)').bind(identity.id,kind,now,ciphertext),env.DB.prepare('INSERT INTO notification_destinations(id,name,kind,enabled,credential_id,created_at,deleted_at) VALUES(?,?,?,?,?,?,?)').bind(kind,`${kind} destination`,kind,1,identity.id,now,null),env.DB.prepare('INSERT INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at,state,code,finished_at,attempts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(`job-${kind}`,'event',kind,`${kind} destination`,kind,identity.id,event,now,kind==='email'?'accepted':'sending',kind==='email'?'mail_accepted':'waiting_for_runner',kind==='email'?now:null,1));
  if(kind==='email')continue;
  const envelope=JSON.stringify({id:`job-${kind}`,tenant:'uptime-notifications',destinationId:identity.id,event:'uptime.incident.firing',protocol:kind==='webhook'?'webhook':'slack.incoming-webhook.v1',body:kind==='webhook'?event:slackContent(JSON.parse(event))});
  if(kind==='webhook')statements.push(env.DB.prepare('INSERT INTO integration_replays VALUES(?,?,?,?,?)').bind('uptime-notifications','replay-webhook','private-fingerprint',JSON.stringify({...JSON.parse(envelope),id:'replay-webhook'}),now));
  statements.push(env.DB.prepare('INSERT INTO integration_deliveries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind('uptime-notifications',`job-${kind}`,'private-fingerprint','private-destination-hash',envelope,'sending',1,now,now,'private-claim',now+60000,1,'[]'),env.DB.prepare('INSERT INTO integration_attempts VALUES(?,?,?,?,?,?,?)').bind('uptime-notifications',`attempt-${kind}`,`job-${kind}`,1,now,null,null));
 }
 // Uptime on workerd stored a zero-offset zone's confirmed start as GMT+00:00 (Node 22 spells it GMT) in the incident
 // context and in the Slack body it sent; that retained delivery must travel through every archive door unchanged.
 const zeroOffset=JSON.stringify({...JSON.parse(event),id:'event-zero-offset',incidentKey:'incident:zero-offset',incidentContext:{version:2,confirmedStartedAt:now,confirmedRecoveredAt:null,downtimeSeconds:null,downtimeHuman:null,originalReason:'Target failed',failedLocations:[{probe:'local-a',name:'local-a',reason:'Status differs'}],timeZone:'UTC',incidentUrl:incidentUrl('http://127.0.0.1:15503','monitor','incident:zero-offset'),confirmedStartedLocal:notificationLocalTime(now,'UTC').replace(/GMT$/,'GMT+00:00'),confirmedRecoveredLocal:null}});
 const zeroOffsetEnvelope=JSON.stringify({id:'job-zero-offset',tenant:'uptime-notifications',destinationId:'credential-slack',event:'uptime.incident.firing',protocol:'slack.incoming-webhook.v1',body:slackContent(JSON.parse(zeroOffset))});
 statements.push(env.DB.prepare('INSERT INTO outbox VALUES(?,?,?,?,?,?,?,?)').bind('event-zero-offset','monitor','slot','trigger',zeroOffset,'sent',0,null),
  env.DB.prepare('INSERT INTO notification_jobs(id,event_id,destination_id,destination_name,kind,credential_id,event,created_at,state,code,finished_at,attempts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind('job-zero-offset','event-zero-offset','slack','slack destination','slack','credential-slack',zeroOffset,now,'accepted','slack_webhook_accepted',now,1),
  env.DB.prepare('INSERT INTO integration_deliveries VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind('uptime-notifications','job-zero-offset','private-fingerprint-zero-offset','private-destination-hash',zeroOffsetEnvelope,'accepted',1,now,now,null,null,1,'[]'),
  env.DB.prepare('INSERT INTO integration_attempts VALUES(?,?,?,?,?,?,?)').bind('uptime-notifications','attempt-zero-offset','job-zero-offset',1,now,now,JSON.stringify({kind:'accepted',code:'slack_webhook_accepted',status:200,responseExcerpt:'ok'})));
 statements.push(env.DB.prepare("UPDATE integration_deliveries SET state='accepted',claim=NULL,claim_until=NULL WHERE id='job-webhook'"),env.DB.prepare("UPDATE integration_attempts SET finished_at=?,outcome=? WHERE id='attempt-webhook'").bind(now,JSON.stringify({kind:'uncertain',code:'response_unknown'})),env.DB.prepare('INSERT INTO integration_resolutions VALUES(?,?,?,?,?)').bind('uptime-notifications','resolution-webhook','job-webhook',now,JSON.stringify({kind:'accepted',code:'owner_confirmed'})));
 await env.DB.batch(statements);
}
export async function populateProtocolArchiveFixture(env){
 const now=Date.now()-1000;
 // Protocol settings must survive both the current definition and immutable slot/revision validation.
 for(const [type,settings] of [
  ['tcp',{host:'database.example.com',port:5432,readBanner:true,bannerIncludes:'READY'}],
  ['dns',{name:'shop.example.com',recordType:'A',resolvers:['cloudflare','google','authoritative'],expect:{values:['203.0.113.10']},approved:{values:['203.0.113.11']}}],
  ['tls',{host:'shop.example.com',port:8443,warnDays:[30,14,7],owner:'Web team'}],
  ['domain',{name:'example.com',warnDays:[60,30,7],owner:'Finance'}],
 ]){
  const id=`archive-${type}`,saved=JSON.stringify(validateDefinition({name:`Storefront ${type}`,type,[type]:settings,enabled:true},[]));
  await env.DB.batch([
   env.DB.prepare('INSERT INTO monitors(id,revision,definition,next_due,state) VALUES(?,?,?,?,?)').bind(id,1,saved,now,JSON.stringify({state:'Unknown'})),
   env.DB.prepare('INSERT INTO revisions VALUES(?,?,?,?)').bind(id,1,saved,now),
   env.DB.prepare('INSERT INTO slots(id,monitor_id,revision,due_at,status,definition,lease_owner,lease_until,missed_count,manual) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(`${id}-slot`,id,1,now,'queued',saved,'private-lease',now+60000,0,0),
  ]);
 }
}
