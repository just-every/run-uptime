import {escape} from './console-format.js';
import {retryNote,chainLines,deliveryLabel,simulatedDelivery,simulationNotice} from './delivery-chain.js';
// Sent alerts (Settings › Alerts): what Uptime sent, newest first. The newest five are rows; the rest of the history (up to
// 200) wait inside All sent alerts, a <details> the console's refresh keeps open (public/dom-patch.js). Each row is its own
// disclosure: the saved event and destination, why the send ended as it did, the HTTP status with the receiver's
// response excerpt, and any retry or fallback (public/delivery-chain.js).
// The pill keeps acceptance apart from receipt: Accepted means the provider or endpoint took it, not that anyone read it.
const NEWEST=5;
const label=deliveryLabel;
// A refused send that was never attempted was held back by Uptime (disabled, rotated, cancelled, no sender): Not sent.
const pill=(d,notes)=>simulatedDelivery(d,notes)?['accepted',d.kind==='email'?'Simulated · no email sent':'Simulated · nothing sent']:d.state==='rejected'?(d.attempts>0?['rejected',`Failed${d.status?` · ${d.status}`:''}`]:['not-sent','Not sent']):[d.state,label(d.state)];
export function deliveryReason(d,{workerSends=false,demo=false,cronStarted=true,...notes}={}){
 if(d.code==='destination_disabled'&&(d.event?.kind==='test'||d.confirmation==='not_sent')){
  if(d.attempts>0)return 'The relay refused the test. The destination was disabled, so there will be no retry. Choose Send test to request a new one.';
  if(d.state==='queued')return 'The destination is disabled. The next notification run will cancel this older test without sending it.';
  return 'The destination was disabled. Enabling it again won’t send this test. Choose Send test to request a new one.';
 }
 if(d.state==='queued'&&d.code==='test_while_disabled')return 'This test was requested while the destination was disabled. It is queued for sending.';
 if(d.state==='imported-inactive')return 'Imported history. Sending is held after restore, so this alert will not be sent again.';
 if(simulatedDelivery(d,{...notes,demo}))return simulationNotice(d,{...notes,demo});
 if(d.state==='queued')return workerSends?`Queued — waiting to send.${demo||cronStarted?'':' Scheduled sending is starting up; this can take up to two hours.'}`:'Queued — waiting for your server to send it.';
 if(d.state==='sending')return 'The request has started; waiting for its response.';
 if(d.state==='accepted')return 'Acceptance by the provider or endpoint does not prove that a person received or acted on the alert.';
 if(d.state==='uncertain'){
  const reason=d.code==='claim_expired'?`The delivery timed out before completion. Check ${workerSends?'Worker':'runner'} timing.`:'Uptime could not confirm acceptance.';
  return `${reason} The message may have arrived. It will not be automatically resent. Check the receiver before any manual retry to avoid a duplicate.`;
 }
 return d.code==='outage_over'?'The outage ended before the provider accepted this email. It is not sent late: one email says from when to when it was down.':d.code==='report_cancelled'?'Not sent: the owner cancelled this scheduled report.':d.code==='destination_disabled'?'Not sent: the destination was disabled before delivery.':d.code==='destination_deleted'?'Not sent: the destination was deleted before delivery.':d.code==='credential_rotated'?'Not sent: webhook credentials were rotated before delivery.':d.code==='credential_unavailable'?'Not sent: credentials are unavailable. Edit the destination to re-enter them.':d.code==='outages_only'?'Not sent: this destination takes outages only, and a slow response is not one.':d.code==='runner_clock_ahead'?'Not sent: the runner clock is ahead of Uptime. Synchronize the server clock. This event will not be resent.':d.code==='mail_not_configured'?'Not sent: email is not set up. Configure the installation sender, then send a new test.':d.code==='mail_input_invalid'?'Not sent: the sender or message failed validation.':'The request was not accepted. It will not be automatically resent.'}
