import {escape,icon,breakableUrl,humaneDuration,shownState,withoutWindows} from './console-format.js';
import {patch,firstMount} from './dom-patch.js';
import {confirmErasure} from './notification-dialogs.js';
import {locationNamer} from './monitor-rules.js';
import {joinNames,waitForCheck} from './monitor-status.js';
import {statusCard,bindStatusActions,readFailure} from './monitor-status-line.js';
import {rulesTable} from './monitor-rules-table.js';
import {bindEditing,syncPicker} from './monitor-rule-edit.js';
import {fitTable} from './monitor-table-fit.js';
import {recentChecks,historyMarkup,fitStrip} from './monitor-recent-checks.js';
import {foldsFor,foldsCard,mountFolds} from './monitor-folds.js';
import {incidentMarkup} from './monitor-incidents.js';
import {bindIncidentWork} from './incident-work.js';
import {bindIncidentSnapshots} from './failure-snapshots.js';
import {flowRevisions,isFlow} from './flow-panel.js';
import {PROTOCOL_KINDS,expiryPanel} from './protocol-panel.js';
import {PAGESPEED_KINDS,pageSpeedPanel} from './pagespeed-panel.js';
import {heartbeatCheckInPanel,bindHeartbeatCheckIn} from './heartbeat-key.js';
import {loadPage} from './monitor-reads.js';
import {followLink,openFold,linkTarget,selectLink} from './monitor-links.js';
import {renderPeriodReport} from './monitor-report.js';
// One monitor's page (/app/monitors/<id>), rendered by public/app.js into the console shell on every refresh (U15, build C
// with U21's deltas). This file composes it: the header (back link, name and state, URL, kind and interval, quiet chips for
// a private network or a certificate exception, then Run now, Edit and Pause), and in #content-area the status card, a TLS,
// domain or page-speed monitor's own panel, the "Up or down" table and Recent checks, and beside them (under them below
// 720 px) the folds. What the page's own reads found (public/monitor-reads.js) is kept in `seen`, which every region renders
// from. Each draw patches the markup into the page (public/dom-patch.js), so only what changed is touched: open folds and
// editors, typed values, focus and scroll stay through every refresh (U9).

// The id in /app/monitors/<id>, or null on any other path. The server answers an id that does not decode with its 404
// page, so this page only sees ids that decode.
export function monitorIdFromPath(pathname){
 const match=pathname.match(/^\/app\/monitors\/([^/]+)\/?$/);
 return match?decodeURIComponent(match[1]):null;
}

const kinds={mail:'Mail protocol',api:'API transaction',http:'HTTP check',keyword:'Keyword check',heartbeat:'Heartbeat',flow:'Browser flow',...PROTOCOL_KINDS,...PAGESPEED_KINDS};
const backLink='<a class="back-link ui-link" id="monitor-back" href="/app/monitors"><span class="ui-icon" data-icon="chevron" aria-hidden="true"></span><span class="ui-visually-hidden">Back to </span>Monitors</a>';
// "every 1 minute", "every 15 seconds", "every 1 hour 30 minutes": the interval with its units spelled out. humaneDuration
// joins each number to its unit with a no-break space, and so does this.
const unitWords={d:'day',h:'hour',min:'minute',s:'second'};
const spokenInterval=ms=>humaneDuration(ms).replace(/(\d+)\u00a0(d|h|min|s)\b/g,(_,n,unit)=>`${n}\u00a0${unitWords[unit]}${n==='1'?'':'s'}`);

// Each monitor's page across refreshes: what its reads found (seen), how its table and strip last measured (fit, strip), and
// for the page as mounted now, what the owner opened (ui: the mounted folds, the rule being added, an editor's error, a link
// to follow).
const pages=new Map();
function pageOf(id){if(!pages.has(id))pages.set(id,{id,seen:{failed:new Set()},tickets:{},fit:{mode:'beside',spans:new Set()},strip:undefined,ui:null});return pages.get(id)}
function freshUi(){
 const ui={mounted:new Set(),adding:null,errors:{},probing:false,incident:null,heartbeat:false,reading:null};
 selectLink(ui);
 return ui;
}

