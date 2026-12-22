import {escape,humaneDuration} from './console-format.js';
import {renderJobRuns} from './report-jobs.js';

const PAGE_SIZE=50;
const unknownLocation=id=>id==='all'?'All locations':'Unavailable location';
const location=(id,name)=>id==='all'?'All locations':name(id);
const number=value=>Number.isFinite(value)?String(value):'Unknown';
const percent=value=>Number.isFinite(value)?`${value}%`:'Unknown';
const ms=value=>Number.isFinite(value)?`${value.toLocaleString('en-US',{maximumFractionDigits:3})} ms`:'Unknown';
const span=value=>Number.isFinite(value)?`${value<0?'−':''}${humaneDuration(Math.abs(value))}`:'Unknown';
const facts=entries=>`<dl class="report-facts">${entries.map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`;
const at=(value,zone)=>`<time datetime="${escape(new Date(value).toISOString())}">${escape(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(value))}</time>`;
const paging=(kind,page,total)=>{
 const pages=Math.max(1,Math.ceil(total/PAGE_SIZE)),start=total?page*PAGE_SIZE+1:0,end=Math.min(total,(page+1)*PAGE_SIZE);
 return `<div class="report-pagination"><p role="status">Showing ${start}–${end} of ${total} · Page ${page+1} of ${pages}</p><div><button type="button" id="report-${kind}-prev" data-report-action="${kind}-prev" ${page===0?'disabled':''} aria-label="Previous ${kind==='series'?'response-time':'incident'} page">Previous</button> <button type="button" id="report-${kind}-next" data-report-action="${kind}-next" ${page+1>=pages?'disabled':''} aria-label="Next ${kind==='series'?'response-time':'incident'} page">Next</button></div></div>`;
};

function chart(report,points,page,name){
 if(!points.length)return '';
 const raw=report.latency.bucket==='raw',metric=raw?'meanMs':'p95Ms';
 const top=Math.max(1,...points.map(point=>point[metric])),from=points[0].at,to=points.at(-1).at;
 const x=value=>48+(value-from)/Math.max(1,to-from)*520,y=value=>180-value/top*152;
 const marks=points.map(point=>`<circle cx="${x(point.at)}" cy="${y(point[metric])}" r="3"><title>${escape(new Intl.DateTimeFormat('en-US',{timeZone:report.period.timeZone,dateStyle:'medium',timeStyle:'long'}).format(point.at))} · ${escape(location(point.location,name))} · ${escape(raw?'Response time':'p95')}: ${escape(ms(point[metric]))}</title></circle>`).join('');
 return `<figure class="report-chart"><svg viewBox="0 0 600 230" role="img" aria-labelledby="report-chart-title report-chart-description"><title id="report-chart-title">${raw?'Raw response times':'Bucket p95 response times'} · page ${page+1}</title><desc id="report-chart-description">Each dot is one ${raw?'sample':'bucket'} on this page. Horizontal axis: time in ${escape(report.period.timeZone)}. Vertical axis: milliseconds, from zero to ${escape(number(top))}. All plotted values and remaining pages are available in the table below. Dots are not connected across missing evidence.</desc><path class="report-chart-axis" d="M48 24V180H568"/><text x="44" y="18">${escape(number(top))} ms</text><text x="18" y="184">0</text><g class="report-chart-points">${marks}</g><text x="48" y="210">Earlier</text><text x="568" y="210" text-anchor="end">Later</text></svg><figcaption>${raw?'Response time per sample':'p95 per bucket'} for the ${points.length} rows on this page. Missing evidence has no plotted value. Use Previous and Next to inspect every point.</figcaption></figure>`;
}

export function renderSeries(report,page=0,name=unknownLocation){
 const {latency,period}=report,points=latency.series.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE);
 const cell=(label,value)=>`<td data-label="${escape(label)}">${value}</td>`;
 const rows=points.map(point=>`<tr>${cell('Time',`${at(point.at,period.timeZone)}${point.to!==point.at?`<br>to ${at(point.to,period.timeZone)}`:''}`)}${cell('Location',escape(location(point.location,name)))}${cell('Samples',escape(point.count))}${cell('Minimum / maximum',`${escape(ms(point.minMs))}<br>${escape(ms(point.maxMs))}`)}${cell('Mean',escape(ms(point.meanMs)))}${cell('p50 / p95 / p99',[point.p50Ms,point.p95Ms,point.p99Ms].map(value=>escape(ms(value))).join('<br>'))}</tr>`).join('');
 return `<h4 id="report-series-heading">${latency.bucket==='raw'?'Raw samples':'Response-time buckets'}</h4><p>Resolution: ${escape(latency.bucket)}. Bucket boundaries align to ${escape(latency.bucketAlignment)}; labels use ${escape(period.timeZone)}. No interpolation or zero-filled missing samples.</p>${paging('series',page,latency.series.length)}${chart(report,points,page,name)}${points.length?`<div class="report-table-wrap"><table class="ui-table ui-table--stack ui-table--stack-md"><caption class="ui-visually-hidden">Response times on page ${page+1}; times in ${escape(period.timeZone)}</caption><thead><tr>${['Time','Location','Samples','Minimum / maximum','Mean','p50 / p95 / p99'].map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`:'<p>No eligible response-time samples in this period and location. Response time is Unknown.</p>'}`;
}

