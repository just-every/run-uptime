import {needsStepUp,recoverStepUp} from './assets/step-up.js';
import {changeMarkup} from './definition-changes.js';
import {escape,icon} from './console-format.js';
import {confirmDestination} from './notification-dialogs.js';
// Monitor files and Past imports in Settings › Backup and files (public/settings-backup.js): choose a monitor file or an
// UptimeRobot export (or paste it instead), read the preview, apply exactly that preview, export the monitors, and undo a past
// import. Every import runs through the owner's import door (/api/operator/import/*): the file uploads, its request secrets
// withheld, as checked chunks, the server plans and validates, and this module only shows the plan it returns and applies it
// with the fingerprint shown. The source is detected from the file; only when that fails does Choose the source appear. Its
// state outlives the console's five-second refresh, which never re-renders an open preview.
const LIMIT=2*1024*1024,CHUNK=65536;
const ACTIONS={create:['Create','enabled'],unchanged:['Unchanged','queued'],change:['Change','stale'],refused:['Refused','rejected'],unsupported:['Unsupported','unknown']};
const OUTCOMES={paused:'Paused, history kept',restored:'Restored to its earlier settings','edited-since':'Edited since; left as is','enabled-since':'Enabled since; left running',missing:'No longer present'};
const MESSAGES={owner_required:'Sign in again as the owner to import.',review_fingerprint_mismatch:'The installation or the file changed since this preview. Nothing was applied; preview again.',
 import_door_plan_failed:'This review stopped. Check Past imports for saved rows before preparing a new preview.',
 import_superseded:'A later import changed a monitor in this batch. Review that import first.',
 native_edit_conflict:'A monitor was edited after this import. Its edit was kept.',
 import_door_apply_failed:'Apply stopped. Check Past imports for saved work and decisions before previewing again.',import_door_conflict:'The installation changed since this preview. Check Past imports before previewing again.',
 import_attribution_missing:'A monitor this import created was edited since; undo stops there. Its edit was kept.',import_door_too_large:'This file is too large for one import.',source_secrets_withheld:'This upload still carried request secrets, so it was discarded. Preview the file again.'};
// A past import's source in the owner's words; a definition file's own source carries the import's id after a colon.
// A batch from the monitor list (catalog.<action>) says what the list did.
const SOURCES={'uptime.monitors':'Uptime monitor file',uptimerobot:'UptimeRobot export','uptimerobot-log':'UptimeRobot log export',pingdom:'Pingdom checks','betterstack-heartbeats':'Better Stack heartbeats','betterstack-monitors':'Better Stack monitors',site24x7:'Site24x7 monitors',business:'Business import','catalog.add.urls':'Added from the monitor list','catalog.add.csv':'Added from the monitor list','catalog.edit':'Labels edited on the monitor list','catalog.pause':'Paused on the monitor list','catalog.resume':'Resumed on the monitor list','catalog.clone':'Cloned on the monitor list'};
const sourceName=source=>SOURCES[String(source)]??SOURCES[String(source).split(':')[0]]??String(source);
const when=time=>new Date(time).toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}),day=time=>new Date(time).toLocaleDateString(undefined,{day:'numeric',month:'short'});

