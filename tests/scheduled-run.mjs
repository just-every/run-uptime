import assert from 'node:assert/strict';
import {testAuthBindings} from './auth-test-support.mjs';
import {withScheduledInstallation,refusedCleanup,minute,origin} from './scheduled-run-support.mjs';

// One failing part of the scheduled run takes nothing else with it, and nobody has to find out by themselves: the owner is told
// once through an address that has proven it arrives, and once when it is over. Without runs, an old pass is not a present one.
await withScheduledInstallation(async f=>{
 const watch=async name=>(await f.owner('/api/monitors',{name,url:`https://${name.toLowerCase()}.example.test/`,intervalMs:minute,retries:0,confirmSlots:1,recoverSlots:1})).data.id;
 const shop=await watch('Shop'),docs=await watch('Docs'),states=async()=>Object.fromEntries((await f.agent('uptime.monitors.list')).data.items.map(row=>[row.name,row.current.state]));
 const next=async()=>{f.advance(minute);f.visits.length=0;return f.run()};
 const about=pattern=>f.mail.filter(message=>pattern.test(message.subject));

 // The owner adds an inbox and proves it with a drill, as its recipient.
 const inbox=(await f.owner('/api/notifications/destinations',{name:'On duty',kind:'email',address:'on-duty@example.test'})).data;
 assert.equal((await f.owner(`/api/notifications/destinations/${inbox.id}/drill`,{})).status,202);
 await f.settle();assert.equal(await f.run(),true);
 const token=/alert-drill\?token=(\S+)/.exec(f.mail.find(message=>message.to[0]==='on-duty@example.test').text)[1];
 assert.equal((await f.fetcher(origin+'/alert-drill',{method:'POST',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})})).status,200);
 assert.equal(await next(),true);
 assert.deepEqual(await states(),{Shop:'Healthy',Docs:'Healthy'});
 const healthy=(await f.agent('uptime.incidents.list')).data.schedule;
 assert.deepEqual([healthy.state,healthy.failing],['running',[]]);

 // The clean-up is refused by a foreign key in every run while a site goes down: both sites are still visited and the alert leaves.
 const repair=await refusedCleanup(f.db,f.now());
 f.down.add('shop.example.test');f.mail.length=0;
 for(let i=0;i<4;i++){assert.equal(await next(),true,'clean-up alone does not fail the run');assert.deepEqual([...f.visits].sort(),['docs.example.test','shop.example.test'])}
 assert.deepEqual(await states(),{Shop:'Failing',Docs:'Healthy'});
 assert.equal(about(/Shop/).length,1,'the outage alert is delivered');
 assert.deepEqual(about(/Part of Uptime has stopped working/).map(message=>message.to[0]),['on-duty@example.test'],'told once in four runs, through the proven inbox');
 const failing=(await f.agent('uptime.incidents.list')).data.schedule;
 assert.equal(failing.state,'failing');assert.deepEqual(failing.failing.map(row=>[row.part,row.errorClass]),[['housekeeping','d1_constraint']]);
 assert.ok(failing.failing[0].since>healthy.lastRunAt&&failing.lastCompleteRunAt===healthy.lastCompleteRunAt&&failing.lastRunAt>failing.failing[0].since);
 assert.deepEqual((await f.owner('/api/overview?view=monitors')).data.runner.schedule,failing,'the owner reads the same');
 assert.deepEqual((await f.visitor('/health')).schedule,{state:'failing',lastRunAt:failing.lastRunAt,lastCompleteRunAt:failing.lastCompleteRunAt},'anyone can read when it last ran, and nothing about what it watches');

 // Repaired: one message, then quiet.
 await repair();f.down.clear();
 for(let i=0;i<3;i++)assert.equal(await next(),true);
 assert.equal(about(/Uptime works again/).length,1);assert.equal(about(/stopped working/).length,1);
 assert.equal((await f.agent('uptime.monitors.read',{id:shop})).data.schedule.state,'running');

 // Paused while down, the incident closes without a recovery. Once it is resumed and passes, whoever was told hears that it is over.
 f.down.add('shop.example.test');for(let i=0;i<2;i++)await next();
 const rules=async()=>(await f.agent('uptime.monitors.read',{id:shop})).data,pause=async(tool)=>{const read=await rules();assert.equal((await f.agent(tool,{id:shop,version:read.revision})).refused,false)};
 await pause('uptime.monitors.pause');f.mail.length=0;await next();await next();
 assert.equal(about(/Shop/).length,0,'a pause is not reported as a recovery');
 const [closed]=(await f.agent('uptime.incidents.list',{monitorId:shop,from:healthy.lastRunAt})).data.items;
 assert.equal(closed.closedReason,'monitor_paused');
 assert.ok(!(await f.agent('uptime.incidents.list',{monitorId:shop})).data.recovered.some(item=>item.id===closed.id),'nor listed as one');
 f.down.clear();await pause('uptime.monitors.resume');for(let i=0;i<3;i++)await next();
 assert.equal(about(/Shop/).length,1);

 // One stored definition is damaged, so its check cannot be planned or cannot finish: the other monitor is checked as before, and
 // the owner hears of the one that is not. Whoever has the inbox hears only of Docs by now, and is not told of Shop.
 const nobody={scope:'monitor',mode:'selected',destinationIds:[],expectedRevision:0},{digest}=(await f.owner(`/api/monitors/${shop}/alert-route/preview`,nobody)).data;
 assert.equal((await f.owner(`/api/monitors/${shop}/alert-route/apply`,{...nobody,digest})).status,200);
 const kept=await f.db.prepare('SELECT definition FROM monitors WHERE id=?').bind(shop).first('definition');
 const damage=(path,value)=>f.db.prepare('UPDATE monitors SET definition=json_set(?,?,json(?)) WHERE id=?').bind(kept,path,value,shop).run();
 f.mail.length=0;await damage('$.probes','"unknown"');await next();assert.deepEqual(f.visits,['docs.example.test']);
 await damage('$.assertions','null');
 for(let i=0;i<4;i++){await next();assert.ok(f.visits.includes('docs.example.test'))}
 const one=(await f.agent('uptime.monitors.list')).data;
 assert.deepEqual(one.schedule.failing.map(row=>[row.part,row.monitorId,row.name]),[['check',shop,'The check of Shop']]);
 assert.deepEqual(one.items.map(row=>[row.name,row.current.state]).sort(),[['Docs','Healthy'],['Shop','Unknown']],'its last pass is older than its interval');
 assert.deepEqual(f.mail.map(message=>message.subject),['Part of Uptime has stopped working']);
 await f.db.prepare('UPDATE monitors SET definition=? WHERE id=?').bind(kept,shop).run();
 await next();await next();
 assert.deepEqual(f.mail.map(message=>[message.subject,message.to[0]===testAuthBindings.OWNER_EMAIL]),[['Part of Uptime has stopped working',true],['Uptime works again',true]]);
 assert.deepEqual([(await states()).Shop,(await f.agent('uptime.monitors.list')).data.schedule.failing],['Healthy',[]]);

 // The schedule itself stops. Nothing inside can send a message, but whoever asks is told, and no old pass stays green.
 f.mail.length=0;const last=(await f.visitor('/health')).schedule.lastRunAt;
 f.advance(6*minute);
 assert.deepEqual([(await f.visitor('/health')).schedule.state,(await f.visitor('/health')).schedule.lastRunAt],['stopped',last]);
 const open=(await f.agent('uptime.incidents.list')).data;
 assert.equal(open.schedule.state,'stopped');assert.deepEqual(open.withoutIncident.map(row=>row.current.state),['Unknown','Unknown']);
 assert.match((await f.agent('uptime.monitors.read',{id:docs})).data.current.reason,/schedule has not run since/);
 assert.equal(await f.run(),true);await next();await next();
 assert.equal(about(/did not run for a while/).length,1,'the owner learns of the gap once it is over');
 assert.match(JSON.stringify(about(/did not run for a while/)[0]),/did not run between \w{3} \d{1,2}, \d{4}, .* and \w{3} \d{1,2}, \d{4}, .* It is running again/,'in the time zone of every other alert');

 // An agent updates Uptime, and no run comes for a while. It can read that and why, no old pass counts, and the owner is not mailed
 // unless it lasts or began before the update.
 const running=async()=>(await f.agent('uptime.incidents.list')).data,mails=()=>about(/did not run for a while/).length;
 const still=async(minutes,cause,count,message)=>{
  const from=(await running()).schedule.lastRunAt;f.mail.length=0;f.advance(minutes*minute);
  assert.equal(await f.run(),true);await next();
  const {schedule}=await running(),gap=schedule.gaps.at(-1);
  assert.deepEqual([schedule.state,schedule.resumesBy,gap.from,gap.cause],['running',null,from,cause],message);assert.ok(gap.to-from>=minutes*minute);
  assert.equal(mails(),count,message);
 };
 assert.deepEqual((await running()).schedule.gaps.map(gap=>gap.cause),['unknown']);
 f.mail.length=0;f.update();await next();await next();
 assert.deepEqual([mails(),(await running()).schedule.gaps.length],[0,1],'an update without a gap is nothing to tell');
 f.advance(10*minute);
 const during=await running();
 assert.equal(during.schedule.state,'stopped');assert.ok(during.schedule.resumesBy>f.now());assert.match(during.schedule.explanation,/was just updated/);
 assert.deepEqual(during.withoutIncident.map(row=>row.current.state),['Unknown','Unknown']);
 await still(0,'update',0,'the schedule stopped after the first run of the new version');
 await next();f.advance(minute);f.update();await still(9,'update',0,'it stopped before the new version ran');
 await next();f.update();await next();f.advance(25*minute);
 assert.equal((await running()).schedule.resumesBy,null);
 await still(0,'unknown',1,'an update does not explain a gap that lasts');
 await next();f.advance(minute);f.update(22*minute);await still(9,'update',0,'a version uploaded well before it was deployed');
 await next();f.advance(15*minute);f.update();await still(3,'unknown',1,'nor one that began long before it');
 console.log('PASS a failing part stops neither checks nor alerts, is told once and once when over, and a stopped schedule leaves nothing green');
});