const outcomes={pass:'Passed',target_failure:'Failed',runner_error:'Could not run'};
function evidence(event,name){
 return `<p>${escape(event.explanation)}</p><ul>${event.probes.map(probe=>{
  const recorded=event.incidentContext?.failedLocations.find(row=>row.probe===probe.name)?.name;
  const place=recorded&&recorded!==probe.name?recorded:name(probe.name);
  return `<li>${escape(place)}: ${escape(outcomes[probe.outcome]??'Unknown result')} · ${escape(probe.reason)}</li>`;
 }).join('')}</ul>`;
}
export function renderIncidents(report,page=0,name=unknownLocation){
 const incidents=report.incidents.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE),zone=report.period.timeZone;
 return `<h3>Incidents in this period</h3><p>${report.rootCauseFilter?`Filtered by root-cause category. Availability and SLA above retain the complete scheduled denominator. `:''}</p>${report.rootCauseGroups?.length?`<ul>${report.rootCauseGroups.map(group=>`<li>${escape(group.categoryLabel)}: ${group.count} incident${group.count===1?'':'s'} · ${escape(span(group.durationInPeriodMs))}</li>`).join('')}</ul>`:''}<p>${escape(report.incidentSummary.count)} confirmed incidents overlap this period, including any opened earlier. Overlap duration: ${escape(span(report.incidentSummary.durationInPeriodMs))}. This uses the period report, independently of the latest 100 incidents above.</p>${paging('incidents',page,report.incidents.length)}${incidents.length?incidents.map(incident=>`<article class="report-incident"><p>Root cause: ${escape(incident.rootCause?.categoryLabel??'Not categorized')}${incident.rootCause?.text?' — '+escape(incident.rootCause.text):''}</p><h4>${incident.ongoingAtEnd?'Ongoing at period end':incident.closure?'Closed by a pause in period, not recovered':'Recovered in period'}${incident.imported?' · imported history':''}</h4><dl class="report-facts"><div><dt>Started</dt><dd>${at(incident.startedAt,zone)}</dd></div><div><dt>Ended</dt><dd>${incident.endedAt===null?'Still open at snapshot':at(incident.endedAt,zone)}</dd></div><div><dt>Duration in period</dt><dd>${escape(span(incident.durationInPeriodMs))}</dd></div></dl><details><summary>Incident evidence</summary><p>Times mark scheduled confirmation; manual checks do not open or close incidents.</p><h4>Failure confirmed</h4>${evidence(incident.trigger,name)}${incident.recovery?`<h4>Recovery confirmed</h4>${evidence(incident.recovery,name)}`:''}</details></article>`).join(''):'<p>No confirmed incidents overlap this period. This alone does not establish Healthy time; review coverage above.</p>'}`;
}

function renderSlow(slow,zone){
 return `<section aria-labelledby="report-slow-heading"><h3 id="report-slow-heading">Slow-response time</h3><p>${escape(slow.policy)}</p><dl class="report-facts"><div><dt>Confirmed Slow time</dt><dd id="report-slow-time">${escape(span(slow.slowMs))}</dd></div><div><dt>Slow episodes overlapping this period</dt><dd>${escape(slow.episodes.length)}</dd></div></dl><p>Slow time is separate from not-passing time and does not reduce uptime or the SLA result.</p>${slow.episodes.length?`<details><summary>Slow episodes in this period</summary>${slow.episodes.map(episode=>`<article class="report-incident"><h4>${episode.endedAt===null?'Still open at period end':'Recovered in period'}${episode.imported?' · imported history':''}</h4><dl class="report-facts"><div><dt>Slow confirmed</dt><dd>${at(episode.startedAt,zone)}</dd></div><div><dt>Recovery confirmed</dt><dd>${episode.endedAt===null?'No confirmed recovery before period end':at(episode.endedAt,zone)}</dd></div><div><dt>Slow time in period</dt><dd>${escape(span(episode.durationInPeriodMs))}</dd></div></dl><p>${escape(episode.explanation)}</p></article>`).join('')}</details>`:'<p>No confirmed Slow episodes overlap this period. This alone does not establish Healthy time; review evidence coverage.</p>'}</section>`;
}