async function send(path,{body,type,headers={}}={},retried=false){
 const response=await fetch(path,{method:body===undefined&&!type?'GET':'POST',headers:{...(type?{'content-type':type}:{}),...headers},body}),result=await response.json().catch(()=>({error:`Request ${response.status}`}));
 if(response.status===403&&needsStepUp(result)&&!retried){await recoverStepUp(result);return send(path,{body,type,headers},true)}
 if([401,403].includes(response.status)&&!needsStepUp(result)&&!result.error?.startsWith?.('review_'))window.dispatchEvent(new Event('uptime:auth-lost'));
 if(!response.ok)throw Object.assign(Error(response.status===413?'The file is larger than 2 MiB.':MESSAGES[result.error]??result.error??`Request ${response.status}`),{status:response.status,code:result.error});
 return result;
}
const query=(params)=>new URLSearchParams(Object.entries(params).filter(([,v])=>v)).toString();
const hex=bytes=>[...new Uint8Array(bytes)].map(b=>b.toString(16).padStart(2,'0')).join('');
const sha256=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const base64=bytes=>{let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(text)};
// The owner's import door: every call names its source and carries the owner session and this origin.
const door=(namespace,step,body)=>send(`/api/operator/import/${step}`,{body:JSON.stringify(body),type:'application/json',headers:{'x-import-source':namespace}});
async function until(namespace,step,body,progress){
 const applying=step==='apply',done=applying?['completed']:['undone','rolled_back'],working=applying?['queued','applying']:['undoing','rolling_back'];
 for(let call=0;call<100;call++){
  const {job}=await door(namespace,step,body);
  if(done.includes(job?.state))return job;
  if(!working.includes(job?.state))throw Error(MESSAGES[job?.error]??`The import stopped (${job?.error??job?.state}).`);
  progress?.(job);
 }
 throw Error('The import did not finish. Open Past imports to check progress and continue.');
}
async function applyPlan(namespace,planId,reviewedFingerprint,progress){
 await until(namespace,'apply',{planId,reviewedFingerprint},progress);
 const report=await door(namespace,'reconcile',{planId});
 if(!report.ok)throw Error('The import finished, but some monitors now differ from the review. Check Past imports before deciding what to undo.');
}
// The file goes to the door as the server recognised it, with its request secrets withheld: one NDJSON line holding its
// text, in checked 64 KiB chunks. An unapplied plan with nothing to apply (a log export, or no create or change) is shown,
// then cancelled at once, so the door keeps nothing of it.
async function plan(namespace,text){
 const bytes=new TextEncoder().encode(JSON.stringify(text)+'\n'),bundleSha256=await sha256(bytes),totalChunks=Math.ceil(bytes.length/CHUNK);let uploadId;
 for(let index=0;index<totalChunks;index++){const chunk=bytes.subarray(index*CHUNK,(index+1)*CHUNK);
  uploadId=(await door(namespace,'uploads',{...(uploadId?{uploadId}:{}),name:'definitions.ndjson',bundleSha256,totalBytes:bytes.length,totalChunks,index,chunkSha256:await sha256(chunk),base64:base64(chunk)})).uploadId}
 // A source the installation imported before is compared with that import (a catch-up).
 const planned=await door(namespace,'plan',{uploadId}).catch(error=>{if(error.code==='catchup_required')return door(namespace,'plan',{uploadId,catchup:true});throw error});
 const view=await send(`/api/definitions/plans/${encodeURIComponent(planned.planId)}`);
 if(!view.applied&&(view.kind==='history'||!(view.counts.create+view.counts.change)))await door(namespace,'undo',{planId:planned.planId});
 return view;
}

