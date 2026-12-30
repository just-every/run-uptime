import {escape} from './console-format.js';
import {renderJobRuns} from './report-jobs.js';

const PAGE_SIZE=50;
const probeName=id=>id.replace(/^local-([a-z])$/,(_,letter)=>`Probe ${letter.toUpperCase()}`);
function location({location:id,locationLabel},showId=true){
 if(id==='all')return 'All locations';
 if(!showId)return locationLabel||probeName(id);
 return locationLabel?`Probe ${id} (${locationLabel})`:`Probe ${id}`;
}
const number=value=>Number.isFinite(value)?String(value):'Unknown';
const percent=value=>Number.isFinite(value)?`${value}%`:'Unknown';
const milliseconds=new Intl.NumberFormat('en-US',{maximumSignificantDigits:17});
const ms=value=>Number.isFinite(value)?`${milliseconds.format(value)} ms`:'Unknown';
// The coverage rows must add up, even when a completion falls between seconds.
// Leave fractional millisecond SLA budgets in the units used by the snapshot.
function span(value){
 if(!Number.isFinite(value))return 'Unknown';
 const sign=value<0?'−':'',parts=[];
 let rest=Math.abs(value);
 if(!Number.isInteger(rest)||(rest>0&&rest<1000))return sign+ms(rest);
 for(const [unit,size] of [['d',86400000],['h',3600000],['min',60000]]){
  if(rest<size||(unit==='d'&&rest<2*size))continue;
  parts.push(`${Math.floor(rest/size)}\u00a0${unit}`);rest%=size;
 }
 if(rest||!parts.length)parts.push(`${rest/1000}\u00a0s`);
 return sign+parts.join(' ');
}
const facts=entries=>`<dl class="report-facts">${entries.map(([label,value])=>`<div><dt>${escape(label)}</dt><dd>${escape(value)}</dd></div>`).join('')}</dl>`;
const localTime=(value,zone)=>new Intl.DateTimeFormat('en-US',{
 timeZone:zone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',
 second:'2-digit',fractionalSecondDigits:value%1000?3:undefined,timeZoneName:'short',
}).format(value);
const at=(value,zone)=>`<time datetime="${escape(new Date(value).toISOString())}">${escape(localTime(value,zone))}</time>`;
const paging=(kind,page,total)=>{
 const pages=Math.max(1,Math.ceil(total/PAGE_SIZE)),start=total?page*PAGE_SIZE+1:0,end=Math.min(total,(page+1)*PAGE_SIZE);
 return `<div class="report-pagination"><p role="status">Showing ${start}–${end} of ${total} · Page ${page+1} of ${pages}</p><div><button type="button" id="report-${kind}-prev" data-report-action="${kind}-prev" ${page===0?'disabled':''} aria-label="Previous ${kind==='series'?'response-time':'incident'} page">Previous</button> <button type="button" id="report-${kind}-next" data-report-action="${kind}-next" ${page+1>=pages?'disabled':''} aria-label="Next ${kind==='series'?'response-time':'incident'} page">Next</button></div></div>`;
};

const bucketLabel=point=>`UTC bucket ${new Date(point.at).toISOString().slice(0,16).replace('T',' ')}`;
const sampleCount=count=>`${count} sample${count===1?'':'s'}`;

