import {dialogFocusReturn} from './notification-dialogs.js';
import {installationZone} from './installation-zone.js';
const field=(root,name)=>root.querySelector(`[name="${name}"]`);
const defaults='{"monitor":"*monitorFriendlyName*","type":"*alertType*","details":"*alertDetails*","event":"{{event.id}}"}';
// What a text message company is sent: who gets it, and one line such as “Down: Shop. https://…”.
const TEXT_MESSAGE='{{alert.name}}: {{monitor.name}}. {{console.url}}';
const textMessage=(mode,to)=>mode==='json'?JSON.stringify({to,text:TEXT_MESSAGE}):{to,text:TEXT_MESSAGE};
function savedTextMessage(config){
 if(!config||config.method!=='POST'||!['json','form'].includes(config.mode)||config.headerNames.some(name=>name!=='authorization'))return null;
 let fields;try{fields=config.mode==='json'?JSON.parse(config.template):config.template}catch{return null}
 return fields&&Object.keys(fields).sort().join(',')==='text,to'&&fields.text===TEXT_MESSAGE&&typeof fields.to==='string'&&!/[{}*]/.test(fields.to)?fields.to:null;
}
export function showWebhookPreview(value){
 const returnFocus=dialogFocusReturn(),dialog=document.createElement('dialog');dialog.className='editor notification-dialog webhook-preview';dialog.setAttribute('aria-labelledby','webhook-preview-title');
 const heading=document.createElement('h2');heading.id='webhook-preview-title';heading.textContent='Request preview';heading.tabIndex=-1;dialog.append(heading);
 const help=document.createElement('p');help.textContent='Sample events only. Destination URLs are visible here; header secrets and signatures are masked. The selected method, payload and parameter encoding match delivery.';dialog.append(help);
 for(const warning of value.warnings??[]){const p=document.createElement('p');p.className='ui-callout warning';p.textContent=`${warning.variable}: ${warning.reason}`;dialog.append(p)}
 for(const sample of value.samples){const section=document.createElement('section'),title=document.createElement('h3'),pre=document.createElement('pre');title.textContent=sample.kind.charAt(0).toUpperCase()+sample.kind.slice(1);pre.textContent=JSON.stringify(sample.request,null,2);section.append(title,pre);dialog.append(section)}
 const close=document.createElement('button');close.type='button';close.textContent='Close preview';close.onclick=()=>dialog.close();dialog.append(close);dialog.onclose=()=>{dialog.remove();returnFocus()};document.body.append(dialog);dialog.showModal();dialog.scrollTop=0;heading.focus({preventScroll:true});
}
export function mountWebhookEditor(form,{destination,api}){
 const panel=document.createElement('section');panel.className='webhook-editor';
 panel.innerHTML=`<h3>Webhook request</h3><label>Request format<select name="webhookFormat"><option value="default">Default signed JSON envelope</option><option value="text">Text message (to, text)</option><option value="custom">Custom request template</option><option value="oncall">Oncall handoff</option></select></label>
 <div data-text-webhook hidden><label>Phone number<input name="textTo" autocomplete="off" spellcheck="false" placeholder="+15550100100"></label><div class="webhook-pair"><label>Send as<select name="textMode"><option value="json">JSON body</option><option value="form">Form fields</option></select></label><label>Authorization header<input name="textAuthorization" type="password" autocomplete="off" spellcheck="false" placeholder="Bearer …"></label></div><p class="ui-helper" data-text-authorization-help></p><p class="ui-helper">Your text message company gets the fields <b>to</b> and <b>text</b>, such as “Down: Shop. https://…”. Send test sends one that reads like a real one and says that it is a test. Each text is sent once, because a second try could arrive twice: set reminders in the alert route. If your company names its fields otherwise, choose Custom request template next; it starts from this one.</p></div>
 <div data-oncall-webhook hidden><label>Source<input name="oncallSource" autocomplete="off" spellcheck="false" placeholder="intake:KEY_ID"></label><div class="webhook-pair"><label>Service ID<input name="oncallService" autocomplete="off" spellcheck="false"></label><label>Environment<input name="oncallEnvironment" autocomplete="off" spellcheck="false" placeholder="production"></label></div><label>Severity<select name="oncallSeverity"><option value="critical">Critical</option><option value="warning">Warning</option><option value="info">Info</option></select></label><label>Bearer token<input name="oncallToken" type="password" autocomplete="off" spellcheck="false"></label><p class="ui-helper" data-oncall-token-help></p><p class="ui-helper">Oncall receives confirmed incidents, reminders and recoveries. Tests are not sent.</p></div>
 <div data-custom-webhook hidden><div class="webhook-pair"><label>HTTP method<select name="webhookMethod"><option>POST</option><option>GET</option><option>PUT</option><option>PATCH</option></select></label><label>Delivery mode<select name="webhookMode"><option value="json">JSON body</option><option value="form">Form fields</option><option value="query">Query parameters</option></select></label></div>
 <label>Payload or parameter template<textarea name="webhookPayload" rows="5" spellcheck="false" maxlength="32768"></textarea></label><p class="ui-helper">JSON: use variables as values, or inside quoted strings for combined text. Form/query: use a JSON object of string fields. Values are escaped for their destination. GET sends query parameters and no body. <a href="/docs/webhooks" target="_blank" rel="noopener">Variables and examples</a></p>
 <label>Owner time zone<input name="webhookTimeZone" placeholder="America/Chicago"></label>
 <label>Custom header values (JSON)<textarea name="webhookHeaders" rows="3" autocomplete="off" spellcheck="false" placeholder='{"X-Api-Key":"enter locally"}'></textarea></label><p class="ui-helper" data-header-help>Up to 10 headers, 4 KiB total. Values are encrypted locally and omitted from archives. Use {{event.id}} for an idempotency header. They are masked after save. Enter {} to remove saved custom headers.</p>
 <label class="enabled-control"><input name="webhookSigning" type="checkbox" checked> Sign the exact request bytes with HMAC-SHA256</label><p class="ui-helper">When the receiver fails, a signed incident request is tried again for some minutes; an unsigned one is sent once. Send test shows what a custom request's receiver answers; a recipient can confirm receipt only with the default signed JSON envelope.</p></div>
 <div class="webhook-preview-controls"><button type="button" data-preview-webhook>Preview request</button><a href="/docs/webhooks" target="_blank" rel="noopener">Webhook guide</a></div>
 <details class="webhook-source"><summary>Import a saved UptimeRobot webhook definition</summary><p class="ui-helper">Use a documented saved create payload. Opaque integration detail responses and unsupported delivery combinations are refused. Source header values are discarded; enter them again locally.</p><label>Saved webhook JSON<textarea name="webhookImport" rows="4" spellcheck="false"></textarea></label><button type="button" data-import-webhook>Read source definition</button></details><p class="form-error" role="alert" data-webhook-error></p><ul class="webhook-differences" data-webhook-differences></ul>`;
 form.querySelector('.enabled-control').before(panel);
 const config=destination?.webhookTemplate,oncall=config?.mode==='oncall',savedToken=oncall&&destination.credentialsAvailable!==false,savedTo=oncall?null:savedTextMessage(config);
 let format=oncall?'oncall':savedTo!==null?'text':config?'custom':'default';field(panel,'webhookFormat').value=format;
 if(savedTo!==null){field(panel,'textTo').value=savedTo;field(panel,'textMode').value=config.mode}
 panel.querySelector('[data-text-authorization-help]').textContent=savedTo!==null&&config.headerNames.length?'Saved. Leave blank to keep it.':'From your text message company. Stored encrypted; not shown again.';
 if(oncall){field(panel,'oncallSource').value=config.template.source;field(panel,'oncallService').value=config.template.service;field(panel,'oncallEnvironment').value=config.template.environment;field(panel,'oncallSeverity').value=config.template.severity}
 field(panel,'webhookMethod').value=oncall?'POST':config?.method??'POST';field(panel,'webhookMode').value=oncall?'json':config?.mode??'json';field(panel,'webhookPayload').value=config&&!oncall?(config.mode==='json'?config.template:JSON.stringify(config.template,null,2)):defaults;field(panel,'webhookTimeZone').value=config?.timeZone??installationZone();field(panel,'webhookSigning').checked=destination?.webhookSigning!==false;
 if(config?.headerNames.length&&!oncall)panel.querySelector('[data-header-help]').textContent=`Saved header names: ${config.headerNames.join(', ')}. Values are masked. Leave blank to keep them; enter a complete JSON object to replace them, or {} to remove them.`;
 let importedNames;
 const error=message=>{const node=panel.querySelector('[data-webhook-error]');node.textContent=message;if(message)node.scrollIntoView({block:'nearest'})};
 // A saved bearer is kept only while this destination is already an Oncall handoff with its credentials available.
 const tokenSaved=()=>savedToken;
 const enabled=()=>{const visible=(destination?.kind??form.elements.kind?.value)==='webhook';panel.hidden=!visible;const next=field(panel,'webhookFormat').value,custom=next==='custom',handoff=next==='oncall',texting=next==='text';
  // The custom template starts from the text message, for a company that names its fields otherwise.
  if(custom&&format==='text'){const mode=field(panel,'textMode').value,made=textMessage(mode,field(panel,'textTo').value.trim());field(panel,'webhookMethod').value='POST';field(panel,'webhookMode').value=mode;field(panel,'webhookPayload').value=mode==='json'?made:JSON.stringify(made,null,2);field(panel,'webhookSigning').checked=false}
  format=next;panel.querySelector('[data-text-webhook]').hidden=!texting;for(const input of panel.querySelectorAll('[data-text-webhook] input,[data-text-webhook] select'))input.disabled=!visible||!texting;panel.querySelector('[data-custom-webhook]').hidden=!custom;panel.querySelector('[data-oncall-webhook]').hidden=!handoff;panel.querySelector('.webhook-source').hidden=handoff;
  for(const input of panel.querySelectorAll('[data-custom-webhook] input,[data-custom-webhook] select,[data-custom-webhook] textarea,.webhook-source textarea,.webhook-source button'))input.disabled=!visible||handoff||input.closest('[data-custom-webhook]')&&!custom;
  for(const input of panel.querySelectorAll('[data-oncall-webhook] input,[data-oncall-webhook] select'))input.disabled=!visible||!handoff;
  panel.querySelector('[data-oncall-token-help]').textContent=tokenSaved()?'Saved. Leave blank to keep it.':'From your Oncall routed key. Stored encrypted; not shown again.'};
 field(panel,'webhookFormat').onchange=enabled;field(panel,'webhookMethod').onchange=()=>{if(field(panel,'webhookMethod').value==='GET')field(panel,'webhookMode').value='query'};
 const read=()=>{
  if(panel.hidden)return {};
  if(field(panel,'webhookFormat').value==='default')return {webhookTemplate:null};
  if(field(panel,'webhookFormat').value==='text'){
   const to=field(panel,'textTo').value.trim(),mode=field(panel,'textMode').value,authorization=field(panel,'textAuthorization').value.trim(),kept=savedTo!==null&&config.headerNames.length>0;
   if(!to||/[{}*]/.test(to))throw Error('Enter the phone number that gets the text.');
   return {webhookTemplate:{version:1,method:'POST',mode,template:textMessage(mode,to),headerNames:authorization||kept?['authorization']:[],timeZone:config?.timeZone??installationZone()},webhookSigning:false,...(authorization?{webhookHeaders:{authorization}}:{})};
  }
  if(field(panel,'webhookFormat').value==='oncall'){
   const text=name=>field(panel,name).value.trim(),token=text('oncallToken').replace(/^Bearer\s+/i,'').trim();
   if(!token&&!tokenSaved())throw Error('Enter the bearer token from your Oncall routed key.');
   return {webhookTemplate:{version:1,method:'POST',mode:'oncall',template:{source:text('oncallSource'),service:text('oncallService'),environment:text('oncallEnvironment'),severity:field(panel,'oncallSeverity').value},headerNames:['authorization'],...(oncall?{timeZone:config.timeZone}:{})},webhookSigning:true,...(token?{webhookHeaders:{authorization:'Bearer '+token}}:{})};
  }
  const raw=field(panel,'webhookHeaders').value.trim(),headers=raw?JSON.parse(raw):undefined;
  if(headers!==undefined&&(!headers||typeof headers!=='object'||Array.isArray(headers)||Object.values(headers).some(v=>typeof v!=='string')))throw Error('Custom headers must be a JSON object of string values.');
  const mode=field(panel,'webhookMode').value;
  const webhookTemplate={version:1,method:field(panel,'webhookMethod').value,mode,template:mode==='json'?field(panel,'webhookPayload').value:JSON.parse(field(panel,'webhookPayload').value),headerNames:headers?Object.keys(headers):importedNames??config?.headerNames??[],timeZone:field(panel,'webhookTimeZone').value.trim()};
  return {webhookTemplate,webhookSigning:field(panel,'webhookSigning').checked,...(headers!==undefined?{webhookHeaders:headers}:{})};
 };
 panel.querySelector('[data-preview-webhook]').onclick=async()=>{error('');try{const values=read(),url=form.elements.url?.value.trim();if(url)values.url=url;const path=destination?`/api/notifications/destinations/${encodeURIComponent(destination.id)}/preview`:'/api/notifications/webhook-preview';showWebhookPreview(await api(path,'POST',values))}catch(e){error(e.message)}};
 panel.querySelector('[data-import-webhook]').onclick=async()=>{error('');try{
  const proposal=await api('/api/notifications/webhook-import-preview','POST',JSON.parse(field(panel,'webhookImport').value));form.elements.name.value=proposal.name;form.elements.url.value=proposal.url;field(panel,'webhookFormat').value='custom';field(panel,'webhookMethod').value=proposal.webhookTemplate.method;field(panel,'webhookMode').value=proposal.webhookTemplate.mode;field(panel,'webhookPayload').value=proposal.webhookTemplate.mode==='json'?proposal.webhookTemplate.template:JSON.stringify(proposal.webhookTemplate.template,null,2);field(panel,'webhookTimeZone').value=proposal.webhookTemplate.timeZone;field(panel,'webhookHeaders').value='';importedNames=proposal.headerNames;field(panel,'webhookImport').value='';panel.querySelector('[data-header-help]').textContent=importedNames.length?`Re-enter these header values locally as JSON: ${importedNames.join(', ')}.`:'No custom source headers.';
  const list=panel.querySelector('[data-webhook-differences]');list.replaceChildren();for(const text of [...proposal.differences,...proposal.warnings.map(w=>`${w.variable}: ${w.reason}`)]){const li=document.createElement('li');li.textContent=text;list.append(li)}enabled();
 }catch(e){error(e.message)}};
 enabled();
 return {read,update:enabled,clear:()=>{for(const text of panel.querySelectorAll('textarea'))text.value='';panel.remove()}};
}