function pingdomHistory(report){
 const history=report.sourceHistory,source=history?.segments.find(s=>s.source==='Pingdom');
 if(!source)return '';
 const intervals=history.pingdomIntervals;
 return `<section aria-labelledby="pingdom-history"><h3 id="pingdom-history">Pingdom history</h3>
 ${facts([['Uptime',percent(source.uptimePercent)],['Observed time',span(source.denominatorMs)],['Downtime',span(source.notPassingMs)]])}
 <details><summary>${number(intervals.length)} source intervals</summary><table class="report-pingdom-intervals"><thead><tr><th>Status</th><th>From</th><th>To</th></tr></thead>
 <tbody>${intervals.map(row=>`<tr><td>${escape(row.status)}</td><td>${at(row.from,report.period.timeZone)}</td><td>${at(row.to,report.period.timeZone)}</td></tr>`).join('')}</tbody></table></details></section>`;
}

export function renderReport(report,name=unknownLocation){
 const {period,availability:a,latency,sla}=report;
 const slaMarkup=sla?`<h3>SLA</h3>${facts([['Target',percent(sla.targetPercent)],['Observed result',sla.met===null?'Unknown — no observed scheduled time':sla.met?'Met':'Not met'],['Actual uptime',percent(sla.actualPercent)],['SLA denominator',span(sla.denominatorMs)],['Allowed not-passing time',span(sla.allowedNotPassingMs)],['Remaining error budget',span(sla.remainingBudgetMs)]])}`:'';
 return `<div class="report-snapshot"><h2>${escape(report.monitor.name)} · generated snapshot</h2><p>Generated ${at(report.generatedAt,period.timeZone)}. Monitor revision ${escape(report.monitor.revision)}.</p><p>${at(period.from,period.timeZone)} (inclusive) to ${at(period.to,period.timeZone)} (exclusive). Zone: ${escape(period.timeZone)}.</p><div class="report-downloads"><button type="button" id="report-json" data-report-action="json">Download JSON snapshot</button><button type="button" id="report-csv" data-report-action="csv">Download CSV for this range</button><button type="button" id="report-pdf" data-report-action="pdf">Download PDF for this range</button></div>
 ${report.flowProfiles?.length?`<section aria-labelledby="report-browser-profiles"><h3 id="report-browser-profiles">Browser and device revisions</h3><p>Each profile has separate evidence below. Whole-period figures combine revisions; a pass does not establish another browser or device passed.</p>${report.flowProfiles.map(segment=>`<article><h4>${escape(segment.profile.browser)} · ${escape(segment.profile.device)} ${segment.profile.viewport.width} × ${segment.profile.viewport.height} · revision ${segment.revision}</h4><p>${at(segment.from,period.timeZone)} to ${at(segment.to,period.timeZone)}</p>${facts([['Uptime',percent(segment.availability.uptimePercent)],['Observed denominator',span(segment.availability.observedMs)],['Not passing',span(segment.availability.notPassingMs)],['Unknown',span(segment.availability.unknownMs)],['Latency samples',number(segment.latency.statistics.count)],['p95',ms(segment.latency.statistics.p95Ms)]])}</article>`).join('')}</section>`:''}
 <h3>Availability and coverage</h3><p>${escape(report.denominatorPolicy)}</p>${facts([['Uptime',percent(a.uptimePercent)],['Healthy time',span(a.upMs)],['Not-passing time',span(a.notPassingMs)],['Observed denominator',span(a.observedMs)],['Unknown time',span(a.unknownMs)],['Paused time',span(a.pausedMs)],['Maintenance time',span(a.maintenanceMs)],['Entire period',span(a.windowMs)]])}<p>Uptime = Healthy ÷ observed scheduled time. Observed = Healthy + not passing. Entire period = observed + Unknown + paused + maintenance. Missing evidence never counts as Healthy.</p>${slaMarkup}
 ${pingdomHistory(report)}${renderSlow(report.slow,period.timeZone)}<div id="report-job-runs">${renderJobRuns(report)}</div><h3>Response times</h3><p>Location: ${escape(location(latency.location,name))}. Percentiles use ${escape(latency.percentileMethod)} over all ${escape(latency.statistics.count)} eligible samples in the range; they are not averages of bucket percentiles.</p><p>${escape(latency.samplePolicy)}</p>${facts([['Sample count',number(latency.statistics.count)],['Minimum',ms(latency.statistics.minMs)],['Mean',ms(latency.statistics.meanMs)],['p50',ms(latency.statistics.p50Ms)],['p95',ms(latency.statistics.p95Ms)],['p99',ms(latency.statistics.p99Ms)],['Maximum',ms(latency.statistics.maxMs)]])}<div id="report-series">${renderSeries(report,0,name)}</div><div id="report-period-incidents">${renderIncidents(report,0,name)}</div></div>`;
}