// Reuse the formatters across the history. Yesterday is the previous local date, even on a 23- or 25-hour day.
const clock=new Intl.DateTimeFormat([],{hour:'numeric',minute:'2-digit'});
const shortDate=new Intl.DateTimeFormat([],{month:'short',day:'numeric'});
const longDate=new Intl.DateTimeFormat([],{month:'short',day:'numeric',year:'numeric'});
const eventTime=new Intl.DateTimeFormat([],{dateStyle:'medium',timeStyle:'long'});
function when(t){
 const at=new Date(t),today=new Date(),day=at.toDateString(),time=clock.format(at);
 if(day===today.toDateString())return time;
 const yesterday=new Date(today);yesterday.setDate(today.getDate()-1);
 if(day===yesterday.toDateString())return `Yesterday ${time}`;
 return `${(at.getFullYear()===today.getFullYear()?shortDate:longDate).format(at)}, ${time}`;
}
const excerpt=text=>escape(text.replace(/&(amp|lt|gt|quot|#39);/g,(_,name)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"}[name])));
// An Oncall delivery's three separate facts (d.handoff): Oncall's intake accepted it (a validated native receipt), Oncall reports
// it received, and a person responded. Each reads from its own object only, so a fact with no evidence stays Unknown and none is
// inferred from another, the delivery state, the HTTP status or the attempts. Later rows also show their own intake evidence.
const stamp=(value,formatter)=>{const at=new Date(value);return `<time datetime="${escape(at.toISOString())}">${escape(formatter?formatter.format(at):at.toLocaleString())}</time>`};
const fact=(name,f,unknown,known)=>`<div><dt>${name}</dt><dd>${f.state==='unknown'?`Unknown · ${unknown}`:`${stamp(f.receiverAcceptedAt??f.at)} · ${known}`}</dd></div>`;
const handoffLines=d=>{
 const {acknowledged,deliveryAcknowledged,received,responded}=d.handoff,word=f=>escape(f.state.charAt(0).toUpperCase()+f.state.slice(1));
 const delivery=acknowledged.state==='acknowledged'&&acknowledged.deliveryId!==d.id
  ?`<p class="delivery-row-acknowledgment">This delivery · ${deliveryAcknowledged.state==='acknowledged'
   ?`Oncall accepted it at ${stamp(deliveryAcknowledged.receiverAcceptedAt)}`:'Unknown · no valid Oncall receipt'}</p>`:'';
 return `<dl class="drill-lines">${fact('Acknowledged',acknowledged,'no valid Oncall receipt',`Oncall accepted it${acknowledged.deliveryId!==d.id?' · this incident\'s first alert':''}`)}${fact('Received',received,'Oncall doesn\'t report it',word(received))}${fact('Responded',responded,'Oncall doesn\'t report it',word(responded))}</dl>${delivery}`;
};
// Use the saved IDs. One event can have several deliveries. A recovery is a new event for the same incident.
// Provider notices and slow responses also have a correlation key, so only incident events label it as such.
const incidents={trigger:'Incident opened',reminder:'Incident reminder',recovery:'Incident recovery'};
const channels={email:'Email',slack:'Slack',webhook:'Webhook'};
const reference=(name,id)=>`<div><dt>${name} ID</dt><dd><samp>${escape(id)}</samp></dd></div>`;
function record(d,incident,test){
 const e=d.event,whenLabel=incident||(test?'Test requested':'Event time');
 return `<dl class="sent-record">
  ${Number.isFinite(e.observedAt)?`<div><dt>${escape(whenLabel)}</dt><dd>${stamp(e.observedAt,eventTime)}</dd></div>`:''}
  ${test?'<div><dt>Purpose</dt><dd>This test did not change a monitor or incident.</dd></div>':''}
  ${incident&&e.explanation?`<div><dt>Event reason</dt><dd>${escape(e.explanation)}</dd></div>`:''}
  <div><dt>Attempts</dt><dd>${escape(d.attempts)}</dd></div>
  ${!test&&e.monitorId?reference('Monitor',e.monitorId):''}
  ${incident&&e.incidentKey?reference('Incident',e.incidentKey):''}
  ${reference('Event',d.eventId)}
  ${reference('Destination',d.destinationId)}
  ${reference('Delivery',d.id)}
 </dl>`;
}
function row(d,notes){
 const [tone,word]=pill(d,notes),drill=d.event.eventType==='uptime.notification.drill',test=drill||d.event.kind==='test';
 const incident=!test&&incidents[d.event.kind],title=drill?'Test message (drill)':test?'Test message':d.event.title;
 return `<li class="sent-row" data-key="delivery-${escape(d.id)}"><details><summary><span class="sent-what">
  <strong>${incident?'Incident · ':''}${escape(title)}</strong>
  <small><time datetime="${escape(new Date(d.createdAt).toISOString())}">${escape(when(d.createdAt))}</time> · ${escape(channels[d.kind])} · ${escape(d.destinationName)}</small>
 </span><span class="ui-pill ${escape(tone)}">${escape(word)}</span></summary><div class="sent-body">
  <p>${escape(retryNote(d)??deliveryReason(d,notes))}</p>
  ${d.handoff?handoffLines(d):''}${d.status?`<p>Receiver response · <span>HTTP ${escape(d.status)}</span></p>`:''}
  ${d.responseExcerpt&&!d.handoff?`<pre class="webhook-response">${excerpt(d.responseExcerpt)}</pre>`:''}
  ${d.chain?chainLines(d.chain).map(line=>`<p>${escape(line)}</p>`).join(''):''}
  ${d.code==='mail_not_configured'?'<a href="/docs/notifications#add-a-destination">Set up email</a>':''}
  ${record(d,incident,test)}
 </div></details></li>`;
}
export function sentAlertsMarkup(notes){
 const sent=notes.deliveries,rest=sent.slice(NEWEST);
 return `<h2 id="sent-alerts-heading">Sent alerts</h2>${sent.length?`<p class="rows-note">Open a row for the cause. Match event IDs across destinations and incident IDs from alert to recovery.</p><ul class="sent-list">${sent.slice(0,NEWEST).map(d=>row(d,notes)).join('')}</ul>`:'<p class="rows-note">No alerts sent yet.</p>'}${rest.length?`<details class="all-sent" id="all-sent-alerts"><summary>All sent alerts</summary><ul class="sent-list">${rest.map(d=>row(d,notes)).join('')}</ul></details>`:''}<details class="scheduled-reports" id="scheduled-reports"><summary>Scheduled reports</summary><div id="report-schedule-controls" data-owned="report-schedules"></div></details><a class="sent-guide" href="/docs/notifications">Notification guide</a>`;
}