function countsMarkup(preview){
 if(preview.kind==='history')return `<p class="ui-callout">${escape(preview.note)}</p>`;
 const c=preview.counts;
 return `<dl class="definition-counts" aria-label="Preview counts">${Object.entries(ACTIONS).map(([key,[label]])=>`<div><dt>${label}</dt><dd>${c[key]}</dd></div>`).join('')}</dl>
 <p class="definition-source">${escape(preview.sourceLabel)}: ${c.create} to create, ${c.unchanged} unchanged, ${c.change} to change, ${c.refused} refused, ${c.unsupported} unsupported. New monitors arrive paused.</p>`;
}
function criteriaMarkup(definition){
 if(definition?.type==='flow')return `<p><strong>Reviewed browser journey</strong></p><ul><li>Browser: ${escape(definition.flow.browser)}</li><li>Device: ${escape(definition.flow.device)}</li><li>Intent: ${escape(definition.flow.intent)}</li><li>${definition.flow.steps} steps; ${definition.flow.outcomes} required outcomes. Each browser/device combination is a separate monitor.</li></ul>`;
 if(!definition||!['http','keyword'].includes(definition.type))return '';
 const a=definition.assertions,items=[['HTTP status',Array.isArray(a.status)?a.status.join(', '):String(a.status)]];
 if(definition.tlsTrust)items.push(['HTTPS trust',definition.tlsTrust.mode==='fingerprint'?'Pinned leaf SHA-256 '+definition.tlsTrust.sha256:definition.tlsTrust.mode==='ca'?'Owner-supplied CA; private runner required':'Certificate errors ignored for initial origin; private runner required']);
 if(a.bodyIncludes!==undefined)items.push(['Body contains',a.bodyIncludes]);
 if(a.bodyExcludes!==undefined)items.push(['Body must not contain',a.bodyExcludes]);
 if(a.bodyRegex)items.push(['Body expression','/'+a.bodyRegex.pattern+'/'+(a.bodyRegex.flags??'')]);
 if(a.header)items.push(['Header',a.header.name+' = '+a.header.equals]);
 if(a.json)items.push(['JSON',a.json.path+' = '+JSON.stringify(a.json.equals)]);
 if(a.latencyMs!==undefined)items.push(['Response time','At most '+a.latencyMs+' ms']);
 return '<p><strong>Reviewed check criteria</strong></p><ul>'+items.map(([label,text])=>`<li>${escape(label)}: <code>${escape(text)}</code></li>`).join('')+'</ul>';
}
function settingsMarkup(d,group,proposed=false){
 const labels=[['Group',d?.group??group],['Project',d?.project],['Environment',d?.environment],['Service',d?.service],['Tags',d?.tags?.join(', ')]]
  .filter(([,value])=>value).map(([label,value])=>`${label}: ${escape(value)}`).join(' · ');
 const status=d?.enabled==null?'':proposed?(d.enabled?'Reviewed as enabled':'Reviewed as paused'):(d.enabled?'Stays enabled':'Paused after apply');
 const timing=d?[status,d.method??d.type,d.intervalMs&&'every '+d.intervalMs/1000+' s',d.timeoutMs&&'timeout '+d.timeoutMs/1000+' s'].filter(Boolean).join(' · '):'';
 return (timing?`<p>${escape(timing)}</p>`:'')+(labels?`<p>${labels}</p>`:'');
}
function rowMarkup(e,native){
 const [label,pill]=ACTIONS[e.action],details=[
  ...(e.reason?[`<p>${escape(e.reason)}</p>`]:[]),
  ...(native?[settingsMarkup(e.target,e.group)]:[]),
  ...(e.target?.network==='private'?[`<p><strong>Private network</strong> · runner-local grant <code>${escape(e.target.privateGrantRef)}</code>. A new local grant is required before execution.</p>`]:[]),
  criteriaMarkup(e.target),
  ...(e.changes??[]).map(changeMarkup),
  ...(e.differences.length?[`<ul>${e.differences.filter(d=>!d.startsWith('Field dispositions:')).map(d=>`<li>${escape(d)}</li>`).join('')}</ul>`]:[]),
 ];
 const target=e.target?(e.target.url?`<span class="url">${escape(e.target.url)}</span>`:`<span class="url url-prose">${e.target.type==='heartbeat'?'Incoming heartbeat':escape(e.target.type)+' check'}</span>`):'';
 const position=native?`Row ${e.index+1}`:e.sourcePosition;
 return `<tr><td data-label="Action">${position?`<small>${escape(position)}</small> `:''}<span class="ui-pill ${pill}">${label}</span></td><td data-label="Monitor"><span class="monitor-name">${escape(e.name??e.label)}</span>${target}${e.revision?` <small>· Revision ${e.revision}</small>`:''}</td><td data-label="Details" class="definition-details">${details.join('')||'<p>No differences.</p>'}</td></tr>`;
}
function fieldReportMarkup(report){
 if(!report?.fields.length)return '';
 const c=report.counts;
 return `<details class="definition-field-report"><summary>Field report · ${c.leaves} supplied fields</summary>
 <p>${c.sourceChecks} unique source checks; ${c.sourceRecords} source resource rows; ${c.nativeEntries} check-detail plan entries, including ${c.tlsCompanions} TLS companions. List summaries and details refer to the same source checks.</p>
 <p>${Object.entries(report.summary).map(([key,count])=>`${count} ${escape(key)}`).join(' · ')}. Source history, contacts and scripts are never made current evidence or sent.</p>
 <button type="button" id="definition-report-download">Download field report JSON</button>
 ${report.schemaNotes.length?`<details><summary>Source schema notes</summary><ul>${report.schemaNotes.map(note=>`<li>${escape(note)}</li>`).join('')}</ul></details>`:''}
 <p>Every supplied leaf, including unknown keys and empty containers, has a disposition in the download. Showing the first ${Math.min(40,c.leaves)} paths:</p>
 <ul>${report.fields.slice(0,40).map(field=>`<li><code style="overflow-wrap:anywhere">${escape(field.path)}</code> — ${escape(field.disposition)}. ${escape(field.reason)}</li>`).join('')}</ul></details>`;
}
const batchHash=id=>'#definition-batch-'+encodeURIComponent(id);
export function previewMarkup(preview){
 if(!preview)return '';
 if(preview.kind==='history')return countsMarkup(preview);
 const c=preview.counts,applying=!preview.applied&&(c.create+c.change),native=preview.source==='uptime.monitors';
 const refused=native&&c.refused?preview.entries.filter(e=>e.action==='refused').map(e=>({...e,row:e.index+1,name:e.name??e.label})):[];
 return `${countsMarkup(preview)}${fieldReportMarkup(preview.fieldReport)}
 ${native?`<p class="definition-digest">Plan fingerprint <code>${escape(preview.digest)}</code></p>`:''}
 ${reviewRows('refused · excluded from apply',refused)}
 ${native&&preview.applied?`<p><a class="ui-link" href="/app/settings/backup${batchHash('business:'+preview.planId)}">See saved rows in Past imports</a></p>`:''}
 <p><button id="definition-apply" class="primary"${applying?'':' disabled'}>${icon('check')}${preview.applied?'Applied':'Apply'}: create ${c.create}, change ${c.change}</button></p>
 <div class="table-scroll" tabindex="0" role="region" aria-label="Preview entries"><table class="ui-table ui-table--stack-md" aria-label="Preview entries"><thead><tr><th scope="col">Action</th><th scope="col">Monitor</th><th scope="col">Details</th></tr></thead><tbody>${(preview.fieldReport?preview.entries.slice(0,100):preview.entries).map(e=>rowMarkup(e,native)).join('')}</tbody></table></div>${preview.fieldReport&&preview.entries.length>100?`<p>${preview.entries.length-100} additional source rows are accounted for in the field report download.</p>`:''}`;
}
// One row per past import: its source, then one quiet line (what it did, when, where it stands), its monitors one click away
// and Undo. An import just applied or undone opens its monitors, so what happened to each is in view.
const closed=b=>b.withdrawn||b.restoredAt||b.undoneAt||b.undone;
const reversing=b=>['rolling_back','undoing'].includes(b.state);
const unfinished=b=>['queued','applying'].includes(b.state)&&!b.failed;
function batchStatus(b){
 if(b.withdrawn)return 'import custody erased (history only)';
 if(b.restoredAt)return 'from an archive (history only)';
 if(b.undoneAt||b.undone)return (b.state==='rolled_back'?'partial apply undone':'undone')+(b.undoneAt?' '+day(b.undoneAt):'');
 if(reversing(b))return 'undo in progress';
 if(b.failed||b.state==='failed')return 'apply failed';
 if(unfinished(b))return b.entries.length?'partly applied':'apply pending';
 return 'applied';
}
function reviewRows(label,rows){
 if(!rows.length)return '';
 return `<details class="batch-entries"><summary>${rows.length} ${label}</summary><ul>${rows.map(e=>`<li>Row ${e.row} · ${escape(e.name)}${e.group&&!e.proposed?' · '+escape(e.group):''} — ${escape(ACTIONS[e.action][0])}${e.reason?' · '+escape(e.reason):''}${e.proposed?settingsMarkup(e.proposed,e.group,true):''}</li>`).join('')}</ul></details>`;
}
const writes=count=>count===1?'1 write':count+' writes';
const namesOf=rows=>rows.slice(0,3).map(e=>escape((e.row?'Row '+e.row+' · ':'')+(e.name??e.monitorId))).join(', ')+(rows.length>3?' and '+(rows.length-3)+' more':'');
function progressMarkup(b){
 const p=b.progress;
 if(!p)return '';
 const c=p.reviewed,waiting=unfinished(b),blocked=p.remaining.filter(e=>e.reason);
 const all=[...b.entries,...p.remaining,...p.skipped],first=all.find(e=>e.row===1),last=all.find(e=>e.row===p.total);
 const ends=first&&last&&first!==last?` · “${escape(first.name)}” to “${escape(last.name)}”`:'';
 return `<small>Reviewed ${p.total} ${p.total===1?'row':'rows'}${ends} · ${c.create} to create, ${c.change} to change, ${c.unchanged} unchanged, ${c.refused} refused${c.withdrawn?', '+c.withdrawn+' withdrawn':''}</small>
 <small>${p.checkpoint} of ${p.total} ${p.total===1?'row':'rows'} processed · ${writes(b.entries.length)} saved${p.remaining.length?' · '+p.remaining.length+(waiting?' pending':' never applied'):''}</small>
 ${blocked.length?`<p>Review ${namesOf(blocked)}. ${escape(blocked[0].reason)}</p>`:''}
 ${!closed(b)&&!reversing(b)&&(b.failed||b.state==='failed')?'<p>This review cannot continue. Keep the saved work and preview only outstanding corrections, or undo the saved work.</p>':''}
 ${waiting&&!blocked.length&&!p.canResume?'<p>This review is incomplete. Reload Past imports to check the saved rows before deciding what to do.</p>':''}`;
}
function pendingMarkup(b){
 const p=b.progress;
 if(!p)return '';
 const label=unfinished(b)?'pending write':'write';
 return `${reviewRows(label+(p.remaining.length===1?'':'s')+(unfinished(b)?'':' never applied'),p.remaining)}
 ${reviewRows('refused',p.skipped.filter(e=>e.action==='refused'))}
 ${reviewRows('unchanged',p.skipped.filter(e=>e.action==='unchanged'))}`;
}
function entryMarkup(e){
 const name=escape(e.name??e.monitorId),outcome=e.undoOutcome?'; '+escape(OUTCOMES[e.undoOutcome]??e.undoOutcome):'';
 const details=[e.row?'Row '+e.row:'',e.group,e.revision?'Wrote revision '+e.revision:'Write revision unavailable',
  e.currentName?'Now named “'+e.currentName+'”':'',e.currentRevision==null?'No longer present':e.currentRevision!==e.revision?'Now revision '+e.currentRevision:'',
  e.currentEnabled==null?'':e.currentEnabled?'Currently enabled':'Currently paused',
  e.superseded?'Changed by a later import':e.editedSince?'Edited since — undo will leave it alone':''].filter(Boolean);
 return `<li><strong>${name} — ${e.action==='create'?'created':'changed'}${outcome}</strong>${details.length?'<br><small>'+escape(details.join(' · '))+'</small>':''}${(e.changes??[]).map(changeMarkup).join('')}</li>`;
}
function outcomesMarkup(b){
 const entries=b.entries,edited=entries.filter(e=>e.editedSince),held=entries.filter(e=>e.superseded);
 if(b.undone||b.undoneAt||reversing(b)){
  const done=entries.filter(e=>e.undoOutcome),paused=done.filter(e=>e.undoOutcome==='paused').length,restored=done.filter(e=>e.undoOutcome==='restored').length;
  const kept=done.filter(e=>!['paused','restored'].includes(e.undoOutcome));
  return `<small>Undo · ${paused} paused, ${restored} restored, ${kept.length} left alone${entries.length>done.length?' · '+(entries.length-done.length)+' awaiting undo':''}</small>${kept.length?'<small>Left alone · '+namesOf(kept)+'</small>':''}`;
 }
 if(closed(b))return '';
 return (held.length?`<small>${held.length} changed by a later import. Review the newer batch first.</small>`:'')+
  (edited.length?`<small>${edited.length} edited since · ${namesOf(edited)}. Undo will leave ${edited.length===1?'this edit':'these edits'} alone.</small>`:'');
}
function batchMarkup(b,opened){
 const created=b.entries.filter(e=>e.action==='create').length,changed=b.entries.length-created,name=sourceName(b.source),id=escape(b.id);
 const fingerprint=b.businessApproval?.fingerprint??b.digest;
 const reference=`<details class="definition-digest"><summary>Batch ID and review</summary><p>Batch <code>${id}</code></p>${fingerprint?`<p>Plan fingerprint <code>${escape(fingerprint)}</code></p>`:''}</details>`;
 const paused=b.entries.filter(e=>e.currentEnabled===false).length;
 const undo=!closed(b)&&!b.entries.some(e=>e.superseded);
 const resume=!closed(b)&&unfinished(b)&&b.progress?.canResume;
 const undoLabel=reversing(b)?'Continue undo':b.progress&&(b.failed||unfinished(b))?b.entries.length?'Undo saved work':'Cancel apply':'Undo';
 return `<li id="definition-batch-${id}" tabindex="-1" data-key="batch-${id}"><div class="who"><strong>${escape(name)}</strong>
 <small>${b.withdrawn?'':`${created} created, ${changed} changed · `}${escape(when(b.createdAt))} · ${escape(batchStatus(b))}</small>
 ${b.businessApproval?`<small>Approved ${b.businessApproval.via==='owner'?'':'via Business '}by ${escape(b.businessApproval.owner)} at ${escape(when(b.businessApproval.approvedAt))}${b.failed?`, then failed (${escape(b.failed)})`:''}</small>`:''}
 ${progressMarkup(b)}${outcomesMarkup(b)}
 ${b.entries.length&&(b.progress||b.source==='catalog.edit')?`<small>Currently paused · ${paused} of ${b.entries.length} saved ${b.entries.length===1?'monitor':'monitors'}</small>`:''}
 ${undo||resume?`<div class="btn-row">${resume?`<button type="button" class="definition-continue" data-batch="${id}">Continue apply</button>`:''}
 ${undo?`<button type="button" class="ui-link quiet-action definition-undo" data-batch="${id}">${undoLabel}<span class="ui-visually-hidden"> ${escape(name)} from ${escape(when(b.createdAt))}</span></button>`:''}</div>`:''}
 ${b.progress?reference+pendingMarkup(b):''}
 ${b.entries.length?`<details class="batch-entries" data-batch="${id}"${opened.has(b.id)?' open':''}><summary>${b.entries.length===1?'1 monitor':`${b.entries.length} monitors`}</summary><ul>${b.entries.map(entryMarkup).join('')}</ul></details>`:''}
 ${b.progress?'':reference}</div></li>`;
}
export function batchesMarkup(batches,opened=new Set()){
 if(!batches)return '<p class="rows-note">Reading past imports…</p>';
 if(!batches.length)return '<p class="rows-note">No imports yet.</p>';
 return `<ul class="rows definition-batches">${batches.map(batch=>batchMarkup(batch,opened)).join('')}</ul>`;
}
// The Import part: a file or its pasted text, the source only after detection failed, Preview, the preview and its Apply. It
// fills `host` (Settings › Backup and files: the Import column; New monitor: the panel "Import a file") and puts the preview
// and the applied line in `preview` and `applied`, or under itself when they are not given. `action(task,{pending,success})`
// runs a step and says its outcome; `onSettled` refreshes saved progress even after an interruption.
const IMPORT_MARKUP=`<p>Choose saved JSON or an UptimeRobot event-log CSV, up to 2 MiB. Pasting the file uses the same preview.</p>
 <details class="definition-formats"><summary>Accepted files and export steps</summary>
 <ul>
 <li><strong>Uptime monitor JSON</strong> — In Settings › Backup and files, choose Export monitors to save <code>uptime.monitors.json</code>. Sample: <code>{"format":"uptime.monitors","version":8,"monitors":[{"name":"Blog","url":"https://example.net/"}]}</code>. <a href="/docs/definitions">Monitor file guide</a>.</li>
 <li><strong>UptimeRobot v3 monitor JSON</strong> — Save the response from <code>GET https://api.uptimerobot.com/v3/monitors?limit=200</code> using your read-only API key, then save every <code>nextLink</code> page. Sample: <code>{"data":[{"id":1,"friendlyName":"Blog","type":"HTTP","url":"https://example.net/","interval":60}],"nextLink":null}</code>. Append pages or use an array of pages. <a href="/docs/moving-from-uptimerobot">UptimeRobot guide and export command</a>. A CSV headed <code>Friendly Name,URL/IP,Type,Interval (min)</code> is not a supported monitor export; use the v3 JSON above.</li>
 <li><strong>UptimeRobot event-log CSV</strong> — Export the overall or per-monitor log table from UptimeRobot. Sample: <code>Date,Event</code> followed by <code>2026-11-01T12:00:00Z,Down</code>. This door counts history rows only; it creates no monitors or current evidence. <a href="/docs/moving-from-uptimerobot">Log export guide</a>.</li>
 <li><strong>Pingdom check-detail JSON</strong> — Save each API 3.1 <code>GET /checks/{id}</code> response, then collect them in an array. Sample: <code>{"check":{"id":1,"name":"Blog","hostname":"example.net","type":{"http":{"url":"/","encryption":true,"verify_certificate":true}},"resolution":1}}</code>. Summary lists lack the settings needed. Saved <code>GET /tms/check/{id}</code> details are recognized but transaction conversion is unsupported. <a href="/docs/migrating-pingdom">Pingdom guide</a>.</li>
 <li><strong>Better Stack resource-page JSON</strong> — Save the API <code>GET /api/v2/monitors</code> or heartbeat-group heartbeat pages; save each next page too. Sample: <code>{"data":[{"id":"1","type":"monitor","attributes":{"pronounceable_name":"Blog","url":"https://example.net/","monitor_type":"status","check_frequency":60}}]}</code>. Save heartbeat pages separately: <code>{"data":[{"id":"2","type":"heartbeat","attributes":{"name":"Backup","period":3600,"grace":60}}]}</code>. Saved status-page resource pages are recognized and list unsupported mappings. <a href="/docs/migrating-betterstack">Better Stack guide</a>.</li>
 <li><strong>Site24x7 monitor-list JSON</strong> — Save a successful API <code>GET /api/monitors</code> response with complete settings. Sample: <code>{"code":0,"message":"success","data":[{"display_name":"Blog","type":"URL","website":"https://example.net/","check_frequency":"1","timeout":10,"http_method":"G","up_status_codes":"200"}]}</code>. Saved StatusIQ third-party component responses are also recognized. <a href="/docs/migrating-site24x7">Site24x7 guide</a>.</li>
 </ul>
 <p>For one URL per line or a CSV with a <code>url</code> header, use <a href="/app/monitors/new/paste">Paste many URLs or a CSV</a>.</p>
 </details>
 <label id="definition-file-field">A file from UptimeRobot, Pingdom, Better Stack, Site24x7 or Uptime<input type="file" id="definition-file" accept=".json,.csv,application/json,text/csv"></label>
 <label id="definition-text-field" hidden>Paste it<textarea id="definition-text" rows="5" spellcheck="false"></textarea></label>
 <details id="definition-choose" hidden><summary>Choose the source</summary><label>Source<select id="definition-source"><option value="auto">Detect from the file</option><option value="uptime.monitors">Uptime monitor file</option><option value="uptimerobot">UptimeRobot v3 monitor list</option><option value="pingdom">Pingdom saved check details</option><option value="betterstack-monitors">Better Stack monitor pages</option><option value="betterstack-heartbeats">Better Stack heartbeat or status-page resource pages</option><option value="site24x7">Site24x7 monitor list or StatusIQ third-party components</option><option value="uptimerobot-log">UptimeRobot log export (CSV)</option></select></label></details>
 <div class="btn-row"><button type="button" class="ui-link" id="definition-paste" aria-controls="definition-text-field">Paste it instead</button><button type="button" id="definition-preview" class="primary">Preview</button></div>`;
