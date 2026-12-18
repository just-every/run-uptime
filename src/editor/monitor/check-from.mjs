// The form's "Check from": a tick list of the owner's locations, one check of the monitor each (a probe, src/domain/policy.mjs).
// The engine runs at most three checks a monitor and two for a browser flow, so the list stops there and says so. A location
// already checking the monitor keeps its probe, so its history and slow-response settings stay with it. The monitor's own
// External check URL lives in the form's Advanced; empty, the monitor follows the one in Settings, live.
const PROBES=['local-a','local-b','local-c'];
// PROBE-001: the managed regions a public HTTP or keyword monitor can name instead of picking machines (src/domain/region.mjs). Each
// resolves, when saved, to a location its operator bound to the region and whose fresh signed contact verifies it now; a location's
// name and the place a connection seems to come from never place it.
export const REGION_CHOICES=[['na','North America'],['eu','Europe'],['apac','Asia-Pacific']];
export const REGION_LIMIT=3;
// What each region has: the active locations bound to it, how many of those verify now, and whether this hosted installation checks
// from it itself on Cloudflare (used when no bound location verifies there).
export function regionCapacity(overview,region){
 const rows=(overview.runner.runners??[]).filter(row=>!row.revokedAt),here=rows.filter(row=>!row.hosted&&row.binding?.region===region);
 const hosted=rows.some(row=>row.hosted&&(row.hostedRegions??[]).some(r=>r.region===region));
 return {locations:here.length,reporting:here.filter(row=>row.regionStatus?.live).length,hosted};
}
export const locationLimit=type=>type==='flow'?2:PROBES.length;
// The locations that have joined, in the console's order (src/domain/runner-registration.server.ts); one still waiting to join
// is left out, and the built-in one stands in until anything has joined.
export function liveRunners(overview){
 const active=(overview.runner.runners??[]).filter(row=>!row.revokedAt),joined=active.filter(row=>row.lastContactAt!==null);
 return joined.length?joined:active.slice(0,1);
}
// The probes for the ticked locations: each keeps the probe it had, a newly ticked one takes the first free probe.
export function assignmentsFor(definition,runnerIds){
 const had=new Map(Object.entries(definition.assignments??{}).filter(([,a])=>runnerIds.includes(a.runnerId)).map(([probe,a])=>[a.runnerId,probe]));
 const free=PROBES.filter(probe=>![...had.values()].includes(probe)),assignments={};
 for(const runnerId of runnerIds)assignments[had.get(runnerId)??free.shift()]={runnerId};
 const probes=Object.keys(assignments).sort();
 return {probes,assignments:Object.fromEntries(probes.map(probe=>[probe,assignments[probe]]))};
}
const hostOf=url=>{try{return new URL(url).hostname.replace(/^www\./,'')}catch{return ''}};
// The rule the code applies (src/domain/policy.mjs), in words: two locations must agree, or one while the external check still
// loads from it. Locations sharing a name are one network, as the engine counts them. A second location needs no external
// check unless the monitor has its own.
export function agreementText(names,host,own){
 const networks=[...new Set(names)];
 if(!networks.length)return 'Choose at least one location.';
 if(networks.length===1)return host?`Down when it fails from ${networks[0]} while ${host} still loads there.`:`Down when it fails from ${networks[0]}.`;
 return own&&host?`Down when it fails from 2 locations, or from 1 while ${host} still loads there.`:'Down when it fails from 2 locations.';
}
function regionText(capacity){
 if(!capacity.reporting&&capacity.hosted)return 'checked from Cloudflare there';
 if(!capacity.locations)return 'no location bound there yet';
 return capacity.reporting?`${capacity.reporting} verified`:`${capacity.locations} bound, none verified now`;
}
const element=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node};
// Fills the fieldset and returns what the save reads: the ticked runner IDs and the monitor's own External check URL.
export function mountCheckFrom(fieldset,{overview,definition,externalCheck,isNew}){
 const runners=(overview.runner.runners??[]).filter(row=>!row.revokedAt),live=liveRunners(overview),limit=locationLimit(definition.type);
 const assigned=definition.assignments?Object.values(definition.assignments).map(a=>a.runnerId):runners.filter(row=>row.builtIn).map(row=>row.runnerId);
 const ticked=new Set(isNew?live.slice(0,limit).map(row=>row.runnerId):assigned);
 // Every location but one still waiting to join (unless this monitor already checks from it); this computer's own location is
 // listed before its runner first reports in.
 const shown=runners.filter(row=>row.builtIn||row.hosted||row.lastContactAt!==null||ticked.has(row.runnerId)),names=shown.map(row=>row.networkLabel);
 // A name two locations share gets a short id, so the two can be told apart.
 const nameOf=row=>names.filter(name=>name===row.networkLabel).length>1?`${row.networkLabel} · ${row.runnerId.slice(5,9)}`:row.networkLabel;
 const legend=fieldset.querySelector('legend');fieldset.replaceChildren(legend);
 const list=element('div','location-picks');list.setAttribute('role','group');list.setAttribute('aria-labelledby','check-from-legend');legend.id='check-from-legend';
 for(const row of shown){
  const label=element('label','location-pick'),input=element('input');input.type='checkbox';input.name='locations';input.value=row.runnerId;input.checked=ticked.has(row.runnerId);
  label.append(input,element('span','location-pick-name',nameOf(row)));list.append(label);
 }
 const note=element('p','helper ui-helper location-limit',`Up to ${limit} locations per monitor.`);note.id='location-limit';
 const rule=element('p','agreement-rule helper ui-helper');rule.id='agreement-rule';rule.setAttribute('aria-live','polite');
 const more=element('p','probe-more');more.innerHTML='<a class="ui-link" href="/app/locations">Add a location</a>';
 // The form's own input in Advanced (editor.html); the agreement line below reads it.
 const form=fieldset.closest('form'),own=form.querySelector('#external-check-own');
 const interval=form.elements.intervalMinutes,privateMin=interval.min,workerInterval=form.querySelector('#worker-interval');
 own.placeholder=overview.runner.externalCheckUrl?`${overview.runner.externalCheckUrl} (from Settings)`:'';own.value=externalCheck?.own??'';
 // Regions: ticking any replaces the location list, and the monitor then follows the locations seen in them.
 const regions=element('div','region-picks');regions.setAttribute('role','group');regions.setAttribute('aria-labelledby','region-picks-label');
 const ownRegions=runners.some(row=>row.hosted&&row.hostedRegions?.length);
 const regionLabel=element('p','helper ui-helper region-picks-label',`Or check from regions (up to 3). Each region uses a location its operator bound there, verified by its signed contact; a name never places a location.${ownRegions?' Where none verifies, Uptime checks from Cloudflare in that region and records the data center of each result.':''}`);regionLabel.id='region-picks-label';
 for(const [value,text] of REGION_CHOICES){
  const label=element('label','region-pick'),input=element('input');input.type='checkbox';input.name='regions';input.value=value;input.checked=(definition.regions??[]).includes(value);
  label.append(input,element('span','region-pick-name',text),element('span','region-pick-capacity',` · ${regionText(regionCapacity(overview,value))}`));regions.append(label);
 }
 fieldset.append(list,note,rule,more,regionLabel,regions);
 const boxes=[...list.querySelectorAll('input[name=locations]')];
 const worker=runners.find(row=>row.hosted),workerBox=boxes.find(box=>box.value===worker?.runnerId);
 let locationsEdited=false;
 const update=()=>{
  const {checkType,networkScope,tlsTrustMode,credentialRef,url}=form.elements;
  const privateNetwork=networkScope.value==='private'&&['http','tcp'].includes(checkType.value);
  if(worker&&isNew&&!locationsEdited){
   const target=url.value.trim(),selfCheck=URL.canParse(target)&&new URL(target).origin===location.origin;
   const publicHttp=checkType.value==='http'&&networkScope.value==='public'&&tlsTrustMode.value==='default'&&!credentialRef.value.trim()&&!selfCheck;
   const defaults=publicHttp?[worker]:live.filter(row=>!privateNetwork||!row.hosted).slice(0,limit);
   for(const box of boxes)box.checked=defaults.some(row=>row.runnerId===box.value);
  }
  if(privateNetwork&&workerBox)workerBox.checked=false;
  const regionBoxes=[...regions.querySelectorAll('input[name=regions]')],regionable=['http','keyword'].includes(checkType.value)&&networkScope.value==='public';
  regionLabel.hidden=regions.hidden=!regionable;
  const picked=regionable?regionBoxes.filter(box=>box.checked):[];
  for(const box of regionBoxes)box.disabled=!box.checked&&picked.length>=REGION_LIMIT;
  if(picked.length){
   for(const box of boxes)box.disabled=true;list.setAttribute('aria-disabled','true');
   rule.textContent=picked.length===1?'Down when it fails from this region while the external check still loads there.':'Down when it fails from 2 of the selected regions.';
   return;
  }
  list.removeAttribute('aria-disabled');
  const chosen=boxes.filter(box=>box.checked),full=chosen.length>=limit;
  const locations=chosen.map(box=>shown.find(row=>row.runnerId===box.value));
  const includesWorker=locations.some(row=>row.hosted);
  interval.min=includesWorker?'1':privateMin;
  workerInterval.hidden=!includesWorker;
  if(includesWorker)interval.setAttribute('aria-describedby',workerInterval.id);
  else interval.removeAttribute('aria-describedby');
  for(const box of boxes)box.disabled=(privateNetwork&&box===workerBox)||(!box.checked&&full);
  note.classList.toggle('is-full',full);
  rule.textContent=agreementText(locations.map(row=>row.networkLabel),hostOf(own.value.trim()||overview.runner.externalCheckUrl),Boolean(own.value.trim()));
 };
 list.addEventListener('change',()=>{locationsEdited=true;update()});
 regions.addEventListener('change',update);
 own.addEventListener('input',update);
 if(worker){
  form.addEventListener('input',event=>{if(['url','credentialRef'].includes(event.target.name))update()});
  form.addEventListener('change',event=>{if(['checkType','networkScope','tlsTrustMode'].includes(event.target.name))update()});
 }
 update();
 // `update` again once the form enables its controls, so a full list keeps its unticked locations disabled.
 return {regions:()=>regions.hidden?[]:[...regions.querySelectorAll('input[name=regions]:checked')].map(box=>box.value),runnerIds:()=>boxes.filter(box=>box.checked).map(box=>box.value),ownUrl:()=>own.value.trim(),update};
}