function resultLabel(check){
 if(!check?.outcome)return 'Result unavailable';
 const result=check.outcome==='pass'?'Passed':check.timeoutRecorded?'Timed out':'Failed';
 return Number.isInteger(check.status)?`${result} · HTTP ${check.status}`:result;
}
function counts({passed,failed,timeouts,unknown}){
 return `${passed} passed · ${failed} failed`+(timeouts?` (${timeouts} timeout${timeouts===1?'':'s'})`:'')+(unknown?` · ${unknown} unavailable`:'');
}
function peakLabel(peak,zone){
 const name=probeName(peak.location)+(peak.locationLabel?` (${peak.locationLabel})`:'');
 return `${ms(peak.durationMs)} · ${name} · ${localTime(peak.at,zone)}`;
}
const checkId=check=>`<details class="report-check-id"><summary>Check ID</summary><code>${escape(check.slotId)}</code></details>`;
function containsPeak(point,peak){
 if(!peak)return false;
 const check=point.check??point.results?.slowestPass;
 return check?.slotId===peak.slotId&&(check.location??point.location)===peak.location;
}
export function peakPage(latency){
 const index=latency.series.findIndex(point=>containsPeak(point,latency.results.slowestPass));
 return Math.floor(index/PAGE_SIZE);
}
function resultSummary({statistics,results},zone){
 if(!results||!statistics.count)return '';
 const peak=results.slowestPass;
 return `<dl class="report-facts report-outcomes"><div><dt>Final results</dt><dd>${escape(counts(results))}</dd></div>
 <div><dt>Slowest pass</dt><dd>${peak?`${escape(peakLabel(peak,zone))}<br>Revision ${escape(peak.revision)}${checkId(peak)}
 <button type="button" data-report-action="series-peak">Show in table</button>`:'No recorded pass'}</dd></div></dl>`;
}
// Fix the requested intersection, even when the original period was rolling.
// Keep the same monitor, probe, zone, incident filter and SLA for the new read.
function rawLink(report,point){
 const {period,latency}=report;
 const params=new URLSearchParams({view:'report',period:'custom',from:new Date(point.from).toISOString(),to:new Date(point.to).toISOString(),
  timeZone:period.timeZone,bucket:'raw',location:latency.location});
 if(report.rootCauseFilter)params.set('rootCause',report.rootCauseFilter);
 if(period.slaTargetPercent!==null)params.set('sla',String(period.slaTargetPercent));
 return `<a class="ui-link" href="?${escape(params)}#report-response-times">View raw samples<span class="ui-visually-hidden"> from ${escape(localTime(point.from,period.timeZone))}</span></a>`;
}

function chart(report,points,page){
 if(!points.length)return '';
 const {period,latency}=report,zone=period.timeZone,raw=latency.bucket==='raw',metric=raw?'meanMs':'p95Ms';
 // Leave unsampled time at either end visible. Keep the vertical scale across pages.
 const from=page===0?period.from:points[0].from;
 const to=(page+1)*PAGE_SIZE>=latency.series.length?period.to:points.at(-1).to;
 const top=Math.max(1,latency.results?.slowestPass?.durationMs??0,...latency.series.map(point=>point[metric]));
 const x=value=>48+(value-from)/Math.max(1,to-from)*520;
 const y=value=>180-value/top*152;
 const marks=points.map(point=>{
  const start=x(point.from),end=x(point.to),height=y(point[metric]);
  const when=raw?localTime(point.at,zone):`${localTime(point.from,zone)} to ${localTime(point.to,zone)} (exclusive) · ${bucketLabel(point)}`;
  const label=`${when} · ${location(point,latency.location!=='all')} · ${sampleCount(point.count)} · ${raw?resultLabel(point.check):'p95'} ${ms(point[metric])}`;
  if(raw&&point.check?.outcome!=='pass')return `<rect x="${start-3}" y="${height-3}" width="6" height="6" class="report-nonpass"><title>${escape(label)}</title></rect>`;
  const interval=raw?'':`<line x1="${start}" x2="${end}" y1="${height}" y2="${height}"><title>${escape(label)}</title></line>`;
  const peak=point.results?.slowestPass;
  const diamond=peak?`<path class="report-peak" transform="translate(${x(peak.at)} ${y(peak.durationMs)})" d="M0 -5L5 0L0 5L-5 0Z"><title>Slowest pass · ${escape(peakLabel(peak,zone))}</title></path>`:'';
  return `${interval}<circle cx="${(start+end)/2}" cy="${height}" r="3"><title>${escape(label)}</title></circle>${diamond}`;
 }).join('');
 const title=`${report.monitor.name} · ${raw?'Raw response times':'p95 and slowest pass per '+latency.bucket+' bucket'} · ${location(latency)}`;
 const count=points.reduce((sum,point)=>sum+point.count,0);
 const guide=raw?'Dots mark passes. Squares mark failed or unavailable results.':'The bar spans the included interval. The center dot shows its p95. A diamond marks the slowest pass at its completion time. There may be gaps within the interval.';
 return `<figure class="report-chart">
 <figcaption><strong>${escape(title)}</strong> · Page ${page+1} of ${Math.ceil(latency.series.length/PAGE_SIZE)} · ${escape(sampleCount(count))} · ${escape(zone)}<br>${guide} The table gives the exact times and values.</figcaption>
 <svg viewBox="0 0 600 190" role="img" aria-labelledby="report-chart-title report-chart-description">
 <title id="report-chart-title">${escape(title)} · page ${page+1}</title>
 <desc id="report-chart-description">Time from ${escape(localTime(from,zone))} to ${escape(localTime(to,zone))}. Response times run from zero to ${escape(ms(top))}. ${guide}</desc>
 <path class="report-chart-axis" d="M48 24V180H568"/><text x="44" y="18">${escape(ms(top))}</text><text x="18" y="184">0</text><g class="report-chart-points">${marks}</g></svg>
 <div class="report-chart-range">${at(from,zone)}${at(to,zone)}</div></figure>`;
}