const PREVIEW_MARKUP=`<section id="definition-preview-area" aria-labelledby="definition-preview-heading" hidden><h3 id="definition-preview-heading">Preview</h3><div id="definition-result"></div></section><p id="definition-applied" role="status"></p>`;
export function mountImport(host,{action,onSettled,preview:previewHost,applied:appliedHost}){
 host.insertAdjacentHTML('beforeend',IMPORT_MARKUP);
 if(!previewHost)host.insertAdjacentHTML('beforeend','<p>Already started applying a file? <a class="ui-link" href="/app/settings/backup#definition-batches-heading">Check Past imports</a> before uploading it again.</p>');
 if(!previewHost)host.insertAdjacentHTML('beforeend',PREVIEW_MARKUP);
 const roots=[host,previewHost,appliedHost].filter(Boolean),$=selector=>{for(const root of roots){const hit=root.matches(selector)?root:root.querySelector(selector);if(hit)return hit}};
 // A review belongs to this input only. Changing files, switching to paste or
 // editing the text also invalidates a preview still on its way back.
 let current=null,generation=0,paste=false,working=false;
 const status=$('#definition-applied');
 function showPreview(view){
  current=view;
  $('#definition-preview-area').hidden=!view;
  $('#definition-result').innerHTML=previewMarkup(view);
  const apply=$('#definition-apply');
  if(apply)apply.onclick=applyPreview;
  const report=$('#definition-report-download');
  if(report)report.onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(view.fieldReport,null,2)+'\n'],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='uptime-import-field-report.json';link.click();URL.revokeObjectURL(url)};
 }
 function invalidate(){
  generation++;
  // A completed review is already read-only. Keep its result available if
  // recognition of the next file fails.
  if(current?.applied)return;
  if(current){showPreview(null);status.textContent='The input changed. Preview again before applying.'}
 }
 $('#definition-file').onchange=invalidate;
 $('#definition-text').oninput=invalidate;
 $('#definition-source').onchange=invalidate;
 $('#definition-paste').onclick=()=>{
  invalidate();paste=!paste;
  $('#definition-file-field').hidden=paste;
  $('#definition-text-field').hidden=!paste;
  $('#definition-paste').textContent=paste?'Choose a file instead':'Paste it instead';
  (paste?$('#definition-text'):$('#definition-file')).focus();
 };
 async function preview(){
  if(working)return;
  const file=paste?null:$('#definition-file').files[0],text=paste?$('#definition-text').value:'',source=$('#definition-source').value;
  invalidate();status.textContent='';
  const started=generation;
  working=true;
  try{
   const {ok,result}=await action(async()=>{
    if(!file&&!text.trim())throw Error(paste?'Paste a file first.':'Choose a file first, or paste it instead.');
    if(file&&file.size>LIMIT)throw Error(`The file is ${file.size.toLocaleString()} bytes; files are limited to 2 MiB.`);
    const body=file??text,csv=file?/\.csv$/i.test(file.name)||file.type==='text/csv':!/^\s*[[{]/.test(text);
    const recognised=await send(`/api/definitions/recognise?${query({source})}`,{body,type:csv?'text/csv':'application/json'}).catch(error=>{$('#definition-choose').hidden=false;throw error});
    if(started!==generation)throw Error('The input changed. Preview again.');
    const view=await plan(recognised.source==='uptime.monitors'?`uptime.monitors:${crypto.randomUUID()}`:recognised.source,recognised.text);
    if(started!==generation)throw Error('The input changed. Preview again.');
    // Backup locks buttons during the overview refresh, but a summary can
    // still open. Present the field report once Download can receive focus.
    if(previewHost&&view.fieldReport?.fields.length)return view;
    showPreview(view);
   },{pending:'Previewing…',success:'Preview ready. Nothing has changed yet.'});
   if(ok&&result&&started===generation)showPreview(result);
  }finally{working=false}
 }
 async function applyPreview(){
  const review=current;
  if(working||!review||review.applied)return;
  working=true;
  try{
   const progress=job=>{if(current===review)status.textContent=`Applying · ${job.checkpoint} of ${job.total} rows processed.`};
   const result=await action(()=>applyPlan(review.namespace,review.planId,review.digest,progress),
    {pending:'Applying…',success:`Applied: ${review.counts.create} created (paused), ${review.counts.change} changed.`});
   if(!result.accepted)return;
   if(current===review){
    status.textContent='';
    if(result.ok){
     if(review.counts.create){
      const created=review.entries.filter(e=>e.action==='create');
      status.innerHTML=`${review.counts.create} created and paused. <a class="ui-link" href="${created.length===1?'/app/monitors/'+encodeURIComponent(created[0].monitorId):'/app/monitors'}">Review paused monitors →</a>`;
     }
     showPreview({...review,applied:true});$('#definition-report-download')?.focus();
    }else{
     showPreview(null);
     status.innerHTML='Check <a class="ui-link" href="/app/settings/backup#definition-batches-heading">Past imports</a> for saved work before previewing again.';
    }
   }
   await onSettled?.('business:'+review.planId);
  }finally{working=false}
 }
 $('#definition-preview').onclick=preview;
}
// The catalog can grow beyond a single reviewed input. Keep the complete
// export intact and tell the next shift if it needs more than one preview.
export function downloadDefinitions(file){
 const blob=new Blob([JSON.stringify(file,null,2)+'\n'],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='uptime.monitors.json';a.click();URL.revokeObjectURL(url);
 const count=file.monitors.length,paused=file.monitors.filter(m=>m.enabled===false).length;
 const split=count>500||blob.size>LIMIT?' Split this inventory into files of at most 500 monitors and 2 MiB each before previewing.':'';
 return `Monitors exported. ${paused} of ${count} paused.${split}`;
}
export function renderDefinitions({area,action}){
 if(area.querySelector('.definitions-panel'))return;
 area.innerHTML=`<section class="ui-card set-card definitions-panel" aria-labelledby="monitor-files-heading"><div class="card-head"><h2 id="monitor-files-heading">Monitor files</h2></div>
 <div class="set-split"><section class="definition-input" aria-labelledby="definition-input-heading"><h3 id="definition-input-heading">Import</h3></section>
 <section aria-labelledby="definition-export-heading"><h3 id="definition-export-heading">Export</h3><button type="button" id="definition-export">${icon('export')}Export monitors</button></section></div>
 ${PREVIEW_MARKUP}</section>
 <section class="ui-card set-card" aria-labelledby="definition-batches-heading"><div class="card-head"><h2 id="definition-batches-heading" tabindex="-1">Past imports</h2></div><div id="definition-batches"></div></section>`;
 const $=s=>area.querySelector(s),state={batches:null,opened:new Set()};
 let read=0;
 function showBatches(){
  $('#definition-batches').innerHTML=batchesMarkup(state.batches,state.opened);
  for(const button of area.querySelectorAll('.definition-undo'))button.onclick=()=>confirmUndo(button.dataset.batch);
  for(const button of area.querySelectorAll('.definition-continue'))button.onclick=()=>resume(button.dataset.batch);
  for(const fold of area.querySelectorAll('.batch-entries[data-batch]'))fold.ontoggle=()=>{
   if(fold.open)state.opened.add(fold.dataset.batch);
   else state.opened.delete(fold.dataset.batch);
  };
 }
 async function refreshBatches(id){
  const request=++read;
  if(id)state.opened.add(id);
  try{
   const batches=await send('/api/definitions/batches');
   if(read!==request)return;
   // The list is loaded after navigation, too late for the browser to
   // follow a link from the label editor or New monitor on its own.
   const first=!state.batches,linked=first&&batches.find(b=>location.hash===batchHash(b.id));
   if(linked)state.opened.add(linked.id);
   state.batches=batches;showBatches();
   if(linked)document.getElementById('definition-batch-'+linked.id)?.focus();
   else if(first&&location.hash==='#definition-batches-heading')$('#definition-batches-heading').focus();
  }catch{
   if(read===request)$('#definition-batches').innerHTML='<p role="status">Past imports could not be refreshed. Reload this page to try again.</p>';
  }
 }
 mountImport($('.definition-input'),{action,preview:$('#definition-preview-area'),applied:$('#definition-applied'),onSettled:refreshBatches});
 function resume(id){
  const b=state.batches?.find(b=>b.id===id);
  if(!b?.progress?.canResume||!unfinished(b)||closed(b))return;
  confirmDestination({title:'Continue this review?',explanation:`This uses the saved plan from ${when(b.createdAt)}. ${writes(b.entries.length)} saved. ${writes(b.progress.remaining.length)} pending. New monitors arrive paused.`,
   button:'Continue apply',onConfirm:async()=>{
    await action(()=>applyPlan(b.namespace,id.slice('business:'.length),b.businessApproval.fingerprint),
     {pending:'Continuing the reviewed import…',success:'Applied the remaining rows. Review the saved batch below.'});
    await refreshBatches(id);
   }});
 }
 function confirmUndo(id){
  const batch=state.batches?.find(b=>b.id===id);
  if(!batch||closed(batch))return;
  if(batch.source==='catalog.edit'){
   const edited=batch.entries.filter(e=>e.editedSince).length;
   const kept=edited?` Undo skips later edits (${edited} of ${batch.entries.length} monitors).`:'';
   return confirmDestination({title:'Undo this label edit?',explanation:`Restore previous labels only where the revision is unchanged.${kept} Each restoration creates a new revision that earlier imports will leave alone.`,button:'Undo label edit',onConfirm:()=>undo(batch)});
  }
  const partial=batch.progress&&(batch.failed||unfinished(batch)||batch.state==='rolling_back');
  if(partial&&!batch.entries.length)return confirmDestination({title:'Cancel this apply?',explanation:'No monitor writes were recorded. Close this review and leave the remaining rows unapplied.',button:'Cancel apply',onConfirm:()=>undo(batch)});
  const explanation=partial?`Only saved work can be undone (${writes(batch.entries.length)}). The remaining rows will not be applied. `:'';
  confirmDestination({title:'Undo this import?',explanation:explanation+'Undo keeps additions paused and restores earlier settings for changes. Later edits are left alone.',button:'Undo import',onConfirm:()=>undo(batch)});
 }
 async function undo(batch){
  const id=batch.id;
  await action(()=>batch.namespace?until(batch.namespace,'undo',{planId:id.slice('business:'.length)}):send(`/api/definitions/batches/${encodeURIComponent(id)}/undo`,{body:'{}',type:'application/json'}),
   {pending:'Undoing batch…',success:'Batch undone. Anything edited or enabled since was left as is.'});
  await refreshBatches(id);
 }
 $('#definition-export').onclick=()=>action(async()=>downloadDefinitions(await send('/api/definitions/export')),{success:message=>message});
 showBatches();void refreshBatches();return ()=>refreshBatches();
}