function titleBlock(m,readUnavailable){
 const d=m.definition,state=shownState(m,readUnavailable);
 const where=d.type==='heartbeat'?`<p class="subtitle monitor-target">Scheduled job · ${escape(d.name)}</p>`:`<p class="subtitle monitor-target ui-url">${breakableUrl(d.url)}</p>`;
 const chips=(d.network==='private'?'<a class="header-chip" href="#details">Private network</a>':'')+(d.tlsTrust?'<a class="header-chip" href="#details">Certificate exception</a>':'');
 return `${backLink}<div class="monitor-title"><h1 id="monitor-detail-heading">${escape(d.name)}</h1><span class="ui-pill badge ${escape(state.toLowerCase())}" id="monitor-state">${escape(state)}</span></div>${where}${jobSettingsOnly(d)?`<p>${d.heartbeat?.cron?'This job uses a cron schedule':'This job uses a period shorter than the monitor editor supports'}; edit it in Job schedule and runs.</p>`:''}${m.preparedBy?`<p class="subtitle">Prepared by ${escape(m.preparedBy.label)}. Scheduled observations remain independent.</p>`:''}<p class="monitor-kind"><span class="keep-line">${escape(kinds[d.type??'http']??'Check')} ·</span> every ${escape(spokenInterval(d.intervalMs))}${chips?` <span class="header-chips">${chips}</span>`:''}</p>`;
}
// The simple editor handles expected-period jobs. Cron and legacy short
// periods keep their full schedule in the dedicated job settings panel.
const jobSettingsOnly=d=>d.type==='heartbeat'&&(d.heartbeat?.cron||d.heartbeat?.maxAgeMs<30000);
function actionButtons(m){
 const d=m.definition,edit=jobSettingsOnly(d)?`<a class="ui-button" id="edit" href="#heartbeat">${icon('pencil')}Edit job schedule</a>`:isFlow(d)?`<a class="ui-button" id="edit" href="/docs/definitions">${icon('pencil')}Edit in a file</a>`:`<button id="edit">${icon('pencil')}Edit</button>`;
 return `<button id="run-monitor" class="primary" ${d.enabled?'':'disabled'}>${icon('play')}Run now</button>${edit}<button id="pause"${d.enabled?'':' class="resume"'}>${icon(d.enabled?'pause':'play')}${d.enabled?'Pause':'Resume'}</button>`;
}
// The table shows a check of the monitor's current revision only: after a save, until the next history read brings one,
// each location waits for its next check.
function pageMarkup(page){
 const {m,data,readUnavailable,seen,ui}=page;
 page.folds=foldsFor(m,data,seen,ui,readUnavailable);
 return `<div class="monitor-page" id="monitor-page" data-monitor="${escape(m.id)}">${statusCard(m,{readUnavailable,data,seen})}${expiryPanel(m,data)}${pageSpeedPanel(m)}${heartbeatCheckInPanel(m)}`
  +`<div class="monitor-columns"><div class="monitor-column-main">${rulesTable(m,{data,newest:seen.newest?.revision===(m.checkRevision??m.revision)?seen.newest:undefined,earlier:seen.earlier,timeline:seen.timeline,ui,fit:page.fit})}${recentChecks(m,seen.timeline,page.strip)}</div>`
  +`<div class="monitor-column-side">${foldsCard(page.folds,id=>ui.probing||ui.mounted.has(id))}</div></div></div>`;
}
// The table's layout for its current width, names and words (public/monitor-table-fit.js); the page says whether it is in
// one column (public/monitor-page.css --monitor-columns). Then the marks of Recent checks' strip that fit its width.
function refit(page){
 const root=page.area?.querySelector('#monitor-page'),table=root?.querySelector('#rule-grid');if(!table)return;
 page.fit=fitTable(table,{oneColumn:getComputedStyle(root).getPropertyValue('--monitor-columns').trim()==='1'});
 page.strip=fitStrip(root.querySelector('#history-strip'));
}
// patch matches keys among siblings. Move a retained link to its new parent first
// so the same disclosure is updated and followLink still recognizes its target.
function placeLinkedCheck(host,link,seen){
 const row=link?.target?.closest('details[data-slot]');
 if(!row||!host.contains(row))return;
 const recent=seen.timeline.rows.some(entry=>entry.slot?.id===link.checkId);
 if(recent===row.parentElement.matches('.check-list'))return;
 let parent=host.querySelector('.check-list');
 if(!recent){
  if(!seen.slots.some(slot=>slot.id===link.checkId))return;
  parent=document.createElement('section');parent.id='linked-check';host.append(parent);
 }
 const focused=document.activeElement;
 if(parent.moveBefore)parent.moveBefore(row,null);
 else parent.append(row);
 if(row.contains(focused))return focused;
}
// History owns its markup. Patch it only on mount, a new answer or a change of check.
function drawHistory(page){
 const {area,ui,seen,m,data}=page,host=area.querySelector('#raw-history');
 if(!host||seen.timeline===undefined)return;
 if(host.timeline===seen.timeline&&host.checkId===ui.evidence?.checkId)return;
 host.timeline=seen.timeline;host.checkId=ui.evidence?.checkId;
 if(seen.timeline===null){patch(host,readFailure('history'));return}
 const focused=placeLinkedCheck(host,ui.evidence,seen);
 patch(host,historyMarkup(seen.timeline,m,data.runner.runners??[],seen.slots,host.checkId));
 // append can blur the summary. Wait for the new rows and heading to be in
 // place before restoring focus or bringing a displaced control back into view.
 if(!focused)return;
 if(document.activeElement===document.body)focused.focus({preventScroll:true});
 if(document.activeElement===focused){
  const rect=focused.getBoundingClientRect();
  if(rect.top<0||rect.bottom>innerHeight)focused.scrollIntoView({block:'center'});
 }
}
// Patches the page from what it knows now. The reads and the fold binds are not here: a refresh starts them once (render).
function draw(page){
 const {area,seen}=page;if(!area?.isConnected)return;
 patch(area,pageMarkup(page));
 const root=area.querySelector('#monitor-page');root.monitorPage=page;
 if(firstMount(root))bindPage(root);
 bindHeartbeatCheckIn(area,page.m,deps(page));
 const incidents=area.querySelector('#monitor-incidents');
 if(firstMount(incidents)){bindIncidentWork(incidents,page.api);bindIncidentSnapshots(incidents,page.api,(probe,row)=>locationNamer(page.seen.revisions?.find(revision=>revision.revision===row.revision)?.definition??page.m.definition,page.data.runner.runners)(probe))}
 incidents.hidden=seen.incidents===undefined;
 if(!incidents.hidden){
  const linked=page.ui.evidence;
  const missing=linked&&!linked.checkId&&seen.incidents?.every(i=>'incident-'+i.key!==linked.id);
  const notice=missing?'<p class="ui-callout" id="incident-unavailable" role="status">The linked incident isn’t in this monitor’s recent history.</p>':'';
  patch(incidents,seen.incidents===null?readFailure('incidents'):notice+incidentMarkup(seen.incidents,page.name,{slots:seen.slots,revisions:seen.revisions,failedSlot:seen.failedSlot,runners:page.data.runner.runners,monitoringOnly:page.data.access?.monitoringOnly}));
 }
 drawHistory(page);
 const flowHistory=area.querySelector('#flow-revisions');if(flowHistory&&seen.timeline!==undefined)patch(flowHistory,seen.timeline?flowRevisions(seen.revisions):'Revision history unavailable.');
 syncPicker(root);
 // A read that lands while an action runs keeps the console's controls and links locked (public/app.js lockControls).
 if(area.getAttribute('aria-busy')==='true')page.lockControls(true);
 refit(page);
 followLink(page);
}
const deps=page=>({api:page.api,action:page.action});
// Listeners the page binds once per mount: the editors, the status card's actions, the folds, links within the page, the
// table's width, and erasing a monitor that is edited in a file (the others erase from their Edit page).
function bindPage(root){
 bindEditing(root);
 bindStatusActions(root);
 root.addEventListener('toggle',event=>{const fold=event.target;if(fold.matches?.('details.fold')&&fold.open)openFold(root.monitorPage,fold.id)},true);
 const follow=()=>{
  if(!root.isConnected){removeEventListener('hashchange',follow);return}
  const page=root.monitorPage;
  selectLink(page.ui);draw(page);
 };
 addEventListener('hashchange',follow);
 let width=0;
 const resized=new ResizeObserver(([entry])=>{if(!root.isConnected){resized.disconnect();return}const next=Math.round(entry.contentRect.width);if(next!==width){width=next;refit(root.monitorPage)}});
 resized.observe(root);
 const fonts=()=>{if(root.isConnected)refit(root.monitorPage);else document.fonts?.removeEventListener('loadingdone',fonts)};
 document.fonts?.ready.then(fonts);document.fonts?.addEventListener('loadingdone',fonts);
 root.addEventListener('click',event=>{
  const page=root.monitorPage,link=event.target.closest('a[href^="#"]');
  if(link&&link.hash===location.hash){page.ui.hash=linkTarget();followLink(page)}
  if(!event.target.closest('[data-action="erase-monitor"]'))return;
  const {m,api,action}=page;
  // A refusal (a fresh second factor, say) is kept for Full check details to show under the button, as an editor's is, and
  // brought into view there with focus back on the button.
  confirmErasure({kind:'monitor',name:m.definition.name,onConfirm:async name=>{
   delete page.ui.errors.erase;
   const result=await action(async()=>{try{return await api(`/api/monitors/${encodeURIComponent(m.id)}/erase`,'POST',{name})}catch(problem){page.ui.errors.erase=problem.message;throw problem}},{pending:'Erasing monitor…',success:`Erased ${m.definition.name}.`,onSuccess:()=>{sessionStorage.setItem('uptime-notice',`Erased ${m.definition.name}.`);location.assign('/app/monitors')}});
   if(result.accepted&&!result.ok){document.getElementById('edit-error-erase')?.scrollIntoView({block:'nearest'});document.getElementById('erase-monitor')?.focus({preventScroll:true})}
  }});
 });
}
function renderMissing({header,actions,area,id}){
 document.title='Monitor not found · Uptime';
 patch(header,`${backLink}<div class="monitor-title"><h1 id="monitor-detail-heading">Monitor not found</h1></div><p class="subtitle">This installation has no monitor at this address.</p>`);
 actions.replaceChildren();
 patch(area,`<section class="empty ui-empty monitor-missing"><p>This monitor may have been deleted, or the link may be incomplete.</p><a class="ui-button primary" id="missing-back" href="/app/monitors">Back to monitors</a></section>`);
}
// header: the page header's title block (.top > div); actions: .actions; area: #content-area. While it shows a monitor the
// console's header carries the page's header root, .monitor-page-header (public/monitor-page.css).
export function renderMonitorPage({header,actions,area,data,id,api,action,readUnavailable,lockControls,refreshDetail}){
 header.parentElement.classList.add('monitor-page-header');
 const m=data.monitors.find(m=>m.id===id);
 if(!m){renderMissing({header,actions,area,id});return}
 if(new URLSearchParams(location.search).get('view')==='report'){
  renderPeriodReport({header,actions,area,monitor:m,api,runners:data.runner.runners??[],monitoringOnly:data.access?.monitoringOnly});return;
 }
 const page=pageOf(m.id),previous=page.m;
 if(!page.ui||area.querySelector('#monitor-page')?.dataset.monitor!==m.id)page.ui=freshUi();
 Object.assign(page,{m,data,readUnavailable,api,action,lockControls,area,name:locationNamer(m.definition,data.runner.runners??[]),draw:()=>draw(page),refit:()=>refit(page),openFold:id=>openFold(page,id),deps:()=>deps(page)});
 document.title=`${m.definition.name} · Uptime`;
 patch(header,titleBlock(m,readUnavailable));
 header.monitorPage=page;
 if(firstMount(header))header.addEventListener('click',event=>{const link=event.target.closest('a.header-chip');if(link&&link.hash===location.hash){header.monitorPage.ui.hash=linkTarget();followLink(header.monitorPage)}});
 patch(actions,data.access?.monitoringOnly?'':actionButtons(m));
 if(!page.ui.started||refreshDetail){loadPage(page,previous);page.ui.started=true}
 draw(page);
 mountFolds(area,page.folds,page.ui.mounted,deps(page));
 if(data.access?.monitoringOnly)return;
 const d=m.definition,where=joinNames([...new Set((d.probes??[]).map(page.name))])||'your locations';
 actions.querySelector('#run-monitor').onclick=()=>action(async()=>{const queued=await api(`/api/monitors/${m.id}/run`,'POST',{});return await waitForCheck({api,id:m.id,slotId:queued.slotId,name:page.name})},{pending:`Checking from ${where}…`,success:outcome=>outcome??'Check queued. Its result will appear in Recent checks.'});
 if(!isFlow(d)&&!jobSettingsOnly(d))actions.querySelector('#edit').onclick=()=>{location.href='/app/monitors/'+encodeURIComponent(m.id)+'/edit'};
 actions.querySelector('#pause').onclick=()=>{if(!d.enabled&&Object.values(d.assignments??{}).some(a=>!(data.runner.runners??[]).some(r=>r.runnerId===a.runnerId&&!r.revokedAt))){location.href='/app/monitors/'+encodeURIComponent(m.id)+'/edit';return}return action(()=>api(`/api/monitors/${m.id}`,'PATCH',{...withoutWindows(d),enabled:!d.enabled}),{pending:d.enabled?'Pausing monitor…':'Authorizing and resuming…',success:d.enabled?'Monitor paused. Historical observations remain available.':'Monitor authorized and resumed. New scheduled results are required.'})};
}