export function renderSeries(report,page=0){
 const {latency,period}=report,raw=latency.bucket==='raw',zone=period.timeZone;
 // 'at' is a stable UTC grouping key. Only the intersection with the requested
 // period describes the samples. A raw point is already a completion instant.
 const points=latency.series.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE).map(point=>({
  ...point,from:raw?point.at:Math.max(period.from,point.at),to:raw?point.at:Math.min(period.to,point.to),
 }));
 const headers=raw?['Completed','Location','Response time','Result','Check']:['Time','Location','Samples','Minimum / maximum','Mean','p50 / p95 / p99','Slowest pass'];
 const rows=points.map(point=>{
  const place=escape(location(point,latency.location!=='all')),check=point.check,peak=point.results?.slowestPass;
  const cells=raw?[
   at(point.at,zone),place,escape(ms(point.meanMs)),escape(resultLabel(check)),
   check?`${escape(probeName(point.location))} · Revision ${escape(check.revision)}${Number.isInteger(check.attempt)?' · Attempt '+(check.attempt+1):''}${checkId(check)}`:'Unavailable',
  ]:[
   `${at(point.from,zone)}<br>to ${at(point.to,zone)}<small>${escape(bucketLabel(point))}</small>${rawLink(report,point)}`,place,escape(point.count),
   `${escape(ms(point.minMs))}<br>${escape(ms(point.maxMs))}`,escape(ms(point.meanMs)),
   [point.p50Ms,point.p95Ms,point.p99Ms].map(value=>escape(ms(value))).join('<br>'),
   `${peak?escape(peakLabel(peak,zone)):'No recorded pass'}${point.results?`<small>${escape(counts(point.results))}</small>`:''}`,
  ];
  const target=containsPeak(point,latency.results?.slowestPass)?' id="report-peak-row" tabindex="-1"':'';
  return `<tr${target}>${cells.map((value,i)=>`<td data-label="${headers[i]}">${value}</td>`).join('')}</tr>`;
 }).join('');
 const description=raw?'Each row is the final attempt at one location. An earlier failure can still affect scheduled coverage.':`${escape(latency.bucket)} buckets start on fixed ${escape(latency.bucketAlignment)} boundaries. Rows include the start and exclude the end. Choose “View raw samples” to read that interval again.`;
 return `<h4 id="report-series-heading">${raw?'Raw samples':'Response-time buckets'}</h4>
 <p>${description} Times use ${escape(zone)}. Missing samples have no value.</p>
 ${paging('series',page,latency.series.length)}${chart(report,points,page)}
 ${points.length?`<div class="report-table-wrap"><table class="ui-table ui-table--stack ui-table--stack-md ${raw?'report-raw':'report-buckets'}"><caption class="ui-visually-hidden">Response times on page ${page+1} in ${escape(zone)}</caption><thead><tr>${headers.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`:'<p>No eligible response-time samples in this period and location. Response time is Unknown.</p>'}`;
}

