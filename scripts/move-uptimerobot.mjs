#!/usr/bin/env node
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {remoteDefinitions} from './definitions-http.mjs';
import {sourceIncidentId,SOURCE} from '../src/domain/source-history/model.ts';
import {targetIdFor} from '../src/domain/business-import/target-id.ts';
import {withholdValue} from '../src/domain/definitions/withhold.ts';
import {digestOf,loadFiles} from './uptimerobot-files.mjs';

const usage = 'Usage: node scripts/move-uptimerobot.mjs preview|apply --origin URL --monitors FILE [--seats FILE] [--incidents FILE --extracted-at ISO] [--incident-details FILE] [--incident-comments DIRECTORY] [--status-pages FILE] [--announcements FILE] [--maintenance-windows FILE] [--monitor-groups FILE] [--tags FILE] [--integrations FILE] [--digest DIGEST]';
const fields = ['origin','monitors','seats','incidents','incident-details','incident-comments','status-pages','announcements','maintenance-windows','monitor-groups','tags','integrations','extracted-at','digest'];
const retained = new Set(['create','change','unchanged']);
function receipt(entries, apply) {
 const rows = entries.map(({action,...row})=>({...row,...(action?{action}:{}),result:retained.has(action)?
  (apply||action==='unchanged'?'carried':'ready'):'reported-not-carried'}));
 const count = result => rows.filter(row=>row.result===result).length;
 return {in:rows.length,carried:count('carried'),ready:count('ready'),reportedNotCarried:count('reported-not-carried'),rows};
}

