import {escape} from './console-format.js';
import {maintenanceTime,weekdayNames,modeDescription,windowDescription} from './maintenance-calendar.js';

const clock=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
// A monitor page's Planned maintenance fold: the planned windows, the quick quiet-alerts window while it runs (with End now),
// then Quiet alerts for 15 min (while none runs) beside Plan maintenance.
export function maintenancePanel(m,revisions=[]){
 const moves=revisions.flatMap(row=>row.maintenanceEndMoves??[]).sort((a,b)=>a.at-b.at);
 const history=window=>moves.filter(move=>move.current&&move.windowId===window.id).map(move=>`<p class="ui-helper">${escape(maintenanceTime(move.at,window.timeZone))}: ${escape(move.by)} moved the end from ${escape(maintenanceTime(move.from,window.timeZone))} to ${escape(maintenanceTime(move.to,window.timeZone))}.</p>`).join('');
 const now=Date.now();
 const windows=m.definition.maintenanceWindows??[],until=m.definition.maintenanceUntil>Date.now()?m.definition.maintenanceUntil:null;
 const quick=until?`<li data-key="quick-maintenance"><strong>Quick maintenance</strong><p>Now · until ${escape(clock(until))} · alerts held</p><button type="button" id="end-quiet-alerts">End now</button></li>`:'';
 const list=quick||windows.length?`<ul class="maintenance-windows">${quick}${windows.map(window=>`<li data-key="window-${escape(window.id)}"><strong>${escape(window.name)}</strong><p>${escape(windowDescription(window))}</p><p>${escape(modeDescription(window.mode))}</p>${history(window)}${window.endsAt>now?`<button type="button" id="move-maintenance-${escape(window.id)}" data-move-maintenance="${escape(window.id)}">Change end</button> `:''}<button type="button" id="cancel-maintenance-${escape(window.id)}" data-cancel-maintenance="${escape(window.id)}">Cancel window</button></li>`).join('')}</ul>`:'';
 return `<section class="ui-card panel maintenance-panel" aria-labelledby="planned-maintenance-heading"><h2 id="planned-maintenance-heading">Planned maintenance</h2>${list}<div class="maintenance-actions">${until?'':'<button type="button" id="quiet-alerts"><span class="ui-icon" data-icon="moon" aria-hidden="true"></span>Quiet alerts for 15 min</button>'}<button type="button" id="plan-maintenance">Plan maintenance</button></div></section>`;
}
export function plannerFields(timeZone,start,fromDate,untilDate){
 return `<label class="dialog-field">Window name<input id="maintenance-name" name="name" required maxlength="100" autocomplete="off"></label>
 <div class="maintenance-grid"><label class="dialog-field">Schedule<select name="schedule" id="maintenance-schedule"><option value="once">One-time</option><option value="weekly">Weekly</option></select></label>
 <label class="dialog-field">IANA time zone<input id="maintenance-zone" name="timeZone" required value="${escape(timeZone)}" placeholder="America/New_York" aria-describedby="maintenance-calendar-policy"></label></div>
 <label class="dialog-field">During the window<select name="mode" id="maintenance-mode"><option value="suppress">Continue checks; suppress new alerts</option><option value="pause">Pause execution and notifications</option></select></label>
 <div data-once><label class="dialog-field">Local start date and time<input type="datetime-local" name="startsLocal" id="maintenance-start" value="${escape(start)}" required></label></div>
 <fieldset data-weekly hidden disabled><legend>Weekly calendar</legend><fieldset class="maintenance-weekdays"><legend>Days of the week</legend>${weekdayNames.map((name,day)=>`<label><input type="checkbox" name="weekday" value="${day}">${name}</label>`).join('')}</fieldset>
 <div class="maintenance-grid"><label class="dialog-field">Local start time<input type="time" name="localTime" id="maintenance-local-time" value="02:00" required></label><label class="dialog-field">First date (inclusive)<input type="date" name="fromDate" id="maintenance-from-date" value="${fromDate}" required></label><label class="dialog-field">Last date (inclusive)<input type="date" name="untilDate" id="maintenance-until-date" value="${untilDate}" required></label></div></fieldset>
 <label class="dialog-field">Duration (elapsed minutes)<input type="number" name="duration" id="maintenance-duration" min="1" max="1440" step="1" value="60" required></label>
 <p class="ui-helper" id="maintenance-calendar-policy">Weekly windows skip a nonexistent local time when clocks move forward and use the first occurrence when clocks repeat. Duration is fixed elapsed minutes, so the local end time can shift. One-time windows use the first repeated start time; a nonexistent start must be changed.</p>`;
}
function elapsedTime(ms,showHours=false){
 const minutes=Math.floor(ms/60000),seconds=ms%60000/1000;
 const hours=showHours?Math.floor(minutes/60):0,rest=minutes-hours*60;
 return [hours&&`${hours}\u00a0h`,rest&&`${rest}\u00a0min`,seconds&&`${seconds}\u00a0s`].filter(Boolean).join(' ')||'0\u00a0min';
}