const outcomes={pass:'Passed',target_failure:'Failed',runner_error:'Could not run'};
function evidence(event){
 return `<p>${escape(event.explanation)}</p><ul>${event.probes.map(probe=>{
  const recorded=event.kind==='trigger'&&event.incidentContext?.failedLocations.find(row=>row.probe===probe.name)?.name;
  const place=recorded&&recorded!==probe.name?recorded:probeName(probe.name);
  return `<li>${escape(place)}: ${escape(outcomes[probe.outcome]??'Unknown result')} · ${escape(probe.reason)}</li>`;
 }).join('')}</ul>`;
}
// The period excludes its end. A recovery at that very instant ends the incident, yet no check inside the period passed.
function incidentEnding({historyThrough,ongoingAtEnd,closure,endedAt},period){
 if(historyThrough!==undefined)return 'Recovery unknown';
 if(ongoingAtEnd)return 'Ongoing at period end';
 const when=endedAt===period.to?'at period end':'in period';
 return closure?`Closed by a pause ${when}, not recovered`:`Recovered ${when}`;
}
export function renderIncidents(report,page=0){
 const incidents=report.incidents.slice(page*PAGE_SIZE,(page+1)*PAGE_SIZE),zone=report.period.timeZone;
 return `<h3>Incidents in this period</h3><p>${report.rootCauseFilter?`Filtered by root-cause category. Availability and SLA above retain the complete scheduled denominator. `:''}</p>${report.rootCauseGroups?.length?`<ul>${report.rootCauseGroups.map(group=>`<li>${escape(group.categoryLabel)}: ${group.count} incident${group.count===1?'':'s'} · ${escape(span(group.durationInPeriodMs))}</li>`).join('')}</ul>`:''}<p>${escape(report.incidentSummary.count)} confirmed incidents overlap this period, including any opened earlier. Overlap duration: ${escape(span(report.incidentSummary.durationInPeriodMs))}. This uses the period report, independently of the latest 100 incidents above.</p>${paging('incidents',page,report.incidents.length)}${incidents.length?incidents.map(incident=>`<article class="report-incident"><p>Root cause: ${escape(incident.rootCause?.categoryLabel??'Not categorized')}${incident.rootCause?.text?' — '+escape(incident.rootCause.text):''}</p><h4>${incidentEnding(incident,report.period)}${incident.imported?' · imported history':''}</h4><dl class="report-facts"><div><dt>Started</dt><dd>${at(incident.startedAt,zone)}</dd></div><div><dt>${incident.historyThrough!==undefined?'Last source evidence':'Ended'}</dt><dd>${incident.historyThrough!==undefined?at(incident.historyThrough,zone):incident.endedAt===null?'Still open at snapshot':at(incident.endedAt,zone)}</dd></div><div><dt>Duration in period</dt><dd>${escape(span(incident.durationInPeriodMs))}</dd></div></dl><details><summary>Incident evidence</summary><p>Times mark scheduled confirmation; manual checks do not open or close incidents.</p><h4>Failure confirmed</h4>${evidence(incident.trigger)}${incident.recovery?`<h4>Recovery confirmed</h4>${evidence(incident.recovery)}`:''}</details></article>`).join(''):'<p>No confirmed incidents overlap this period. This alone does not establish Healthy time; review coverage above.</p>'}`;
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

function longestUnknown({period,availability,longestUnknown:gap}){
 if(gap===null&&availability.unknownMs===0)return 'None';
 if(!gap||![gap.from,gap.to,gap.durationMs].every(Number.isSafeInteger)||
    gap.from<period.from||gap.to>period.to||gap.durationMs<=0||
    gap.to-gap.from!==gap.durationMs||gap.durationMs>availability.unknownMs)return 'Unknown';
 return `${escape(span(gap.durationMs))} · <span>${at(gap.from,period.timeZone)}</span> <span>to ${at(gap.to,period.timeZone)}</span>`;
}

export function renderReport(report,resolution,category){
 const {period,availability:a,latency,sla}=report;
 const download=(format,current,previous)=>`<button type="button" id="report-${format}" data-report-action="${format}" data-current="${current}" data-previous="${previous}" aria-describedby="report-title report-dates report-filters">${current}</button>`;
 const slaMarkup=sla?`<h3>SLA</h3>${facts([['Target',percent(sla.targetPercent)],['Observed result',sla.met===null?'Unknown — no observed scheduled time':sla.met?'Met':'Not met'],['Actual uptime',percent(sla.actualPercent)],['SLA denominator',span(sla.denominatorMs)],['Allowed not-passing time',span(sla.allowedNotPassingMs)],['Remaining error budget',span(sla.remainingBudgetMs)]])}`:'';
 return `<div class="report-snapshot"><h2 id="report-title">${escape(report.monitor.name)} · generated snapshot</h2>
 <p id="report-monitor">Monitor ID <code>${escape(report.monitor.id)}</code> · revision ${escape(report.monitor.revision)}</p>
 <p>Generated ${at(report.generatedAt,period.timeZone)}.</p>
 <p id="report-dates">${at(period.from,period.timeZone)} (inclusive) to ${at(period.to,period.timeZone)} (exclusive). Zone: ${escape(period.timeZone)}.</p>
 <p id="report-filters"><a class="ui-link" href="#report-response-times">Response times</a>: ${escape(location(latency))} · ${escape(resolution)}. Incident root cause: ${escape(category)}. SLA target: ${sla?percent(sla.targetPercent):'None'}.</p>
 <div class="report-downloads">
 ${download('json','Download JSON snapshot','Download previous JSON snapshot')}
 ${download('csv','Download CSV for this range','Download CSV for the previous report')}
 ${download('pdf','Download PDF for this range','Download PDF for the previous report')}
 </div><div id="report-download-error" role="alert"></div><div id="report-download-note" role="status"></div>
 <p class="report-help">JSON saves this snapshot. CSV and PDF read the same range and filters again, under the monitor’s current title. Late results can change the figures. Compare generation times and sample counts before sharing.</p>
 ${report.flowProfiles?.length?`<section aria-labelledby="report-browser-profiles"><h3 id="report-browser-profiles">Browser and device revisions</h3><p>Each profile has separate evidence below. Whole-period figures combine revisions; a pass does not establish another browser or device passed.</p>${report.flowProfiles.map(segment=>`<article><h4>${escape(segment.profile.browser)} · ${escape(segment.profile.device)} ${segment.profile.viewport.width} × ${segment.profile.viewport.height} · revision ${segment.revision}</h4><p>${at(segment.from,period.timeZone)} to ${at(segment.to,period.timeZone)}</p>${facts([['Uptime',percent(segment.availability.uptimePercent)],['Observed denominator',span(segment.availability.observedMs)],['Not passing',span(segment.availability.notPassingMs)],['Unknown',span(segment.availability.unknownMs)],['Latency samples',number(segment.latency.statistics.count)],['p95',ms(segment.latency.statistics.p95Ms)]])}</article>`).join('')}</section>`:''}
 <h3>Availability and coverage</h3>${report.figureSource?`<p id="report-figure-source">Counted in this figure: ${escape(report.figureSource.source)}. Cutover: ${escape(report.figureSource.cutover)}.</p>`:''}<p>${escape(report.denominatorPolicy)}</p>${facts([['Uptime',percent(a.uptimePercent)],['Healthy time',span(a.upMs)],['Not-passing time',span(a.notPassingMs)],['Observed denominator',span(a.observedMs)],['Paused time',span(a.pausedMs)],['Maintenance time',span(a.maintenanceMs)],['Entire period',span(a.windowMs)],['Unknown time',span(a.unknownMs)]])}
 <dl class="report-facts"><div class="report-longest-unknown"><dt>Longest Unknown interval</dt><dd>${longestUnknown(report)}</dd></div></dl>
 <p>Uptime = Healthy ÷ observed scheduled time. Observed = Healthy + not passing. Entire period = observed + Unknown + paused + maintenance. Missing evidence never counts as Healthy. The Unknown and not-passing percentages in JSON and CSV use the entire period.</p>${slaMarkup}
 ${pingdomHistory(report)}${renderSlow(report.slow,period.timeZone)}<div id="report-job-runs">${renderJobRuns(report)}</div><h3 id="report-response-times">Response times</h3>
 <p>A check can pass slowly without a confirmed Slow episode. These scheduled checks measure what each probe saw. They cannot show how many visitors were affected or how long they waited.</p>
 ${resultSummary(latency,period.timeZone)}
 <p>Location: ${escape(location(latency))}. Percentiles use ${escape(latency.percentileMethod)} over ${escape(sampleCount(latency.statistics.count))} in this range, including failed final attempts and timeouts.</p><p>${escape(latency.samplePolicy)}</p>${facts([['Sample count',number(latency.statistics.count)],['Minimum',ms(latency.statistics.minMs)],['Mean',ms(latency.statistics.meanMs)],['p50',ms(latency.statistics.p50Ms)],['p95',ms(latency.statistics.p95Ms)],['p99',ms(latency.statistics.p99Ms)],['Maximum',ms(latency.statistics.maxMs)]])}<div id="report-series">${renderSeries(report)}</div><div id="report-period-incidents">${renderIncidents(report)}</div></div>`;
}
