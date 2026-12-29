import assert from 'node:assert/strict';
import {refreshVisibleOverview} from './plain-monitor-text-support.mjs';

// The linked manual check moves from 29th to 30th when a check is overdue.
// Its late result plus one missed interval push the link outside the newest 30.
export async function proveLinkedCheck(context,origin){
 const start=Date.UTC(2026,0,1,10),minute=60000,due=start+28*minute;
 const definition={name:'Fictional site',url:'https://fictional.example/',type:'http',enabled:true,intervalMs:minute,timeoutMs:5000,retries:0,probes:['east'],assertions:{status:200},failureQuorum:1};
 const slot=(id,due_at,manual=0,delay=0)=>{
  const startedAt=due_at+delay;
  return {id,definition,revision:1,manual,due_at,status:'complete',missed_count:Math.floor(delay/minute),
   observations:[{probe:'east',attempt:0,outcome:'pass',startedAt,completedAt:startedAt+100,durationMs:100,status:200,checks:[]}]};
 };
 const initial=[slot('other',start+90000,1),slot('linked',start+30000,1),...Array.from({length:28},(_,i)=>slot('s'+i,start+i*minute))];
 const result=[slot('late',due,0,65000),...initial];
 const shorter=result.filter(s=>s.id!=='other');
 const overview=await (await context.request.get(origin+'/api/overview')).json();
 for(const width of [1440,390]){
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try{
   await page.setViewportSize({width,height:844});
   let now=due-1000,slots=initial;
   await page.route(url=>url.origin===origin&&url.pathname==='/api/overview',route=>{
    const observedAt=Math.max(...slots.filter(s=>!s.manual).map(s=>s.observations[0].completedAt));
    const monitor={id:'fictional-site',definition,revision:1,state:{state:'Healthy',regions:[{probe:'east',observedAt}]},availability:{lastCheckAt:observedAt},nextDue:slots===initial?due:due+125000};
    return route.fulfill({json:{...overview,now,monitors:[monitor]}});
   });
   await page.route(origin+'/api/monitors/fictional-site/*',route=>{
    const answers={history:slots,revisions:[{revision:1,start,definition}],incidents:[],'alert-route':{readyCount:0,recipients:[]}};
    return route.fulfill({json:answers[new URL(route.request().url()).pathname.split('/').at(-1)]});
   });
   await page.goto(origin+'/app/monitors/fictional-site#history-linked');
   const summary=page.locator('#history-linked'),rows=page.locator('.check-list > *, #linked-check > details');
   await summary.waitFor();
   await summary.focus();
   const original=await summary.elementHandle();
   const retained=async(rank,open,focus='history-linked')=>{
    assert.equal(await summary.count(),1);
    assert.ok(await summary.evaluate((node,first)=>node===first,original),'same linked summary at '+width);
    assert.equal(await summary.evaluate(node=>node.parentElement.open),open);
    assert.equal(await page.evaluate(()=>document.activeElement.id),focus);
    if(focus==='history-linked')assert.ok(await summary.evaluate(node=>{
     const rect=node.getBoundingClientRect();
     return rect.top>=0&&rect.bottom<=innerHeight;
    }),'focused linked check visible at rank '+rank+' at '+width);
    assert.equal(await page.locator('.check-list > *').count(),30);
    assert.equal(await rows.nth(rank-1).getAttribute('data-slot'),'linked');
    assert.equal(await page.locator('#linked-check').count(),Number(rank>30));
    assert.match(await summary.textContent(),/Passed.*Manual check complete/);
   };
   const refresh=async(time,history)=>{
    now=time;slots=history;
    await refreshVisibleOverview(page);
    await page.locator(`.check-list[data-now="${now}"]`).waitFor();
   };
   await retained(29,true);
   await refresh(due+35000,initial);
   await retained(30,true);
   assert.equal(await page.locator('.slot-overdue').getAttribute('data-first'),String(due));
   const open=width===1440;
   if(!open)await page.keyboard.press('Space');
   await retained(30,open);
   await refresh(due+66000,result);
   await retained(31,open);
   assert.equal(await page.locator('.slot-overdue').count(),0);
   assert.equal(await rows.first().getAttribute('data-due'),String(due));
   assert.match(await rows.first().locator('#history-late').textContent(),/Passed.*ran 1\smin 5\ss late/);
   assert.equal(await page.locator('.slot-missed[data-count="1"]').getAttribute('data-first'),String(due+minute));
   await refresh(due+71000,result);
   await retained(31,open);
   // Toggle in Linked check, move back into the list, then tab away before crossing again.
   await page.keyboard.press('Space');
   await refresh(due+76000,shorter);
   await retained(30,!open);
   await page.keyboard.press('Shift+Tab');
   await retained(30,!open,'history-s1');
   await refresh(due+81000,result);
   await retained(31,!open,'history-s1');
   assert.deepEqual(errors,[]);
  }finally{await page.close()}
 }
}