// A growing store, without a single storage.read call. Use actual D1 allocation and the intercepted mail edge.
await withScheduledInstallation(async f=>{
 const list=async()=>(await f.agent('uptime.monitors.list')).data
 const overview=async()=>(await f.owner('/api/overview?view=monitors')).data
 await f.owner('/api/monitors',{name:'Returns',url:'https://returns.example.test/',intervalMs:minute,retries:0})
 await f.run()
 assert.equal((await list()).storageWarning,undefined)
 await f.db.prepare('CREATE TABLE synthetic_archive (part BLOB)').run()
 await f.db.batch(Array.from({length:26},()=>f.db.prepare('INSERT INTO synthetic_archive VALUES (zeroblob(1000000))')))
 f.advance(24*60*minute);await f.run()
 const first=(await list()).storageWarning
 assert.deepEqual((await overview()).storageWarning,first)
 assert.ok(first.databaseBytes>first.startBytes&&first.bytesPerDay>0&&Date.parse(first.freeLimitDate)>first.asOf)
 assert.equal(first.paidLimitDate,null)
 assert.equal((await f.visitor('/health')).storageWarning,undefined)
 for(let turn=0;turn<2;turn++){f.advance(6*60*minute);await f.run()}
 const current=(await overview()).storageWarning
 assert.equal(current.since,first.since)
 assert.deepEqual((await list()).storageWarning,current)
 assert.deepEqual(f.mail.filter(message=>message.text.includes(first.effect)).map(message=>message.to),[[f.ownerEmail]])
 console.log('PASS one owner notice for a growing database, same estimate in Monitors and the authorized agent listing')
})
