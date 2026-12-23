import {escape,icon} from '../console-format.js';
// When Uptime itself stops (Settings › Alerts, owner only): the address of a heartbeat service elsewhere that Uptime calls while
// its checks and alerts work (GET and POST /api/outside-watcher, src/domain/outside-watcher.server.ts). The address is a secret,
// so the card shows the service's host name only and the field stays empty. An address that an agent proposed waits here for the
// owner's yes. The card fills itself (data-owned), so a typed address survives the console's refresh.
const lines={missing:'Nobody is told when Uptime itself stops.',waiting:'Not called yet.',working:'Working.',failing:'Not working.',silent:'Uptime does not call it at the moment.',unreadable:'Not working.'};
export function mountOutsideWatcher(card,{api}){
 let view=null,readAt=0,busy=false;
 card.innerHTML=`<div class="card-head"><h2 id="outside-watcher-heading">When Uptime itself stops</h2><p class="saved" id="outside-watcher-saved" role="status"></p></div><div id="outside-watcher-state"><p class="rows-note">Reading…</p></div><form id="outside-watcher-form" novalidate><label for="outside-watcher-url" class="ui-visually-hidden">Address of the outside service</label><div class="field-row"><input id="outside-watcher-url" name="url" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://" aria-describedby="outside-watcher-help outside-watcher-failure"><button type="submit" class="primary">Save</button></div></form><p class="ui-helper" id="outside-watcher-help">Create a check for Uptime at a heartbeat service that runs elsewhere, with a grace of at least 20 minutes, and enter the address it gives you. Uptime calls that address while its checks and alerts work. When the calls stop, that service tells you. <a href="/docs/resilient-monitoring#when-uptime-itself-fails">How it works</a></p><p class="settings-failure" id="outside-watcher-failure" role="alert" hidden></p>`;
 const state=card.querySelector('#outside-watcher-state'),form=card.querySelector('form'),input=form.elements.url,button=form.querySelector('button'),saved=card.querySelector('#outside-watcher-saved'),failure=card.querySelector('#outside-watcher-failure');
 function show(){
  const own=view.addresses.find(row=>row.setBy==='settings'),host=view.addresses.find(row=>row.setBy==='host');
  const names=[...(host?[`${host.host} (set by whoever hosts Uptime)`]:[]),...(own?.host?[own.host]:[])];
  const alarm=['missing','failing','unreadable','silent'].includes(view.state);
  const each=view.addresses.length>1&&new Set(view.addresses.map(row=>row.state)).size>1?view.addresses.map(row=>`${row.host??'The address set here'}: ${lines[row.state].toLowerCase()}`).join(' '):'';
  state.innerHTML=`${view.proposed?`<p class="ui-callout" data-watcher-proposed><span>An agent proposed ${escape(view.proposed.host)}. Uptime does not call it until you say yes. <button type="button" class="ui-link" data-watcher-accept>Use it</button> <button type="button" class="ui-link" data-watcher-dismiss>Dismiss</button></span></p>`:''}<p class="${alarm?'ui-callout warning':'rows-note'}" data-watcher-state="${view.state}"><span>${escape(names.length?`${names.join(' and ')}. ${lines[view.state]} `:'')}${escape(each||view.explanation)}${own?` <button type="button" class="ui-link" data-watcher-remove>Stop calling ${escape(own.host??'it')}</button>`:''}</span></p>`;
  button.textContent=own?'Replace':'Save';
 }
 async function read(){try{view=await api('/api/outside-watcher');readAt=Date.now();show()}catch(error){if(!view)state.innerHTML=`<p class="settings-failure">This could not be read: ${escape(error.message)}</p>`}}
 async function send(body){
  if(busy)return;busy=true;button.disabled=true;saved.textContent='Saving…';failure.hidden=true;input.removeAttribute('aria-invalid');
  try{view=await api('/api/outside-watcher','POST',body);if('url' in body)input.value='';saved.innerHTML=`${icon('check')}Saved`;show()}
  catch(error){saved.textContent='';failure.textContent=`Not saved: ${error.message.replace(/\.$/,'')}.`;failure.hidden=false;if(body.url)input.setAttribute('aria-invalid','true');void read()}
  finally{busy=false;button.disabled=false}
 }
 form.onsubmit=event=>{event.preventDefault();void send({url:input.value})};
 state.addEventListener('click',event=>{
  if(event.target.closest('[data-watcher-accept]'))void send({accept:view.proposed.proposedAt});
  if(event.target.closest('[data-watcher-dismiss]'))void send({dismiss:view.proposed.proposedAt});
  if(event.target.closest('[data-watcher-remove]'))void send({url:null});
 });
 void read();
 // The console refreshes every five seconds; what this card shows changes every few minutes at most.
 return {update(){if(!busy&&view&&Date.now()-readAt>30000&&!state.contains(document.activeElement)){readAt=Date.now();void read()}}};
}