export function previewMarkup({window,monitors,occurrences,from,to}){
 const zone=window.timeZone,local=at=>escape(maintenanceTime(at,zone));
 const schedule=escape(windowDescription(window)).replace(/\b\d{4}-\d\d-\d\d\b/g,'<time>$&</time>');
 // Count each supplied start once, even when the clock repeats or several monitors share it.
 let starts=0,elapsed=0;
 const rows=occurrences.map(o=>{
  if(o.status==='skipped-gap')return `<li class="maintenance-gap"><strong>Skipped</strong>
   <div>${escape(o.localDate)} ${escape(o.localTime)} · This local time does not exist.</div></li>`;
  const duration=o.endsAt-o.startsAt;
  starts++;
  elapsed+=duration;
  const start=escape(new Date(o.startsAt).toISOString()),end=escape(new Date(o.endsAt).toISOString());
  return `<li><div class="maintenance-start"><strong>Start ${starts}</strong> ${elapsedTime(duration)}</div>
   <div><time datetime="${start}">${local(o.startsAt)}</time> – <time datetime="${end}">${local(o.endsAt)}</time>
    <span class="maintenance-utc">UTC <time>${start}</time> – <time>${end}</time></span>
    ${o.status==='first-repeat'?`<strong>First occurrence of a repeated time.</strong> No second start at ${local(o.repeatedStartsAt)}.`:''}</div></li>`;
 }).join('');
 return `<header>
  <h3 id="maintenance-preview-heading">Maintenance preview</h3>
  <p><strong>${escape(window.name)}</strong> · ${escape(modeDescription(window.mode))}</p>
  <p><strong>${window.weekly?'Weekly':'One-time'}</strong> · ${schedule}</p>
 </header>
 <dl class="ui-dl maintenance-totals">
  <div><dt>Dates reviewed</dt><dd>${occurrences.length}</dd></div>
  <div><dt>Starts</dt><dd>${starts}</dd></div>
  <div><dt>Skipped dates</dt><dd>${occurrences.length-starts}</dd></div>
  <div><dt>Total elapsed</dt><dd>${elapsedTime(elapsed)}${elapsed>=3600000?` <small>(${elapsedTime(elapsed,true)})</small>`:''}</dd></div>
 </dl>
 <p class="maintenance-period"><strong>Preview period</strong> · <span>${local(from)}</span> – <span>${local(to)}</span></p>
 <p><strong>${monitors.length} selected monitor${monitors.length===1?'':'s'}</strong> · Later group changes won’t add monitors to this selection.</p>
 <ul class="maintenance-revisions" tabindex="0" aria-label="Reviewed monitors">${monitors.map(m=>`<li>${escape(m.name)}</li>`).join('')}</ul>
 ${rows?`<h4>Local times in ${escape(zone)}</h4>
 <ol class="maintenance-occurrences" tabindex="0" aria-label="Preview occurrences">${rows}</ol>`:'<p>No dates fall in this preview period.</p>'}`;
}
