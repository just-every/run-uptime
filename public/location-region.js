import {escape} from './console-format.js';
import {confirmDestination,containModalKeyboard,dialogFocusReturn} from './notification-dialogs.js';
// PROBE-001 on the Locations page: what an operator bound a location to and whether the installation verifies it now. A region is
// verified only by the operator's binding and the runner's fresh signed contact from an address bound as its egress; a name and
// the place the edge says a connection arrives from decide nothing (that place is shown beside the verdict, labelled as such).
// Kept in step with src/domain/region.mjs, which the console's static modules cannot import.
export const REGION_CHOICES=[['na','North America'],['eu','Europe'],['apac','Asia-Pacific']];
// A hosted installation checks from its own regions on Cloudflare (src/domain/region-probe-status.ts); its Worker row says so, and
// says which regions still need a location an operator runs.
function hostedNote(runner){
 const regions=runner.hostedRegions??[],refused=regions.filter(r=>!r.live);
 if(!regions.length)return '';
 const names=regions.map(r=>r.regionLabel),list=names.length>1?`${names.slice(0,-1).join(', ')} and ${names.at(-1)}`:names[0];
 return `<span class="location-region" data-state="hosted" data-region="${escape(regions.filter(r=>r.live).map(r=>r.region).join(' '))}">Checks public HTTP and keyword monitors from ${escape(list)} itself, on Cloudflare in each region: every result records the data center it ran in, and one from outside its region is refused. These checks share Cloudflare's addresses, so they cannot be allowlisted. Regions are North America, Europe and Asia-Pacific only; Asia-Pacific here is Hong Kong, Seoul, Osaka, Tokyo and Singapore, not Oceania. To check from anywhere else, a fixed address or a private network, add a location you run and choose it as a location, not a region.${refused.map(r=>` ${escape(r.regionLabel)}: ${escape(r.reason)}`).join('')}</span>`;
}
export function regionNote(runner){
 if(runner.hosted)return hostedNote(runner);
 if(runner.lastContactAt===null)return '';
 const b=runner.binding,s=runner.regionStatus??{state:'unbound',reason:''},place=runner.contactPlace?.country?` Contact origin ${runner.contactPlace.country} (the edge's reading; it selects nothing).`:'';
 if(!b)return `<span class="location-region" data-state="unbound" data-region="">No region binding: its region is not verified. ${escape(s.reason)}${escape(place)}</span>`;
 const head=s.live?`Verified for ${b.regionLabel}`:`Bound to ${b.regionLabel}, not verified`;
 return `<span class="location-region" data-state="${escape(s.state)}" data-region="${escape(s.live?runner.region:'')}">${escape(head)} · network ${escape(b.network)} · egress ${escape(b.egress.join(', '))} · bound until ${escape(new Date(b.until).toISOString().slice(0,10))}. ${escape(s.reason)}${escape(place)}</span>`;
}
export const regionButtons=runner=>runner.hosted||runner.lastContactAt===null?'':`<button type="button" class="ui-link" data-bind="${escape(runner.runnerId)}">${runner.binding?'Change region':'Bind region'}<span class="ui-visually-hidden"> of ${escape(runner.networkLabel)}</span></button>${runner.binding?`<button type="button" class="ui-link" data-unbind="${escape(runner.runnerId)}">Clear region<span class="ui-visually-hidden"> of ${escape(runner.networkLabel)}</span></button>`:''}`;
export function bindDialog({runner,api,action,refresh}){
 if(!runner)return;
 const returnFocus=dialogFocusReturn(),dialog=document.createElement('dialog'),b=runner.binding;dialog.className='editor notification-dialog';
 dialog.innerHTML=`<form><h2 id="bind-region-heading">Bind ${escape(runner.networkLabel)} to a region</h2>`
  +`<p class="ui-helper">You attest where this location's checks leave from. Uptime then verifies it on every signed contact: the address it connects from must be one of the egress addresses below. A name or the place a connection seems to come from never selects a region.</p>`
  +`<label>Region<select name="region" required>${REGION_CHOICES.map(([value,label])=>`<option value="${value}"${b?.region===value?' selected':''}>${label}</option>`).join('')}</select></label>`
  +`<label>Network these checks leave from<input name="network" maxlength="80" required value="${escape(b?.network??'')}"></label>`
  +`<label>Egress addresses, one per line (an address or a range such as 198.51.100.0/24)<textarea name="egress" rows="3" required>${escape((b?.egress??[]).join('\n'))}</textarea></label>`
  +`<label>Valid for days<input name="days" type="number" min="1" max="365" step="1" required value="90"></label><p class="edit-error" role="alert" id="bind-region-error"></p>`
  +`<div class="buttons"><button type="button" class="secondary" data-cancel>Cancel</button><button type="submit" class="primary">Save binding</button></div></form>`;
 dialog.id='bind-region-dialog';dialog.setAttribute('aria-labelledby','bind-region-heading');document.body.append(dialog);containModalKeyboard(dialog);
 const form=dialog.querySelector('form');
 dialog.querySelector('[data-cancel]').onclick=()=>dialog.close();
 form.onsubmit=async event=>{
  event.preventDefault();
  const egress=form.elements.egress.value.split(/[\s,]+/).filter(Boolean),body={region:form.elements.region.value,network:form.elements.network.value,egress,days:Number(form.elements.days.value)};
  const problem=dialog.querySelector('#bind-region-error');problem.textContent='';
  // A refusal stays in the dialog beside the fields, with the reason the server gave.
  const result=await action(async()=>{try{return await api(`/api/runners/${encodeURIComponent(runner.runnerId)}/binding`,'POST',body)}catch(error){problem.textContent=error.message;throw error}},{pending:'Saving the region binding…',success:'Region binding saved. It verifies on the location\'s next signed contact.'});
  if(result.ok)dialog.close();
 };
 dialog.addEventListener('close',()=>{dialog.remove();returnFocus();refresh()},{once:true});
 dialog.showModal();form.elements.network.focus();
}
export function clearBinding({runner,api,action}){
 confirmDestination({title:`Clear the region of ${runner?.networkLabel??'this location'}?`,explanation:'Monitors that check from its region read Unknown there until another location is bound and verified.',button:'Clear region',tone:'danger',
  onConfirm:()=>action(()=>api(`/api/runners/${encodeURIComponent(runner.runnerId)}/binding`,'DELETE'),{pending:'Clearing the region…',success:'Region cleared.'})});
}