export async function moveUptimeRobot(command, options, progress = () => {}) {
 const apply = command === 'apply';
 const url = new URL(options.origin);
 if (url.pathname!=='/' || url.search || url.hash || url.username || url.password ||
  (url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
  throw Error('Use an HTTPS installation origin (HTTP is allowed only on loopback).');
 }
 const origin=url.origin,cookie=process.env.UPTIME_SESSION_COOKIE;
 if (!cookie || process.env.UPTIME_CI_TOKEN) throw Error('Set UPTIME_SESSION_COOKIE to an authorized owner session without a CI token.');
 if (options.incidents && (!options['extracted-at'] || !Number.isFinite(Date.parse(options['extracted-at'])) ||
  !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(options['extracted-at']))) throw Error('Incident history requires --extracted-at with an explicit timezone.');
 const source = await loadFiles(options);
 const fileDigest=digestOf([origin,source.fileDigest,options['extracted-at']??null]);
 const stale=()=>Error('The reviewed file set or installation changed. Preview again before applying.');
 const approved=options.digest?.split('.');
 // Refuse a different destination before uploading any source data.
 if(apply && (approved?.length!==3||approved[0]!==fileDigest||!approved.every(part=>/^[a-f0-9]{64}$/.test(part))))throw stale();
 const definitionInput = JSON.stringify({data:withholdValue(source.monitors.records),nextLink:null});
 const defs = {origin,source:'uptimerobot',allowReportedLosses:true,signal:AbortSignal.timeout(180000)};
 const contactsPath = '/api/definitions/uptimerobot/contacts/';
 const historyPath = '/api/definitions/history/';
 async function call(path, body) {
  const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{origin,cookie,...(body===undefined?{}:{'content-type':'application/json'})},body:JSON.stringify(body)});
  if (!response.ok) throw Error(`Uptime refused ${path} (HTTP ${response.status}).`);
  return response.json();
 }
 const timed=async(stage,run)=>{
  const start=performance.now();
  const result=await run();
  progress(stage,Math.round(performance.now()-start));
  return result;
 };
 const monitors = source.monitors.records.length ? await timed('monitor preview',()=>remoteDefinitions('preview',defs,definitionInput)) : {entries:[]};
 const contacts = source.seats || (!source.monitors.records.length&&!source.history.length) ? await timed('contact preview',()=>call(contactsPath+'preview',{data:source.seats??[]})) : {entries:[],seats:[]};
 const historyInput = {text:JSON.stringify({data:source.history,nextLink:null}),extractedAt:options['extracted-at']};
 let history = source.history.length ? await timed('incident preview',()=>call(historyPath+'preview',historyInput)) : {entries:[]};
 // A newly planned monitor will acquire the exact source identity the history reader needs.
 const plannedMonitors = new Map(monitors.entries.filter(row=>row.action==='create').map(row=>[row.sourceId,row.monitorId]));
 for(const row of monitors.entries){
  if(retained.has(row.action)&&row.monitorId!==targetIdFor({prefix:'uptimerobot'},'uptimerobot',row.sourceId)){
   throw Error(`A monitor name collision for source ID ${row.sourceId} points to a different source identity. Resolve it before moving this file.`);
  }
 }
 const expectedContacts=source.seats?.reduce((count,seat)=>count+seat.alertContacts.length,0)??0;
 if (monitors.entries.length!==source.monitors.records.length || history.entries.length!==source.history.length ||
  contacts.seats.length!==(source.seats?.length??0) || contacts.entries.length!==expectedContacts) {
  throw Error('A preview did not account for every source row.');
 }
 const historyOutcomes = (entries, pending) => entries.map(row=>{
  const planned=pending&&row.action==='unmapped'&&plannedMonitors.get(row.sourceMonitorId);
  return [row.sourceRowId,row.sourceMonitorId,planned?'create':row.action,planned||row.monitorId];
 });
 const reviewedHistory=historyOutcomes(history.entries,true);
 const outcome=(action)=>retained.has(action)?'carried':action;
 const completed={
  monitors:monitors.entries.map(row=>[row.sourceId,outcome(row.action),retained.has(row.action)?row.monitorId:null]),
  history:reviewedHistory.map(([id,sourceMonitor,action,target])=>[id,sourceMonitor,outcome(action),target]),
  contacts:contacts.entries.map(row=>[row.sourceId,outcome(row.action),row.targetId??null]),
 };
 const planDigest=digestOf({monitors:monitors.reviewDigest,contacts:contacts.digest,history:history.digest});
 const seal=plan=>digestOf([fileDigest,plan,completed]);
 const digest=[fileDigest,planDigest,seal(planDigest)].join('.');
 const monitorWrites=monitors.counts?.create||monitors.counts?.change;
 const hasWrites=monitorWrites||history.counts?.create||contacts.entries.some(row=>row.action==='create');
 if(apply&&options.digest!==digest&&(hasWrites||approved[2]!==seal(approved[1])))throw stale();
 if (apply && history.counts?.conflict) throw Error('Source incident history conflicts with retained rows. Resolve the reported conflicts before applying history.');
 if (apply) {
  if (monitorWrites) await timed('monitor apply and reconcile',()=>remoteDefinitions('apply',{...defs,digest:monitors.reviewDigest},definitionInput));
  const expectedIds=new Set(monitors.entries.filter(row=>retained.has(row.action)).map(row=>row.monitorId));
  if (expectedIds.size) await timed('monitor readback',async()=>{
   let cursor=null;
   do {
    const page=await call('/api/v1/monitors?'+new URLSearchParams({limit:'100',...(cursor?{cursor}:{})}));
    for(const row of page.items)expectedIds.delete(row.id);
    cursor=page.nextCursor;
   }while(cursor&&expectedIds.size);
   if(expectedIds.size)throw Error('A reviewed monitor target is missing from the installation.');
  });
  // History is planned against the newly present monitor IDs, and then applied with its own fresh digest.
  if (source.history.length) {
   if (monitorWrites) {
    history = await timed('incident mapping readback',()=>call(historyPath+'preview',historyInput));
    if (digestOf(historyOutcomes(history.entries,false))!==digestOf(reviewedHistory)) throw stale();
   }
   if (history.counts.conflict) throw Error('Source incident history conflicts with retained rows. Resolve the reported conflicts before applying history.');
   if (history.counts.create) {
    const applied = await timed('incident apply',()=>call(historyPath+'apply',{...historyInput,digest:history.digest}));
    if (applied.addedRows!==history.counts.create) throw Error('Incident apply did not retain the reviewed row count.');
   }
  }
  if (contacts.entries.some(row=>row.action==='create')) {
   await timed('disabled contact apply',()=>call(contactsPath+'apply',{data:source.seats,digest:contacts.digest}));
   const readback=await timed('contact readback',()=>call(contactsPath+'preview',{data:source.seats}));
   if (readback.entries.length!==expectedContacts || readback.entries.some(row=>retained.has(contacts.entries[row.index]?.action)&&row.action!=='unchanged')) throw Error('Contact apply did not retain the reviewed recipients.');
  }
 }
 const monitorPlan = new Map(monitors.entries.map(row=>[row.sourceId,row]));
 const incidentPlan = new Map(history.entries.map(row=>[row.sourceRowId,row]));
 const monitorEntries = source.monitors.entries.map(row=>{
  if (row.reason) return row;
  const entry=monitorPlan.get(row.sourceId);
  if (!entry) throw Error('Monitor preview omitted a source ID.');
  const clean = text => [entry.label,entry.name].filter(Boolean).reduce((result,value)=>result.replaceAll(value,'the monitor'),text);
  return {...row,action:entry.action,targetId:entry.monitorId,
   ...(entry.action==='change'?{changedFields:entry.changes.map(change=>change.field)}:{}),
   ...(entry.reason?{reason:clean(entry.reason)}:{}),differences:entry.differences.map(clean)};
 });
 const incidentEntries = await Promise.all(source.incidents.entries.map(async row=>{
  if (row.reason) return row;
  const entry=incidentPlan.get(row.sourceId);
  if (!entry) throw Error('Incident preview omitted a source ID.');
  const pending=!apply&&entry.action==='unmapped'&&plannedMonitors.has(entry.sourceMonitorId);
  const monitorId=entry.monitorId??(pending?plannedMonitors.get(entry.sourceMonitorId):null);
  return {...row,action:pending?'create':entry.action,monitorId,
   targetId:monitorId&&(retained.has(entry.action)||pending)?await sourceIncidentId(monitorId,SOURCE,row.sourceId):null,
   ...(entry.action==='unmapped'&&!pending?{reason:`Source monitor ${entry.sourceMonitorId} has no retained mapping.`}:{}),
   ...(entry.action==='conflict'?{reason:'This incident conflicts with a retained source row.'}:{}),
   differences:source.incidentNotes.get(row.sourceId)};
 }));
 const incidentActions = new Map(incidentEntries.filter(row=>retained.has(row.action)).map(row=>[row.sourceId,row.action]));
 const detailEntries = source.details.entries.map(row=>row.reason?row:incidentActions.has(row.sourceId)?
  {...row,action:incidentActions.get(row.sourceId),differences:source.incidentNotes.get(row.sourceId)}:
  {...row,reason:'Its source incident could not be carried.'});
 const commentEntries=source.comments.map(row=>row.reason?row:incidentActions.has(row.incidentId)?
  {...row,action:incidentActions.get(row.incidentId)}:{...row,reason:'Its source incident could not be carried.'});
 const entities={monitors:monitorEntries,incidents:incidentEntries,'incident-details':detailEntries,'incident-comments':commentEntries,
  seats:contacts.seats,'alert-contacts':contacts.entries,...source.unsupported};
 return {mode:command,digest:apply?options.digest:digest,entities:Object.fromEntries(Object.entries(entities).map(([kind,entries])=>[kind,receipt(entries,apply)])),
  sourceLimitations:[
   'The v3 API has no documented status-page subscriber list. The subscription flag is a page setting; it supplies neither email addresses nor consent. No subscriber count can be inferred.',
   'Deleted records absent from the saved responses cannot be counted. References to absent monitors are reported on their incident rows.',
  ]};
}

export async function main(args=process.argv.slice(2)){
 if (args.length===0 || args[0]==='--help') { console.log(usage);return; }
 const [command,...rest] = args;
 const {values}=parseArgs({args:rest,options:Object.fromEntries(fields.map(field=>[field,{type:'string'}]))});
 if (!['preview','apply'].includes(command)||!values.origin||!values.monitors||command==='apply'&&!values.digest) throw Error(usage);
 const receipt=await moveUptimeRobot(command,values,(stage,ms)=>console.error(`${stage} completed in ${ms} ms`));
 console.log(JSON.stringify(receipt,null,2));
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
 main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
