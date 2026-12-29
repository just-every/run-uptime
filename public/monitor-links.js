import {FOLD_IDS} from './monitor-folds.js';
// Links into a monitor's page: a fold's id (/app/monitors/<id>#alerts), or anything inside the page, such as an alert email's
// /app/monitors/<id>#incident-<key> (src/domain/notification-context.ts) or a check's #history-<slot>. A link opens the fold
// and every disclosure holding its target, then scrolls to it, on a fresh document and as a same-page link.
export const linkTarget=()=>{try{return decodeURIComponent(location.hash.slice(1))||null}catch{return null}};
// ui.hash is consumed by the first scroll. Keep linked evidence selected across subsequent
// reads until the address changes. Undo only disclosures the link itself opened.
export function selectLink(ui){
 const target=linkTarget();
 ui.hash=target;ui.settle=null;
 const checkId=target?.startsWith('history-')&&target!=='history-strip'?target.slice('history-'.length):null;
 if(ui.evidence?.id===target)return;
 if(ui.evidence?.openedRow)ui.evidence.openedRow.open=false;
 if(!checkId&&ui.openedHistory){ui.openedHistory.open=false;ui.openedHistory=null}
 ui.evidence=checkId||target?.startsWith('incident-')?{id:target,checkId}:null;
}
// A fold's panel mounts on its first open, through its own bind function.
export function openFold(page,id,{show=true}={}){
 const fold=page.area.querySelector(`details.fold#${CSS.escape(id)}`);if(!fold)return null;
 if(!page.ui.mounted.has(id)){page.ui.mounted.add(id);page.draw();page.folds.find(f=>f.id===id)?.mount?.(page.area,page.deps());if(id==='snapshots')countSnapshots(page)}
 if(show)fold.open=true;
 return fold;
}
// The snapshot count for its fold's summary, read once when the fold first opens.
function countSnapshots(page){
 page.api(`/api/monitors/${encodeURIComponent(page.m.id)}/failure-snapshots`).then(data=>{page.seen.snapshots={count:data.items.length,more:Boolean(data.next)};page.draw()},()=>{});
}
// Scrolls to the target, and again once the page's first reads have drawn (they fill the status card, the table and Recent
// checks above it, and would leave it out of view).
function bringIntoView(page,element){
 requestAnimationFrame(()=>element.isConnected&&element.scrollIntoView({block:'start'}));
 if(!page.ui.started||page.ui.reading?.size)page.ui.settle=element.id;
}
export function settleLink(page){
 const id=page.ui.settle;if(!id||page.ui.reading?.size)return;
 page.ui.settle=null;const element=document.getElementById(id);
 if(element&&page.area.contains(element))requestAnimationFrame(()=>element.scrollIntoView({block:'start'}));
}
// Hiding the previous incident status while a transition loads can move an
// open record out of view. Remember it only if the operator is still there.
export function rememberIncident(ui){
 const link=ui.evidence,target=link?.target;
 if(!target||link.checkId||!target.parentElement?.open)return;
 const {top,bottom}=target.getBoundingClientRect();
 if(top<innerHeight&&bottom>0)link.restore=target===document.activeElement?'focus':'scroll';
}
// Follow once per navigation or replacement of the target (a check crossing the list boundary,
// falling out of history, or returning after Retry). Ordinary refreshes leave disclosure state alone.
function followEvidence(page){
 const {area,ui,seen}=page,link=ui.evidence,check=link.checkId;
 const host=area.querySelector(check?'#raw-history':'#monitor-incidents'),answer=check?seen.timeline:seen.incidents;
 if(!host||answer===undefined)return;
 const summary=host.querySelector(`summary#${CSS.escape(link.id)}`);
 // A failed read can only show Retry. Only a successful list can say a record is missing.
 const target=answer===null?host:summary??host.querySelector(check?'#check-unavailable':'#incident-unavailable');
 const restore=document.activeElement===document.body&&link.restore;link.restore=null;
 if(!target||(!ui.hash&&!restore&&link.target===target))return;
 ui.hash=null;link.target=target;
 if(check){
  const all=host.closest('details');
  if(!all.open){all.open=true;ui.openedHistory=all}
 }else openFold(page,'incidents');
 const row=summary?.parentElement;
 if(row!==link.openedRow)link.openedRow=null;
 if(row&&!row.open){row.open=true;link.openedRow=row}
 if(restore==='focus')(summary??host.querySelector('[data-action="retry-read"]'))?.focus({preventScroll:true});
 bringIntoView(page,target);
}
// A target inside a fold not mounted yet is looked for with every fold's markup drawn once (probing); a target that comes
// with a read (an incident, a check) waits for the page's first reads before it gives up.
export function followLink(page){
 const {ui,area}=page,target=ui.hash;
 if(ui.evidence){followEvidence(page);return}
 if(!target)return;
 if(FOLD_IDS.includes(target)){
  if(!area.querySelector(`details.fold#${CSS.escape(target)}`)){if(ui.reading&&!ui.reading.size)ui.hash=null;return}
  ui.hash=null;bringIntoView(page,openFold(page,target));
  return;
 }
 const element=document.getElementById(target);
 if(!element||!area.contains(element)){
  if(!ui.probing&&page.folds.some(f=>!f.always&&!ui.mounted.has(f.id))){ui.probing=true;queueMicrotask(()=>page.draw())}
  else if(ui.reading&&!ui.reading.size){ui.hash=null;if(ui.probing){ui.probing=false;queueMicrotask(()=>page.draw())}}
  return;
 }
 ui.hash=null;
 const fold=element.closest('details.fold');
 if(ui.probing){ui.probing=false;if(fold&&!fold.open)openFold(page,fold.id,{show:false});else page.draw()}
 const found=document.getElementById(target);if(!found)return;
 for(let node=found;node&&node!==area;node=node.parentElement)if(node.localName==='details')node.open=true;
 bringIntoView(page,found);
}
