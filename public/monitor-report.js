import {escape} from './console-format.js';
import {firstMount,patch} from './dom-patch.js';
import {renderReport,renderSeries,renderIncidents,peakPage} from './report-render.js';
import {renderJobRuns} from './report-jobs.js';
import {installationZone,zoneChoices} from './installation-zone.js';
import {locationNamer} from './monitor-rules.js';
const options=values=>values.map(([value,label])=>`<option value="${escape(value)}">${escape(label)}</option>`).join('');
const periods=[['24h','Last 24 hours'],['7d','Last 7 days'],['30d','Last 30 days'],['90d','Last 90 days'],['mtd','Month to date'],['qtd','Quarter to date'],['ytd','Year to date'],['last-month','Last month'],['custom','Custom range']];

// The monitor keeps only the short entry control. Detailed filters and the
// generated snapshot belong to a full-width view of its authenticated document.
export const reportControl=monitor=>`<form id="monitor-report-control" class="report-control" data-owned="${escape(monitor.id)}"><p>Compare response times by location and find the slowest passing check in a period report.</p><label for="report-period">Period<select id="report-period" name="period">${options(periods)}</select></label><button id="report-generate" class="primary" type="submit">Generate report</button></form>`;
export function mountReportControl(area,monitor){
 const form=area.querySelector('#monitor-report-control');if(!firstMount(form))return;
 form.elements.period.addEventListener('change',()=>{
  form.querySelector('button').textContent=form.elements.period.value==='custom'?'Choose dates':'Generate report';
 });
 form.addEventListener('submit',event=>{
  event.preventDefault();
  const params=new URLSearchParams({view:'report',period:form.elements.period.value});
  location.assign(`/app/monitors/${encodeURIComponent(monitor.id)}?${params}`);
 });
}

export function renderPeriodReport({header,actions,area,monitor,api,runners,monitoringOnly=false}){
 const back=`/app/monitors/${encodeURIComponent(monitor.id)}#reports`;
 document.title=`Period report · ${monitor.definition.name} · Uptime`;
 patch(header,`<a class="back-link ui-link" id="report-back" href="${back}">Back to monitor</a><h1>Period report</h1><p class="subtitle">${escape(monitor.definition.name)}</p>`);
 actions.replaceChildren();
 patch(area,`<div class="period-report-view">${reportPanel(monitor)}</div>`);
 mountReportPanel(area,monitor,api,runners,{generate:true,monitoringOnly});
}

function formMarkup(monitor,probeName){
 const locations=['all',...new Set(monitor.definition.probes??[])];
 return `<details class="report-options"><summary id="report-heading">Change period or filters</summary><p>A fixed snapshot of scheduled checks. <a href="/docs/monitors#period-reports-and-v1-reads">How to read and export a report</a></p>
 <form id="monitor-report-form" class="report-form">
 <label for="report-period">Period<select id="report-period" name="period">${options(periods)}</select></label>
 <label for="report-zone">Time zone<input id="report-zone" name="timeZone" list="report-zones" value="${escape(installationZone())}" required aria-describedby="report-zone-help"><datalist id="report-zones">${options(zoneChoices().map(zone=>[zone,zone]))}</datalist></label>
 <p id="report-zone-help" class="report-help">Last 7 days spans 168 hours ending now. For a calendar week, choose Custom range and enter dates seven days apart in this zone.</p>
 <div id="report-custom-range" class="report-custom-range" hidden>
 <label for="report-from">From (inclusive)<input id="report-from" name="from" type="text" placeholder="2026-10-01T00:00" required disabled aria-describedby="report-range-help"></label>
 <label for="report-to">To (exclusive)<input id="report-to" name="to" type="text" placeholder="2026-10-08T00:00" required disabled aria-describedby="report-range-help"></label>
 <p id="report-range-help" class="report-help">Enter a date (2026-10-01) for local midnight or include a time (2026-10-01T09:17). End at the following midnight to include a whole day. For a repeated or skipped time, specify a UTC offset, as in 2026-11-01T01:30-05:00 for the first 1:30 AM in Chicago.</p></div>
 <label for="report-location">Response-time location<select id="report-location" name="location">${options(locations.map(id=>[id,id==='all'?'All locations':probeName(id)]))}</select></label>
 <label for="report-bucket">Response-time resolution<select id="report-bucket" name="bucket">${options([['5m','5 minutes'],['raw','Raw samples'],['1m','1 minute'],['1h','1 hour'],['1d','1 day']])}</select></label>
 <label for="report-root-cause">Incident root-cause category<select id="report-root-cause" name="rootCause"><option value="">All categories</option></select></label>
 <label for="report-use-sla" class="report-sla-toggle"><input id="report-use-sla" type="checkbox">Include an SLA target</label>
 <label for="report-sla" id="report-sla-label" hidden>SLA target (%)<input id="report-sla" name="sla" type="number" min="0.000001" max="100" step="any" value="99.9" required disabled></label>
 <p class="report-help">The filter follows the probe ID across location changes and affects response times only. For more than 10,000 points, choose a shorter range or a coarser resolution.</p>
 <button id="report-generate" class="primary" type="submit">Generate report</button></form></details>
 <p id="report-status" role="status" aria-live="polite"></p><p id="report-error" role="alert" hidden></p>
 <div id="report-results"></div>`;
}

