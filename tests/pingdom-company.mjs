import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {availablePorts,migratedWorker,runtimeDirectory,cleanupDirectory} from './notify-acceptance-runtime.mjs'
import {authRequest,sessionCookie,finishSetup,testAuthBindings} from './auth-test-support.mjs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {pingdomBusiness,pingdomResponseFiles} from './pingdom-agent-support.mjs'

const capture=JSON.parse(await readFile(new URL('fixtures/pingdom-company.synthetic.json',import.meta.url),'utf8'))
const directory=await runtimeDirectory(), [port]=await availablePorts(1), origin='http://127.0.0.1:'+port
const company=await pingdomBusiness(origin,testAuthBindings.OWNER_EMAIL)
const relayMessages=[]
let worker,browser
try{
 let DB;({worker,DB}=await migratedWorker({port,persist:join(directory,'local'),bindings:{UPTIME_ORIGIN:origin,...company.bindings,
  MAIL_PROVIDER:'rer',MAIL_RELAY_URL:'https://mail-recorder.example.test/api/managed-mail/send',MAIL_API_KEY:'local-recorder-key',MAIL_RECIPIENTS:'any'},
  async outboundService(request){
   assert.equal(new URL(request.url).origin,'https://mail-recorder.example.test')
   relayMessages.push(await request.json())
   return Response.json({accepted:true})
  }}))
 const call=authRequest(origin), endpoint='/api/definitions/pingdom-move/'
 const cookie=sessionCookie(await call('/auth/bootstrap',{token:testAuthBindings.SETUP_TOKEN,displayName:'Ari Quill'}))
 const post=(path,input)=>call(path,input,{cookie})
 const get=async path=>{const r=await call(path,undefined,{cookie});assert.equal(r.status,200,path);return r.json()}
 assert.equal((await call(endpoint+'preview',{capture})).status,401)
 assert.equal((await call(endpoint+'preview',{capture},{cookie,origin:'https://other.example.org'})).status,403)
 assert.equal((await post(endpoint+'apply',{capture})).status,403,'a session alone cannot import recipients')
 await finishSetup(origin,cookie)
 await get('/api/overview')
 assert.equal((await post('/api/external-check',{url:'https://independent.example.org/check'})).status,200)
 const runners=await get('/api/runners'),local=runners.find(r=>r.builtIn&&!r.hosted)
 const location=await post('/api/runners',{networkLabel:'European test runner'});assert.equal(location.status,201);const europe=await location.json()
 assert.ok(local&&europe.runnerId)
 const locations={'region:EU':europe.runnerId,'region:NA':local.runnerId}, input={capture,locations}
 // The company already watches one of its Pingdom URLs here: that check arrives paused and named beside this monitor.
 const watching=await post('/api/monitors',{name:'Warehouse API (local)',url:'https://NODE-17.example.com./v2/health?view=queue'});assert.equal(watching.status,201)
 const localWatch=await watching.json()
 const size=async table=>await DB.prepare('SELECT COUNT(*) n FROM '+table).first('n')
 const tables=['monitors','revisions','notification_destinations','notification_credentials','alert_routes','source_history_batches','source_history_rows','pingdom_move_receipts','notification_jobs','integration_deliveries','oa_operators','uptime_audit']
 const snapshot=async()=>Promise.all(tables.map(size))
 const fingerprint=async()=>{
  const reads=await DB.batch(tables.map(t=>DB.prepare('SELECT * FROM '+t+' ORDER BY rowid')))
  return createHash('sha256').update(JSON.stringify(reads.map(r=>r.results))).digest('hex')
 }
 const before=await snapshot(), messages=relayMessages.length
 assert.equal((await post(endpoint+'preview',{capture,locations:{'region:EU':'invalid'}})).status,400,'explicit mappings must name actual runners')
 {
  // A filter can map to a managed region instead of a runner (PROBE-001): with no location observed there, the preview refuses by region and writes nothing.
  const regional=await post(endpoint+'preview',{capture,locations:{'region:EU':'eu','region:NA':'na'}}),text=JSON.stringify(await regional.json())
  assert.equal(regional.status,400);assert.match(text,/No location is bound to (Europe|North America)|map all of its filters the same way/,text)
  assert.deepEqual(await snapshot(),before,'a refused regional preview writes nothing')
 }
 const damaged=structuredClone(capture);damaged.responses['/summary.outage/7332'].summary.states[0].timeto=0
 assert.notEqual((await post(endpoint+'apply',{capture:damaged,locations,digest:'stale'})).status,200)
 assert.deepEqual(await snapshot(),before,'a malformed last record cannot cause a partial load')
 const missingRecipients=structuredClone(capture)
 delete missingRecipients.savedSettings[7302].userids
 assert.equal((await post(endpoint+'preview',{capture:missingRecipients,locations})).status,400,'team routing does not imply there are no direct contacts')
 const sharedMailbox=structuredClone(capture)
 const roster=sharedMailbox.responses['/alerting/contacts'].contacts
 const channels=c=>Array.isArray(c.notification_targets)?c.notification_targets:c.notification_targets.email
 const primary=channels(roster.find(c=>c.id===410)).find(t=>t.severity==='LOW')
 const other=channels(roster.find(c=>c.id===412)).find(t=>t.severity==='LOW')
 other.address=primary.address.replace('@example.com','@EXAMPLE.COM')
 const sharedPreview=await post(endpoint+'preview',{capture:sharedMailbox,locations})
 assert.equal(sharedPreview.status,200)
 const sharedPlan=await sharedPreview.json()
 assert.ok(sharedPlan.losses.some(l=>l.id===7301 && l.field==='userids.412' && l.reason.includes('Shared email target')),
  'two selected contacts at the same mailbox get one alert even when the domain differs in case')
 const locationFile=join(directory,'locations.json')
 await writeFile(locationFile,JSON.stringify(locations))
 await company.pair()
 const stageStart=performance.now(), rawFiles=await pingdomResponseFiles(capture,directory)
 const token=await company.token()
 // A real read key is refused GET /maintenance (403): its saved error body is staged as that response.
 const refusedCapture=structuredClone(capture)
 refusedCapture.responses['/maintenance']={error:{statuscode:403,statusdesc:'Forbidden',errormessage:'Access to this resource is forbidden'}}
 await mkdir(join(directory,'refused'))
 const refusedFiles=await pingdomResponseFiles(refusedCapture,join(directory,'refused'))
 const cli=async(step,data)=>{
  const args=['scripts/pingdom-move.mjs',step,'--origin',origin]
  if(step==='stage'){
   if(data.locationFile)args.push('--locations',data.locationFile)
   args.push(...(data.files??rawFiles))
  }
  else args.push('--stage-id',data.stageId)
  if(data.digest)args.push('--digest',data.digest)
  const {stdout}=await promisify(execFile)(process.execPath,args,{env:{...process.env,UPTIME_SESSION_COOKIE:'',UPTIME_BUSINESS_AGENT_TOKEN:token}})
  return JSON.parse(stdout)
 }
 // The Business link opens imports, the owner turns them off and on, and operating Uptime never reaches them, open or not.
 const operate=await company.token({scope:'uptime:operate events:read'})
 const stageBody={capture:{}} // Each refusal answers before the body is read.
 const refusal=async bearer=>{const r=await call('/api/rer/pingdom-move/stage',stageBody,{authorization:'Bearer '+bearer});return [r.status,(await r.json()).error]}
 assert.deepEqual(await refusal(token),[400,'Expected saved Pingdom API 3.1 responses'],'the signed link opens imports')
 assert.equal((await post('/api/business-import-settings',{enabled:false,revokedKeyIds:[]})).status,200)
 assert.deepEqual(await refusal(token),[403,'imports_closed'],'the owner turned imports off')
 assert.equal((await post('/api/business-import-settings',{enabled:true,revokedKeyIds:[]})).status,200)
 assert.equal((await refusal(token))[0],400,'the owner turned them on again')
 assert.deepEqual(await refusal(operate),[403,'insufficient_scope'],'uptime:operate cannot move Pingdom in')
 assert.equal(await size('pingdom_move_stage'),0)
 const defaultStage=await cli('stage',{files:refusedFiles})
 const defaultPlan=await cli('preview',defaultStage)
 assert.deepEqual(defaultPlan.unknown,['maintenance windows: unknown (Pingdom refused the read)'],'a refused maintenance read is named, and the capture carries on')
 assert.deepEqual([defaultPlan.counts.checks,defaultPlan.counts.windowDefinitions,defaultPlan.counts.windowAssignments],[32,null,0])
 assert.ok(defaultPlan.losses.some(loss=>loss.id===7307&&loss.field==='probe_filters'&&loss.reason.includes('region: NA')&&loss.reason.includes(local.networkLabel)))
 const {stageId}=await cli('stage',{locationFile})
 const stageMs=performance.now()-stageStart
 const afterStage=await snapshot()
 assert.deepEqual(afterStage.slice(0,-1),before.slice(0,-1),'stage stores no monitors, contacts or history')
 assert.equal(await size('pingdom_move_stage'),1)
 const foreign=await company.token({client_id:'other-agent-client'})
 const askForeign=await call('/api/rer/pingdom-move/preview',{stage_id:stageId},{authorization:'Bearer '+foreign})
 assert.equal((await askForeign.json()).error,'stage_not_found')
 const previewStart=performance.now()
 const plan=await cli('preview',{stageId})
 const previewMs=performance.now()-previewStart
 assert.deepEqual(await snapshot(),afterStage,'preview changes no product rows')
 await assert.rejects(cli('apply',{stageId,digest:'1'.repeat(64)}),/stale_preview/)
 assert.deepEqual(await snapshot(),afterStage)
 await DB.prepare("CREATE TRIGGER reject_move BEFORE INSERT ON pingdom_move_receipts BEGIN SELECT RAISE(ABORT,'move receipt unavailable'); END").run()
 await assert.rejects(cli('apply',{stageId,digest:plan.digest}),/pingdom_move_conflict/)
 assert.deepEqual(await snapshot(),afterStage,'a failure at the final write rolls back monitors, routing, contacts and history')
 await DB.prepare('DROP TRIGGER reject_move').run()
 const applyStart=performance.now()
 const receipt=await cli('apply',{stageId,digest:plan.digest})
 const elapsed=performance.now()-applyStart+previewMs+stageMs
 assert.equal(await size('pingdom_move_stage'),0)
 assert.deepEqual(receipt.counts,{checks:32,activeChecks:26,contacts:12,teams:2,emailDestinations:12,enabledDestinations:10,routes:32,windowDefinitions:2,windowAssignments:7,historyIntervals:101,unknownIntervals:4,outages:33})
 assert.deepEqual(receipt.duplicates,{checks:1,contacts:1,teams:0,windows:0,states:1,targets:1})
 assert.deepEqual(receipt.alreadyWatched,[{source:7317,name:'Warehouse API',localMonitor:{id:localWatch.id,name:'Warehouse API (local)'}}])
 assert.deepEqual(receipt.unknown,[])
 for(const [kind,id,field] of [['contact',417,'sms'],['rule',7301,'userids.499'],['check',7309,'custom_message'],['check',7309,'integrationids']])assert.ok(receipt.losses.some(l=>l.kind===kind&&l.id===id&&l.field===field))
 assert.ok(!JSON.stringify(receipt).includes('@'))
 const evidence=JSON.parse(await readFile(new URL('fixtures/pingdom-company.expected.json',import.meta.url),'utf8'))
 for(const loss of evidence.losses)assert.ok(receipt.losses.some(actual=>JSON.stringify(actual)===JSON.stringify(loss)))
 assert.ok(receipt.losses.some(loss=>loss.id===7309&&loss.field==='request'))
 assert.ok(receipt.losses.some(loss=>loss.id===7307&&loss.field==='probe_filters'&&loss.reason.includes(local.networkLabel)))
 assert.ok(!JSON.stringify(receipt).includes('synthetic-only-request-value'))
 assert.ok(receipt.heldTargets.some(target=>target.source===417&&target.channel==='sms'&&target.status==='held'))
 assert.deepEqual(receipt.duplicates,evidence.duplicates)
 assert.deepEqual(receipt.checks.filter(c=>evidence.sample.some(s=>s.source===c.source)),evidence.sample)
 const after=await snapshot()
 assert.equal(after[tables.indexOf('source_history_rows')],97)
 assert.equal(after[tables.indexOf('notification_jobs')],before[tables.indexOf('notification_jobs')])
 assert.equal(after[tables.indexOf('integration_deliveries')],before[tables.indexOf('integration_deliveries')])
 assert.equal(after[tables.indexOf('oa_operators')],before[tables.indexOf('oa_operators')],'contact-only move grants no login')
 const priorFingerprint=await fingerprint()
 const repeated=await cli('replay',{stageId,digest:plan.digest})
 assert.deepEqual(repeated,{...receipt,unchanged:true,undone:false});assert.deepEqual(await snapshot(),after);assert.equal(await fingerprint(),priorFingerprint)
 assert.equal(relayMessages.length,messages,'no mail or invitation during either import')
 const emailTargets=c=>(Array.isArray(c.notification_targets)?c.notification_targets.filter(t=>'address' in t):c.notification_targets.email)
 const targets=new Map(receipt.checks.map(c=>[c.source,c.target]))
 assert.equal((await get('/api/monitor-editor?monitor='+targets.get(7317))).definition.enabled,false,'the duplicate arrives paused')
 assert.equal((await get('/api/monitor-editor?monitor='+localWatch.id)).definition.enabled,true,'the local monitor keeps running')
 const people=await get('/api/notifications/destinations')
 const defaults=await get('/api/alert-route')
 assert.equal(people.filter(p=>p.explicitOnly).length,12)
 assert.ok(defaults.destinations.every(d=>!d.selected),'source recipients do not join future installation-wide alerts')
 for(const c of capture.responses['/alerting/contacts'].contacts){
  const dest=people.find(p=>p.id===receipt.people.find(p=>p.source===c.id).target)
  assert.equal(dest.name,c.name);assert.equal(dest.enabled,!c.paused);assert.equal(dest.address,emailTargets(c)[0].address);assert.ok(dest.credentialsAvailable)
 }
 for(const id of [7301,7302,7303,7304,7305,7307,7309,7318,7321,7332]){
  const summary=capture.responses['/checks'].flatMap(p=>p.checks).find(c=>c.id===id)
  const check=capture.responses['/checks/'+id]?.check??summary,settings={...capture.savedSettings[id],...check}
  const d=(await get('/api/monitor-editor?monitor='+targets.get(id))).definition
  assert.equal(d.name,check.name);assert.equal(d.enabled,id!==7309&&check.status!=='paused');assert.equal(d.intervalMs,check.resolution*60000)
  assert.deepEqual(d.tags,check.tags.map(t=>t.name));assert.equal(d.confirmSlots,settings.sendnotificationwhendown)
  assert.equal(Object.values(d.assignments)[0].runnerId,locations[settings.probe_filters[0]]??local.runnerId)
  if(check.type.http){const h=check.type.http;assert.equal(d.url,new URL(h.url,'https://'+check.hostname+':'+h.port).href);assert.equal(d.assertions.status,200);assert.equal(d.assertions.bodyIncludes,h.shouldcontain);assert.equal(d.assertions.bodyExcludes,h.shouldnotcontain)}
  else if(check.type.tcp){assert.equal(d.tcp.host,check.hostname);assert.equal(d.tcp.port,check.type.tcp.port)}
  else assert.equal(d.ping.host,check.hostname)
  const route=(await get('/api/monitors/'+targets.get(id)+'/alert-route')).policies.find(p=>p.scope==='monitor')
  assert.equal(route.mode,'selected')
  assert.deepEqual(route.filters.origins,[],'imported routes match no alert origin until the company changes them')
  const userIds=new Set(settings.userids.split(',').map(Number))
  for(const team of capture.responses['/alerting/teams'].teams){
   if(settings.teamids?.split(',').includes(String(team.id)))team.members.forEach(m=>userIds.add(m.id))
  }
  const expectedTargets=capture.responses['/alerting/contacts'].contacts.filter(c=>userIds.has(c.id)&&emailTargets(c).some(t=>t.severity===check.severity.toUpperCase()))
  assert.equal(route.destinationIds.length,new Set(route.destinationIds).size)
  const expectedAddresses=new Set(expectedTargets.map(c=>emailTargets(c)[0].address))
  assert.deepEqual(new Set(route.destinationIds.map(id=>people.find(p=>p.id===id).address)),expectedAddresses)
  for(const pref of Object.values(route.contactSettings)){assert.equal(pref.delayMinutes,0);assert.equal(pref.repeatMinutes,settings.notifyagainevery*check.resolution);assert.equal(pref.maxRepeats,null);assert.equal(pref.recovery,settings.notifywhenbackup)}
  const source=capture.responses['/summary.outage/'+id].summary.states
  const from=Math.min(...source.map(s=>s.timefrom))*1000,to=capture.capturedAt*1000
  const report=await get('/api/v1/monitors/'+targets.get(id)+'/report?source=Pingdom&from='+from+'&to='+to)
  const distinct=[...new Map(source.map(s=>[s.timefrom,s])).values()]
  assert.deepEqual(report.sourceHistory.pingdomIntervals,distinct.map(s=>({status:s.status,from:s.timefrom*1000,to:s.timeto*1000})))
  assert.equal(report.availability.observedMs,distinct.filter(s=>s.status!=='unknown').reduce((n,s)=>n+(s.timeto-s.timefrom)*1000,0))
  assert.equal(report.availability.notPassingMs,distinct.filter(s=>s.status==='down').reduce((n,s)=>n+(s.timeto-s.timefrom)*1000,0))
  if(id===7301){
   const query='from='+from+'&to='+to+'&source=Pingdom'
   const single=await get('/api/v1/monitors/'+targets.get(id)+'/uptime?'+query)
   const bulk=await get('/api/v1/uptime?monitor='+targets.get(id)+'&'+query)
   assert.deepEqual(single.availability,report.availability)
   assert.deepEqual(bulk.monitors[0].availability,report.availability)
   const unknown=source.find(s=>s.status==='unknown')
   const slice=await get('/api/v1/monitors/'+targets.get(id)+'/report?source=Pingdom&from='+unknown.timefrom*1000+'&to='+unknown.timeto*1000)
   assert.deepEqual(slice.incidentSummary,{count:0,durationInPeriodMs:0},'the previous outage ended exactly at the start of this period')
   assert.equal(slice.sourceHistory.sourceIncidents.length,0)
   assert.equal(slice.availability.observedMs,0);assert.equal(slice.availability.unknownPercent,100);assert.equal(slice.availability.uptimePercent,null)
  }
  if(id===7307){
   const last=source.at(-1),extended=await get('/api/v1/monitors/'+targets.get(id)+'/report?source=Pingdom&from='+last.timefrom*1000+'&to='+(capture.capturedAt+300)*1000)
   assert.equal(extended.incidentSummary.durationInPeriodMs,(last.timeto-last.timefrom)*1000)
   assert.equal(extended.availability.unknownMs,300000)
  }
  if(id===7301){const w=d.maintenanceWindows[0],src=capture.responses['/maintenance'].maintenance[0];assert.deepEqual([w.name,w.startsAt,w.endsAt,w.mode,w.timeZone],[src.description,src.from*1000,src.to*1000,'pause','UTC'])}
  if(id===7302){const w=d.maintenanceWindows[1];assert.deepEqual(w.weekly,{weekdays:[3],localTime:'12:30',durationMinutes:30,fromDate:'2026-12-02',untilDate:'2026-12-30'})}
 }
 assert.equal((await get('/api/v1/incidents?source=Pingdom&limit=100')).items.length,33)
 assert.equal((await get('/api/v1/incidents?source=Pingdom&state=open')).items[0].monitorId,targets.get(7307))
 assert.equal((await get('/api/v1/incidents?source=Uptime&limit=100')).items.length,0)
 const scopedMonitor=targets.get(7307)
 const keyResponse=await post('/api/credentials',{name:'Single monitor history reader',scopes:['monitoring:read'],
  expiresAt:Date.now()+3600000,resources:{mode:'selection',monitorIds:[scopedMonitor],tags:[]}})
 assert.equal(keyResponse.status,201)
 const scopedKey=await keyResponse.json()
 const scopedRead=async path=>{
  const response=await fetch(origin+path,{headers:{authorization:'Bearer '+scopedKey.token}})
  assert.equal(response.status,200)
  return response.json()
 }
 const scopedStates=capture.responses['/summary.outage/7307'].summary.states
 const period=new URLSearchParams({source:'Pingdom',from:String(scopedStates[0].timefrom*1000),to:String(capture.capturedAt*1000)})
 const scopedReport=await scopedRead('/api/v1/uptime?'+period)
 assert.deepEqual(scopedReport.monitors.map(item=>item.monitor.id),[scopedMonitor])
 const scopedIncidents=await scopedRead('/api/v1/incidents?'+period)
 assert.deepEqual(scopedIncidents.items.map(item=>item.monitorId),scopedStates.filter(s=>s.status==='down').map(()=>scopedMonitor))
 const emptyRoute=await get('/api/monitors/'+targets.get(7327)+'/alert-route')
 assert.equal(emptyRoute.readyCount,0)
 assert.deepEqual(emptyRoute.effective.destinationIds,[])
 assert.equal(emptyRoute.policies[0].mode,'selected')
 assert.equal(await size('slots'),0,'import queues no checks or notifications for the historical outages')
 browser=await chromium.launch()
 const context=await browser.newContext()
 const eq=cookie.indexOf('=');await context.addCookies([{name:cookie.slice(0,eq),value:cookie.slice(eq+1),url:origin}])
 const page=await context.newPage()
 await page.goto(origin+'/app/monitors')
 await page.getByText('Expéditions — 東京',{exact:true}).first().waitFor()
 // The independent walker's selections include an open outage, Unicode, a non-default
 // port and two paused checks. Read the same editor the owner uses for each.
 for(const id of [7302,7307,7309,7318,7332]){
  const summary=capture.responses['/checks'].flatMap(p=>p.checks).find(c=>c.id===id)
  const check={...capture.savedSettings[id],...summary,...capture.responses['/checks/'+id]?.check}
  await page.goto(origin+'/app/monitors/'+targets.get(id)+'/edit')
  await page.locator('html.editor-context-ready').waitFor()
  const value=name=>page.locator('#monitor-form [name="'+name+'"]').inputValue()
  assert.equal(await value('name'),check.name)
  assert.equal(await value('checkType'),summary.type)
  assert.equal(await value('intervalMinutes'),String(check.resolution))
  assert.equal(await value('confirmSlots'),String(check.sendnotificationwhendown))
  assert.deepEqual((await value('tags')).split(',').map(t=>t.trim()),check.tags.map(t=>t.name))
  if(summary.type==='http'){
   const h=check.type.http
   assert.equal(await value('url'),new URL(h.url,(h.encryption?'https':'http')+'://'+check.hostname+':'+h.port).href)
   assert.equal(await value('status'),'200');assert.equal(await value('body'),h.shouldcontain??'');assert.equal(await value('bodyExcludes'),h.shouldnotcontain??'')
  }else if(summary.type==='tcp'){assert.equal(await value('tcpHost'),check.hostname);assert.equal(await value('tcpPort'),String(check.type.tcp.port))}
  else assert.equal(await value('pingHost'),check.hostname)
 }
 const openReport=async()=>{
  await page.goto(origin+'/app/monitors/'+targets.get(7301)+'?view=report&period=30d')
  await page.getByText('Report generated.',{exact:true}).waitFor()
  await page.locator('#report-heading').click()
  await page.locator('#report-period').selectOption('custom')
  await page.locator('#report-from').fill('2026-11-24T00:00:00Z')
  await page.locator('#report-to').fill('2026-12-01T00:00:00Z')
  await Promise.all([
   page.waitForResponse(r=>r.url().includes('/report?') && new URL(r.url()).searchParams.get('period')==='custom' && r.ok()),
   page.locator('#report-generate').click(),
  ])
  await page.locator('.report-options:not([open])').waitFor({state:'attached'})
  await page.getByRole('heading',{name:'Pingdom history'}).waitFor()
  await page.getByText('4 source intervals').click()
  assert.ok(await page.getByRole('cell',{name:'unknown',exact:true}).isVisible())
 }
 await openReport()
 await page.goto(origin+'/app/settings/alerts')
 await page.getByText('Maël Rowan',{exact:true}).first().waitFor()
 const contactRows=page.locator('.destination-rows > li')
 assert.equal(await contactRows.count(),12)
 for(const sourceId of [411,415]){
  const person=receipt.people.find(p=>p.source===sourceId)
  const row=contactRows.filter({has:page.locator('#destination-name-'+person.target)})
  assert.equal(await row.count(),1)
  assert.equal(/\bdisabled\b/.test(await row.innerText()),!person.enabled)
 }
 const guest=await browser.newPage()
 assert.equal((await guest.goto(origin+'/')).status(),200)
 assert.equal(new URL(guest.url()).pathname,'/')
 assert.equal((await guest.request.get(origin+'/api/notifications/destinations')).status(),401)
 await guest.goto(origin+'/app/monitors')
 assert.equal(new URL(guest.url()).pathname,'/login')
 assert.ok(!(await guest.locator('body').innerText()).includes('Expéditions'))
 const screenshots=process.env.UPTIME_PINGDOM_SCREENSHOTS
 if(screenshots){
  await mkdir(screenshots,{recursive:true})
  for(const width of [1440,390]){
   await page.setViewportSize({width,height:900})
   for(const [name,path,witness] of [
    ['monitors','/app/monitors',page.getByText('Expéditions — 東京',{exact:true}).first()],
    ['contacts','/app/settings/alerts',page.locator('.destination-rows').first()],
    ['held-route','/app/monitors/'+targets.get(7301)+'#alerts',page.locator('#alert-route-summary > p:first-child > strong')],
    ['editor','/app/monitors/'+targets.get(7318)+'/edit',page.locator('html.editor-context-ready')],
   ]){
    await page.goto(origin+path)
    await witness.waitFor({state:name==='editor'?'attached':'visible'})
    if(name==='held-route')await witness.scrollIntoViewIfNeeded()
    await page.screenshot({path:join(screenshots,`${name}-${width}.png`),fullPage:true})
   }
   await openReport()
   await page.getByRole('heading',{name:'Pingdom history'}).scrollIntoViewIfNeeded()
   await page.screenshot({path:join(screenshots,`report-${width}.png`),fullPage:true})
  }
 }
 // Undo brings nothing in: it works with the import door closed again.
 assert.equal((await post('/api/business-import-settings',{enabled:false,revokedKeyIds:[]})).status,200)
 const undo=await cli('undo',{stageId,digest:plan.digest})
 assert.equal(undo.outcomes.filter(item=>item.outcome==='paused').length,32)
 assert.deepEqual((await DB.prepare(`SELECT id FROM monitors WHERE json_extract(definition,'$.enabled')=1`).all()).results.map(r=>r.id),[localWatch.id],'undo pauses only imported checks')
 assert.equal(await size('source_history_rows'),97,'undo keeps immutable source history')
 assert.equal((await post('/api/business-import-settings',{enabled:true,revokedKeyIds:[]})).status,200)
 const afterUndo=await fingerprint()
 assert.deepEqual(await cli('replay',{stageId,digest:plan.digest}),{...receipt,unchanged:true,undone:true})
 assert.equal(await fingerprint(),afterUndo,'an apply replay does not reverse undo')
 assert.equal(relayMessages.length,messages,'undo and post-undo replay send nothing')
 console.log('Pingdom company move into a running installation (a refused maintenance read named unknown; one duplicate URL paused and named): 32 monitors, 12 contacts, 32 routes, 2 windows, 101 source intervals. Agent stage, preview and apply '+(elapsed/1000).toFixed(2)+'s. Identical replay, preserving undo, zero deliveries, owner and signed-out pages passed.')
}finally{await browser?.close();await worker?.dispose();await cleanupDirectory(directory)}
