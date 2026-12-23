import {escape} from '/console-format.js';
import {quietDescription,readQuiet} from './contact-quiet.js';
import {fallbackSummaryMarkup,fallbackPreviewMarkup} from './alert-route-fallback.js';
import {targetingLine} from './alert-route-targeting.js';
export const scopeNames={monitor:'This monitor',service:'Service',group:'Group',installation:'Installation'};
export const reasons={ready:'Ready',not_selected:'Excluded by route',fallback_only:'Fallback contact',team_recipient_ineligible:'Team member not opted in, paused or out of scope — excluded',filter_environments:'Environment filter — excluded',filter_severities:'Severity filter — excluded',filter_regions:'Location filter — excluded',filter_origins:'Alert origin filter — excluded',disabled:'Disabled — excluded',credentials_missing:'Missing credentials — excluded',mail_not_configured:'Mail sender unavailable — excluded',email_simulated:'This copy sends no email — excluded',destination_missing:'Destination missing — excluded'};
export const policyName=p=>`${scopeNames[p.scope]}${p.value&&p.scope!=='monitor'?` “${p.value}”`:''}: ${p.mode==='all'?'all enabled destinations':p.mode==='inherit'?'inherit':p.destinationIds.length?`${p.destinationIds.length} selected`:'no destinations'}`;
export function scheduleDescription(settings={}){
 const delay=settings.delayMinutes??0,repeat=settings.repeatMinutes??0,max=settings.maxRepeats??null;
 return `${delay?`+${delay} minute${delay===1?'':'s'} after confirmation`:'Now'}; ${repeat?`repeat every ${repeat} minute${repeat===1?'':'s'} (${max===null?'unlimited':`max ${max}`})`:'no repeats'}; recovery ${settings.recovery===false?'off':'on'}; ${settings.stopOnAck?'stop on acknowledgement':'continue after acknowledgement'}${quietDescription(settings)}`;
}
export function contactOptionsMarkup(contacts,policy){
 return contacts.map((d,index)=>{
  const selected=policy.destinationIds.includes(d.id),settings=policy.contactSettings?.[d.id]??{},prefix=`route-contact-${index}`;
  return `<div class="route-contact-option" data-route-contact><label class="route-contact" for="${prefix}"><input id="${prefix}" type="checkbox" name="destination" value="${escape(d.id)}" ${selected?'checked':''}><span><strong>${escape(d.name)}</strong> · ${d.enabled?'Enabled':'Disabled'} · ${d.credentialsAvailable?'Credentials available':'Credentials missing'}</span></label>${contactScheduleMarkup(d,settings,prefix,{disabled:!selected})}</div>`;
 }).join('')||'<p>No contacts configured. <a href="/app/settings/alerts">Add a destination</a>.</p>';
}
// One contact's ROUTING-002 schedule: delay, repeat, maximum repeats, recovery and stop on acknowledgement, with any extra
// fields (Settings › Alerts adds its quiet hours) inside the same fieldset. readContactSchedule reads it back.
export function contactScheduleMarkup(d,settings,prefix,{disabled=false,extra=''}={}){
 return `<fieldset class="route-contact-schedule" ${disabled?'disabled':''}><legend>Schedule for ${escape(d.name)}</legend><div class="route-schedule-numbers"><label for="${prefix}-delay">Delay (minutes)<input id="${prefix}-delay" data-route-setting="delayMinutes" type="number" min="0" max="1440" step="1" required value="${escape(String(settings.delayMinutes??0))}"></label><label for="${prefix}-repeat">Repeat every (minutes; 0 = off)<input id="${prefix}-repeat" data-route-setting="repeatMinutes" type="number" min="0" max="1440" step="1" required value="${escape(String(settings.repeatMinutes??0))}"></label><label for="${prefix}-max">Maximum repeats (blank = unlimited)<input id="${prefix}-max" data-route-setting="maxRepeats" type="number" min="1" max="1000" step="1" value="${escape(String(settings.maxRepeats??''))}"></label></div><div class="route-schedule-switches"><label for="${prefix}-recovery"><input id="${prefix}-recovery" data-route-setting="recovery" type="checkbox" ${settings.recovery===false?'':'checked'}>Send recovery</label><label for="${prefix}-ack"><input id="${prefix}-ack" data-route-setting="stopOnAck" type="checkbox" ${settings.stopOnAck?'checked':''}>Stop repeats on acknowledgement</label></div>${extra}</fieldset>`;
}
export function readContactSchedule(root){
 const setting=key=>root.querySelector(`[data-route-setting=${key}]`),repeatMinutes=Number(setting('repeatMinutes').value);
 return {delayMinutes:Number(setting('delayMinutes').value),repeatMinutes,maxRepeats:repeatMinutes&&setting('maxRepeats').value!==''?Number(setting('maxRepeats').value):null,recovery:setting('recovery').checked,stopOnAck:setting('stopOnAck').checked,...(root.querySelector('[data-contact-quiet]')?readQuiet(root):{})};
}
export function importMarkup(destinations){
 return `<details class="route-import"><summary>Import a saved contact schedule</summary><p>Paste a saved UptimeRobot monitor or Pingdom check response and map each source contact ID to a local destination. Review the converted schedule before applying it.</p><form id="route-import-form"><label for="route-import-source">Source</label><select id="route-import-source" name="source"><option value="uptimerobot">UptimeRobot</option><option value="pingdom">Pingdom</option></select><label for="route-import-document">Saved source JSON</label><textarea id="route-import-document" name="document" rows="5" required spellcheck="false"></textarea><fieldset><legend>Contact mapping</legend><div id="route-import-mappings">${importMappingMarkup(destinations,0)}</div><button type="button" id="route-import-add">Map another contact</button></fieldset><p>UptimeRobot threshold and recurrence are minutes. Pingdom delay is its failed-check count × source resolution. Imported delays start at Uptime’s incident confirmation.</p><button type="submit" id="route-import-preview">Preview imported schedule</button></form></details>`;
}
export function importMappingMarkup(destinations,index){
 return `<div class="route-import-mapping"><label for="route-import-id-${index}">Source contact ID<input id="route-import-id-${index}" name="sourceContactId" type="text" required maxlength="512"></label><label for="route-import-destination-${index}">Local destination<select id="route-import-destination-${index}" name="localDestinationId" required><option value="">Choose a destination</option>${destinations.filter(d=>d.kind).map(d=>`<option value="${escape(d.id)}">${escape(d.name)}${d.enabled?'':' (disabled)'}</option>`).join('')}</select></label><button type="button" data-remove-mapping aria-label="Remove contact mapping ${index+1}">Remove</button></div>`;
}
export function recipientRows(recipients){
 return `<ul class="route-recipients">${recipients.map(d=>`<li><div><strong>${escape(d.name)}</strong>${d.kind?` <span>${escape(d.kind)}</span>`:''}<p>${d.selected?'Selected':'Not selected'} · ${d.enabled?'Enabled':'Disabled'} · ${d.credentialsAvailable?'Credentials available':'Credentials missing'}</p><p>${escape(reasons[d.reason]??d.reason)}</p>${d.selected?`<p class="route-recipient-schedule">${escape(scheduleDescription(d.contactSettings))}</p>`:''}</div></li>`).join('')||'<li>No destinations configured. <a href="/app/settings/alerts">Manage destinations</a></li>'}</ul>`;
}
export function alertRoutePanel(monitor){return `<section class="ui-card panel alert-route-panel" aria-labelledby="alert-route-heading" data-owned="${escape(monitor.id)}"><h2 id="alert-route-heading">Alert recipients</h2><div id="alert-route-summary" role="status">Loading alert route…</div><button id="edit-alert-route" disabled>Edit alert route</button></section>`}
// The hours of the week in which an outage would tell nobody, although the route has ready contacts. It informs only.
const unheardMarkup=data=>data.unheard&&data.readyCount?`<p class="ui-callout warning" data-unheard>${escape(data.unheard.text)}</p>`:'';
// Who this monitor's alerts go to, in a line (the dialog's Current policy), and with How this is decided for the monitor
// page's Alerts fold.
export function whoMarkup(data){
 const blocked=data.recipients.filter(d=>d.selected&&!d.eligible),ready=data.recipients.filter(d=>d.selected&&d.eligible);
 if(data.effective.filters?.origins?.length===0){
  const selected=data.recipients.filter(d=>d.selected).map(d=>d.name);
  return `<p><strong>Alerts are held.</strong> Choose an alert origin in Edit alert route to enable delivery.</p>${selected.length?`<p>Selected contacts: ${escape(selected.join(', '))}.</p>`:''}`;
 }
 const who=data.onlySimulatedEmail?'<p><strong>Nobody is told when this goes down.</strong> This copy runs on your computer and sends no email. <a class="ui-link" id="add-notification" href="/app/settings/alerts">Add Slack or a webhook →</a></p>':data.readyCount?`<p>Alerts go to ${ready.length?escape(ready.map(d=>d.name).join(', ')):`${data.readyCount} destination${data.readyCount===1?'':'s'}`}.${blocked.length?` ${blocked.length} selected ${blocked.length===1?'is':'are'} excluded.`:''}</p>`:`<p><strong>Nobody is told when this goes down.</strong> <a class="ui-link" id="add-notification" href="/app/settings/alerts">Add a notification →</a>${blocked.length?` ${blocked.length} selected ${blocked.length===1?'is':'are'} excluded.`:''}</p>`;
 const target=targetingLine(data.effective,data);
 return `${who}${unheardMarkup(data)}${target?`<p id="route-targeting-line">Limits: ${escape(target)}.</p>`:''}${fallbackSummaryMarkup(data)}`;
}
export function summaryMarkup(data){
 return `${whoMarkup(data)}<details><summary>How this is decided</summary><p>${escape(policyName(data.effective))}</p><p>Inheritance: monitor → service → group → installation. Recovery keeps the trigger’s matched recipients and credential, and waits for provider acceptance of the trigger. Disabled, missing or rotated contacts cannot receive recovery.</p>${recipientRows(data.recipients)}</details>`;
}
export function previewMarkup(data){
 return `<h3>Review recipients</h3><p>${escape(policyName(data.effective))}. ${data.readyCount} ready for this monitor.</p>${targetingLine(data.effective,data)?`<p>Limits: ${escape(targetingLine(data.effective,data))}.</p>`:''}${!data.readyCount?'<p class="ui-callout">This monitor has no ready alert recipient under this policy.</p>':''}${unheardMarkup(data)}${recipientRows(data.recipients)}${fallbackPreviewMarkup(data)}<h3>Scope of this change</h3><p>${data.affected.length} monitor${data.affected.length===1?'':'s'} in this scope. A narrower selected route takes priority.</p><ul class="route-affected">${data.affected.map(m=>`<li><strong>${escape(m.name)}</strong> · ${m.readyCount} ready · ${escape(policyName(m.effective))}${m.blocked.length?` · ${m.blocked.length} selected but excluded`:''}${m.unheard?.hours.length&&m.readyCount?` · nobody told ${escape(m.unheard.hours.join('; '))}`:''}</li>`).join('')}</ul>`;
}
export function historyMarkup(data){
 const selected=p=>p.mode==='selected'?p.destinationIds.map(id=>`${data.recipients.find(d=>d.id===id)?.name??`Missing destination (${id})`} (${scheduleDescription(p.contactSettings?.[id])})`).join('; ')||'None':p.mode==='all'?'All enabled destinations':'Inherit';
 return `<details><summary>Recent route changes</summary><ul class="route-history">${data.changes.map(c=>`<li><time datetime="${new Date(c.changedAt).toISOString()}">${escape(new Date(c.changedAt).toLocaleString())}</time> · ${escape(scopeNames[c.scope])}${c.value&&c.scope!=='monitor'?` “${escape(c.value)}”`:''}<p>${escape(policyName(c.previous))} → ${escape(policyName(c.current))}</p>${targetingLine(c.current,data)?`<p>Limits after: ${escape(targetingLine(c.current,data))}</p>`:''}<p>Before: ${escape(selected(c.previous))}<br>After: ${escape(selected(c.current))}</p><code>${escape(c.id)}</code></li>`).join('')||'<li>No route changes recorded.</li>'}</ul></details>`;
}