// Console refreshes keep the form, snapshot, pagination and focus.
export const reportPanel=monitor=>`<section class="ui-card panel period-report" id="monitor-report" aria-labelledby="report-heading" data-owned="${escape(monitor.id)}"></section>`;

function saveBlob(blob,name){
 const url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

function focusReportPage(results,action){
 const requested=results.querySelector(`#report-${action}`);
 (requested?.disabled?requested.parentElement.querySelector('button:not(:disabled)'):requested)?.focus({preventScroll:true});
}

async function bindReport(panel,monitor,api,probeName,monitoringOnly,initial){
 let snapshot=null,applied=null,seriesPage=0,incidentPage=0,jobsPage=0;
 const form=panel.querySelector('form'),results=panel.querySelector('#report-results');
 const filters=panel.querySelector('.report-options'),generate=panel.querySelector('#report-generate');
 const status=panel.querySelector('#report-status'),error=panel.querySelector('#report-error');
 const endpoint=`/api/v1/monitors/${encodeURIComponent(monitor.id)}/report`;
 const showError=problem=>{error.textContent=problem instanceof Error?problem.message:String(problem);error.hidden=false};
 const field=name=>form.elements.namedItem(name);
 const addLocation=id=>{
  if(!Array.from(field('location').options).some(option=>option.value===id))field('location').add(new Option(probeName(id),id));
 };
 const categories=!monitoringOnly&&api('/api/incident-settings').then(settings=>{
  for(const category of settings.categories)field('rootCause').add(new Option(category.label,category.id));
 },showError);
 const resetError=()=>{error.hidden=true;error.textContent=''};
 function syncRange(){
  const custom=field('period').value==='custom';panel.querySelector('#report-custom-range').hidden=!custom;
  for(const name of ['from','to'])field(name).disabled=!custom;
 }
 field('period').addEventListener('change',syncRange);
 const useSla=panel.querySelector('#report-use-sla');
 function syncSla(){
  panel.querySelector('#report-sla-label').hidden=!useSla.checked;field('sla').disabled=!useSla.checked;
 }
 useSla.addEventListener('change',syncSla);
 const query=()=>{
  const params=new URLSearchParams(new FormData(form));
  if(!params.get('rootCause'))params.delete('rootCause');
  return params.toString();
 };
 function feedback(message,previous=false){
  const text=message+(previous&&snapshot?' Results and downloads still use the previous snapshot’s dates and filters.':'');
  if(status.textContent!==text)status.textContent=text;
  for(const button of results.querySelectorAll('.report-downloads button')){
   const label=previous?button.dataset.previous:button.dataset.current;
   if(button.textContent!==label)button.textContent=label;
  }
 }
 function showDraft(){
  if(query()!==applied)feedback('Dates or filters changed. Generate again to apply them.',true);
  else if(error.hidden)feedback('Report generated.');
  else feedback('No new report generated.',true);
 }
 const draftChanged=()=>{if(snapshot&&!generate.disabled)showDraft()};
 form.addEventListener('input',draftChanged);
 form.addEventListener('change',draftChanged);
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(generate.disabled)return;
  if([...form.querySelectorAll('select')].some(select=>select.selectedIndex<0)){
   filters.open=true;status.textContent='A saved report filter is unavailable. Review the filters and generate again.';
   return;
  }
  resetError();generate.disabled=true;
  const submitted=query();
  // Keep the draft visible if someone edits it while the previous range loads.
  const keepNewerEdits=()=>{
   if(submitted===query())return false;
   filters.open=true;showDraft();
   return true;
  };
  feedback('Generating report…',true);
  try{
   const report=await api(`${endpoint}?${submitted}&checks=1`);
   if(!panel.isConnected||keepNewerEdits())return;
   const label=(name,value)=>Array.from(field(name).options).find(option=>option.value===value).label;
   const markup=renderReport(report,label('bucket',report.latency.bucket),label('rootCause',report.rootCauseFilter??''));
   const focus=location.hash==='#report-response-times'?'#report-response-times':'#report-title';
   // Back and reload should request the last successful selection, never a draft.
   history.replaceState(history.state,'',`?view=report&${submitted}`);
   snapshot=report;applied=submitted;seriesPage=0;incidentPage=0;jobsPage=0;results.innerHTML=markup;
   for(const id of report.latency.availableLocations)addLocation(id);
   feedback('Report generated.');
   filters.open=false;
   const heading=results.querySelector(focus);heading.tabIndex=-1;heading.focus();
  }catch(problem){
   if(keepNewerEdits())return;
   filters.open=true;
   feedback(snapshot?'No new report generated.':'No report generated.',true);showError(problem);
  }
  finally{generate.disabled=false}
 });
 results.addEventListener('click',async event=>{
  const button=event.target.closest('button[data-report-action]');if(!button||!snapshot)return;
  const action=button.dataset.reportAction;
  if(action==='series-prev'||action==='series-next'||action==='series-peak'){
   seriesPage=action==='series-peak'?peakPage(snapshot.latency):seriesPage+(action==='series-next'?1:-1);
   results.querySelector('#report-series').innerHTML=renderSeries(snapshot,seriesPage);
   if(action==='series-peak')results.querySelector('#report-peak-row').focus();
   else focusReportPage(results,action);
   return;
  }
  if(action==='incidents-prev'||action==='incidents-next'){
   incidentPage+=action==='incidents-next'?1:-1;results.querySelector('#report-period-incidents').innerHTML=renderIncidents(snapshot,incidentPage);
   focusReportPage(results,action);return;
  }
  if(action==='jobs-prev'||action==='jobs-next'){
   jobsPage+=action==='jobs-next'?1:-1;results.querySelector('#report-job-runs').innerHTML=renderJobRuns(snapshot,jobsPage);
   focusReportPage(results,action);return;
  }
  const downloadError=results.querySelector('#report-download-error');
  const downloadNote=results.querySelector('#report-download-note');
  downloadError.textContent='';downloadNote.textContent='';button.disabled=true;
  try{
   // The snapshot's own name, built as reportFilename builds the server's for CSV and PDF.
   if(action==='json')saveBlob(new Blob([JSON.stringify(snapshot,null,2)+'\n'],{type:'application/json'}),
    `uptime-report-${snapshot.period.from}-${snapshot.period.to}-${encodeURIComponent(snapshot.monitor.id)}-r${snapshot.monitor.revision}-${snapshot.latency.bucket}.json`);
   if(action==='csv'||action==='pdf'){
    const {period,latency}=snapshot;
    const params=new URLSearchParams({period:'custom',from:String(period.from),to:String(period.to),timeZone:period.timeZone,bucket:latency.bucket,location:latency.location,format:action,checks:'1'});
    if(snapshot.rootCauseFilter)params.set('rootCause',snapshot.rootCauseFilter);
    if(period.slaTargetPercent!==null)params.set('sla',String(period.slaTargetPercent));
    const response=await fetch(`${endpoint}?${params}`,{headers:{Accept:action==='pdf'?'application/pdf':'text/csv'},signal:AbortSignal.timeout(30000)});
    if(!response.ok){const problem=await response.json();throw Error(problem.error??`Download failed (${response.status})`)}
    const blob=await response.blob();
    // A slow export must not arrive under a different report's heading.
    if(button.isConnected){
     const [filename,revision]=/uptime-report-[^"]+-r(\d+)-[^"-]+/.exec(response.headers.get('content-disposition'));
     saveBlob(blob,filename);
     if(revision!==String(snapshot.monitor.revision))downloadNote.textContent=`This monitor was edited after this report was generated. The ${action.toUpperCase()} has its current title and revision ${revision}. This page and its JSON keep the title and revision ${snapshot.monitor.revision}. The monitor ID is the same in all of them.`;
    }
    else if(panel.isConnected)results.querySelector('#report-download-error').textContent='The report changed. The previous download was canceled.';
   }
  }catch(problem){downloadError.textContent=problem.message}finally{button.disabled=false}
 });

 if(!initial)return;
 // A saved category needs its options before the one automatic submission.
 if(initial.get('rootCause')){
  filters.hidden=true;status.textContent='Loading report filters…';
  await categories;
  if(!panel.isConnected)return;
  filters.hidden=false;
 }
 // A saved report or a bucket can name a probe retired since the check.
 // Its recorded assignment comes from the report, never today's location.
 const savedLocation=initial.get('location');
 if(/^local-[abc]$/.test(savedLocation))addLocation(savedLocation);
 for(const name of ['period','timeZone','from','to','location','bucket','rootCause','sla']){
  if(initial.has(name))field(name).value=initial.get(name);
 }
 useSla.checked=initial.has('sla');syncRange();syncSla();
 if(!form.checkValidity()){
  status.textContent='';filters.open=true;form.querySelector(':invalid')?.focus();
  return;
 }
 form.requestSubmit();
}

export function mountReportPanel(area,monitor,api,runners,{generate=false,monitoringOnly=false}={}){
 if(!document.querySelector('link[data-period-report]')){
  const css=document.createElement('link');css.rel='stylesheet';css.href='/report.css';css.dataset.periodReport='';document.head.append(css);
 }
 const panel=area.querySelector('#monitor-report');if(!firstMount(panel))return;
 const current=locationNamer(monitor.definition,runners);
 const probeName=id=>monitor.definition.probes?.includes(id)?`${id} (now ${current(id)})`:id;
 panel.innerHTML=formMarkup(monitor,probeName);
 bindReport(panel,monitor,api,probeName,monitoringOnly,generate?new URLSearchParams(location.search):null);
}
