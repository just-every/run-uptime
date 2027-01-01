import {checkerWarning,checkerRestart,missingCheckers} from './monitor-status.js';
import {escape,ago,monitorHref,shownState,tip,warningTold} from './console-format.js';
import {checkedFrom,locationNamer} from './monitor-rules.js';
import {dayClock,scheduleWarning} from './monitor-status.js';
import {checkingLocations} from './locations.js';
// The monitor list's markup (public/catalog.js mounts the rows, public/app.js the summary): one quiet line under the
// heading that counts the monitors by state, and one row per monitor that leads with its name over one quiet line,
// with its last 24 hours as a bar and a share. The monitor's own page holds everything else.

const joinNames=names=>names.length<3?names.join(' and '):`${names.slice(0,-1).join(', ')} and ${names.at(-1)}`;

// "14 monitors · 11 healthy · 1 failing · from Brisbane and Sydney": only the states some monitor is in. With one
// location it offers a second (two places agree on an outage before it counts).
// Before the hosted schedule starts, public checks can run as the owner opens the console.
const awaitingFirstCheck=(m,runner,readUnavailable)=>runner.hosted&&!runner.demo&&!runner.cronStarted&&!readUnavailable&&
 m.definition.type==='http'&&m.definition.network==='public'&&m.definition.enabled&&m.state.state==='Unknown'&&
 m.availability?.lastCheckAt===null&&!m.setup&&!missingCheckers(m).length;
const STATES=[['Healthy','healthy'],['Failing','failing'],['Degraded','degraded'],['Recovering','recovering'],['Unknown','unknown'],['Maintenance','in maintenance'],['Paused','paused']];
function storageNotice(warning){
 if(!warning)return '';
 const {title,evidence,action,effect}=warning;
 return `<span class="storage-warning"><strong>${escape(title)}</strong> ${escape(evidence)}<br>${escape(effect)} ${escape(action)} <a href="/docs/data">Backup guide</a></span>`;
}
export function listSummary(data,readUnavailable){
 const space=readUnavailable?'':storageNotice(data.storageWarning);
 const shown=data.monitors.map(m=>awaitingFirstCheck(m,data.runner,readUnavailable)?null:shownState(m,readUnavailable));
 const total=`${shown.length} ${shown.length===1?'monitor':'monitors'}`;
 if(shown.length&&shown.every(state=>state===null))return space+total;
 const places=[...new Set(checkingLocations(data).map(r=>r.networkLabel))];
 const parts=[total,...STATES.map(([state,word])=>[shown.filter(s=>s===state).length,word]).filter(([count])=>count).map(([count,word])=>`${count} ${word}`)];
 const ending=data.monitors.filter(m=>m.expiry).length;if(ending)parts.push(`${ending} about to expire`);
 if(places.length)parts.push(`from ${joinNames(places)}`);
 const warning=readUnavailable?'':scheduleWarning(data);
 return space+(warning?`<strong data-schedule="${escape(data.runner.schedule.state)}">${escape(warning)}</strong><br>`:'')+escape(parts.join(' · '))+(places.length<2&&!data.access?.monitoringOnly?' · <a href="/app/locations">Add a location</a>':'');
}

