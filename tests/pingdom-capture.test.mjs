import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {promisify} from 'node:util'
import {readMove,withholdPingdomRequestValues} from '../src/domain/pingdom-move/capture.ts'

const fixture=new URL('fixtures/pingdom-company.synthetic.json',import.meta.url)
const source=JSON.parse(await readFile(fixture,'utf8'))

test('an omitted page is different from an API response containing zero rows',()=>{
 for(const [path,emptyPage] of [
  ['/alerting/contacts',{contacts:[]}],
  ['/maintenance',{maintenance:[]}],
  ['/summary.outage/7301',{summary:{states:[]}}],
 ]){
  const capture=structuredClone(source)
  capture.responses[path]=[]
  assert.throws(()=>readMove(capture),error=>error.status===400 && error.message.includes(path),path)
  capture.responses[path]=[emptyPage]
  assert.doesNotThrow(()=>readMove(capture),path)
 }
})

test('a change in pause state between list and detail needs a new capture',()=>{
 const capture=structuredClone(source)
 capture.responses['/checks/7301'].check.status='paused'
 assert.throws(()=>readMove(capture),/7301.*status/)
})

test('check details cannot discard tags from the saved tagged listing',()=>{
 const capture=structuredClone(source)
 const detail=capture.responses['/checks/7301'].check
 detail.tags=detail.tags.map(({name})=>({name})).reverse()
 assert.doesNotThrow(()=>readMove(capture),'tag order and usage counts can differ between reads')
 detail.tags=[]
 assert.throws(()=>readMove(capture),/7301.*tags/)
})

test('conflicting saved and returned recipient selections cannot silently replace one another',()=>{
 const capture=structuredClone(source)
 capture.responses['/checks/7301'].check.userids=''
 assert.throws(()=>readMove(capture),/7301.*userids/)
})

for(const field of ['teamids','probe_filters','tags']){
 test('missing '+field+' must not become an empty selection',()=>{
  const capture=structuredClone(source)
  const summary=capture.responses['/checks'].flatMap(p=>p.checks).find(c=>c.id===7302)
  for(const row of [summary,capture.responses['/checks/7302'].check,capture.savedSettings[7302]])delete row[field]
  assert.throws(()=>readMove(capture),error=>error.status===400 && error.message.includes(field),field)
 })
}

test('equivalent recipient sets and severity spellings agree across a capture',()=>{
 const capture=structuredClone(source)
 const saved=capture.savedSettings[7302]
 capture.responses['/checks/7302'].check.userids=saved.userids.split(',').reverse().join(',')
 saved.severity='HIGH'
 assert.doesNotThrow(()=>readMove(capture))
})

test('ordinary GET and TCP checks can explicitly record unused options',()=>{
 const capture=structuredClone(source)
 const http=capture.responses['/checks/7301'].check.type.http
 const tcp=Object.values(capture.responses).find(r=>r.check?.type?.tcp).check.type.tcp
 Object.assign(http,{postdata:'',requestheaders:[],username:'',password:'',ssl_down_days_before:0})
 tcp.stringtosend=''
 const expected=readMove(source)
 assert.deepEqual(readMove(capture).checks,expected.checks)
 http.postdata='synthetic-request-body'
 const contacts=capture.responses['/alerting/contacts'].contacts
 contacts.find(contact=>contact.id===417).notification_targets.find(target=>'number' in target).number='synthetic-sms-number'
 contacts.find(contact=>contact.id===412).notification_targets.sms=[{number:'synthetic-grouped-number',severity:'LOW'}]
 const withheld=withholdPingdomRequestValues(capture)
 const held=readMove(withheld)
 assert.equal(held.checks.find(check=>check.id===7301).definition.enabled,false)
 assert.equal(held.checks.find(check=>check.id===7301).definition.method,'POST')
 assert.ok(held.losses.some(loss=>loss.id===7301&&loss.field==='request'))
 assert.ok(!JSON.stringify(withheld).includes(http.postdata))
 assert.ok(!JSON.stringify(withheld).includes('synthetic-sms-number'))
 assert.ok(!JSON.stringify(withheld).includes('synthetic-grouped-number'))
 assert.deepEqual(held.heldTargets,readMove(capture).heldTargets)
 http.postdata=''
 tcp.stringtosend='requires-review'
 assert.throws(()=>readMove(capture),/tcp.stringtosend/)
})

test('mailbox domains are case insensitive while local parts retain their identity',()=>{
 const capture=structuredClone(source)
 const person=capture.responses['/alerting/contacts'].contacts.find(c=>c.id===412)
 const targets=person.notification_targets.email
 targets.push({address:'Watch-3@example.com',severity:'LOW'})
 const move=readMove(capture)
 const contact=move.contacts.find(c=>c.id===412)
 assert.equal(contact.emails.size,2)
 assert.equal(move.duplicates.targets,1)
})

test('malformed JSON diagnostics identify the file without quoting company data',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'pingdom-'))
 t.after(()=>rm(directory,{recursive:true,force:true}))
 const file=join(directory,'invalid.json')
 await writeFile(file,'LindenDraft')
 const run=promisify(execFile)
 for(const flag of ['--input','--locations']){
  const args=['scripts/definitions.mjs','preview','--source','pingdom-company','--input',flag==='--input'?file:fixture.pathname]
  if(flag==='--locations')args.push(flag,file)
  await assert.rejects(run(process.execPath,args),e=>e.code===1 && /not valid JSON/.test(e.stderr) && !e.stderr.includes('LindenDraft'))
 }
})