// What a monitor checks, as its line starts: the address without its scheme, after the kind unless it is a plain
// website or API check.
const KINDS={api:'API',flow:'Browser flow',pagespeed:'Page speed',mail:'Mail',tcp:'TCP',udp:'UDP',ping:'Ping',dns:'DNS',tls:'TLS',domain:'Domain'};
function target(d){
 if(d.type==='heartbeat')return 'Heartbeat';
 const where=d.type==='dns'?`${d.dns.name} ${d.dns.recordType}`:String(d.url).replace(/^[a-z]+:\/\//i,'').replace(/^([^/?#]+)\/$/,'$1'),kind=d.catalog?'Service status':KINDS[d.type];
 return kind?`${kind} · ${where}`:where;
}
// The first label and how many more; the monitor's Labels hold them all.
function labels(d){
 const all=[d.project,d.environment,d.service,d.group,d.owner,...(d.tags??[])].filter(Boolean);
 return all.length>1?`${escape(all[0])} <span aria-hidden="true">+${all.length-1}</span><span class="ui-visually-hidden">and ${all.length-1} more labels</span>`:escape(all[0]??'');
}
// A certificate or domain with an open warning reads Healthy until it ends, so its line says when that is and who knows.
const ending=({expiresOn,delivery})=>`<span class="monitor-note maintenance">expires ${escape(new Date(expiresOn+'T00:00:00Z').toLocaleDateString([],{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}))}, ${escape(warningTold(delivery))}</span>`;
// The line's last part: where a failing monitor fails, when maintenance ends, or how long ago the last check ran.
function latest(m,state,runners,overviewTime){
 const d=m.definition,t=m.availability?.lastCheckAt;
 if(state==='Failing'||state==='Degraded'){
  const name=locationNamer(d,runners),where=[...new Set((m.state.regions??[]).filter(region=>region.state==='Failing').map(region=>name(region.probe)))];
  if(where.length)return `<span class="monitor-note failing">failing from ${escape(joinNames(where))}</span>`;
 }
 if(state==='Maintenance'&&m.maintenanceEndsAt>Date.now())return `<span class="monitor-note maintenance">until ${escape(dayClock(m.maintenanceEndsAt,Date.now()))}</span>`;
 if(state==='Paused')return '';
 if(state==='Healthy'&&m.expiry?.expiresOn)return ending(m.expiry);
 const now=Number.isSafeInteger(overviewTime)?overviewTime:Date.now();
 const text=!Number.isSafeInteger(t)||t<=0?'no check yet':t>now?'dated after overview':`checked ${ago(t,now)}`;
 return `<span class="monitor-checked">${escape(text)}</span>`;
}
// The address, then the rest of the line. Each part after the address carries its separator, so a part a phone leaves
// out takes its dot with it.
function meta(m,state,runners,pending,now){
 const d=m.definition,places=pending?[]:checkedFrom(d,runners),rest=[labels(d)&&`<span class="monitor-labels">${labels(d)}</span>`,places.length&&`<span class="monitor-places">from ${escape(places.join(', '))}</span>`,!pending&&latest(m,state,runners,now)].filter(Boolean);
 return `<p class="monitor-meta"><span class="monitor-target">${escape(target(d))}</span>${rest.length?`<span class="monitor-rest">${rest.map(part=>part.replace('>','><span class="monitor-sep"> · </span>')).join('')}</span>`:''}</p>`;
}

// The last 24 hours: the bar's parts as the monitor page draws them (monitor-coverage.js), and the passing share of
// observed time, rounded as that module rounds it: down, and never to 0% or 100% unless exact.
const PARTS=[['passed','upMs'],['failing','notPassingMs'],['unknown','unknownMs'],['maintenance','maintenanceMs'],['paused','pausedMs']];
const valid=metrics=>Boolean(metrics)&&['upMs','notPassingMs','unknownMs','observedMs','windowMs'].every(key=>Number.isFinite(metrics[key]))&&metrics.windowMs>0;
function passing({upMs,observedMs}){
 const hundredths=upMs*10000/observedMs;
 return hundredths>0&&hundredths<1?'under 0.01%':hundredths>9999&&hundredths<10000?'over 99.99%':`${Math.floor(hundredths)/100}%`;
}
function day(metrics,enabled,stopped){
 const known=valid(metrics),observed=known&&metrics.observedMs>0,share=observed?passing(metrics):enabled?'Unknown':'Paused';
 const parts=known?PARTS.filter(([,key])=>metrics[key]>0).map(([kind,key])=>`<span class="coverage-segment ${kind}" style="flex-grow:${metrics[key]}"></span>`).join(''):'<span class="coverage-segment unknown" style="flex-grow:1"></span>';
 return `<div class="monitor-day"><div class="coverage-bar" aria-hidden="true">${parts}</div><p class="monitor-share"><span class="ui-visually-hidden">Last 24 hours: </span>${escape(share)}${observed?(stopped?' of past checks':'<span class="ui-visually-hidden"> passing</span>'):''}</p></div>`;
}

// The checkbox names its monitor for screen readers; its tooltip stays short. Healthy is a quiet dot, any other state its pill.
export function monitorRow(m,{runner,now,readUnavailable,selected,monitoringOnly=false}){
 const d=m.definition,state=shownState(m,readUnavailable),id=escape(m.id),href=escape(monitorHref(m.id));
 const runners=runner.runners,pending=awaitingFirstCheck(m,runner,readUnavailable);
 const mark=state==='Healthy'?'<span class="monitor-dot"><span class="ui-visually-hidden">Healthy</span></span>':'',pill=state==='Healthy'?'':`<span class="ui-pill state ${escape(state.toLowerCase())}">${pending?'Waiting for first check':escape(state)}</span>`;
 const warning=m.configurationWarning&&!monitoringOnly?`<a class="ui-link monitor-warning" href="${href}/edit">Needs a second location or an external check</a>`:'';
 return `<li class="monitor-row${selected?' is-selected':''}${monitoringOnly?' monitoring-only':''}" data-key="${id}">${monitoringOnly?'':`<input type="checkbox" id="catalog-select-${id}" data-monitor-select="${id}" ${tip('Select monitor')} aria-labelledby="catalog-select-label-${id} monitor-link-${id}"${selected?' checked':''}><span id="catalog-select-label-${id}" class="ui-visually-hidden">Select</span>`}<div class="monitor-main"><div class="monitor-title">${mark}<a class="monitor-link" id="monitor-link-${id}" href="${href}"><span class="monitor-name">${escape(d.name)}</span></a>${pill}</div>${meta(m,state,runners,pending,now)}${missingCheckers(m).length?`<p class="monitor-warning">${escape(checkerWarning(m))} ${escape(checkerRestart(missingCheckers(m)))}</p>`:''}${m.setup?`<p class="monitor-warning">${escape(m.setup)}</p>`:''}${warning}</div>${pending?'':day(m.availability?.last24h,d.enabled,missingCheckers(m).length)}</li>`;
}
