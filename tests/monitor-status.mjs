import assert from 'node:assert/strict';
import {ago} from '../public/console-format.js';
import {statusCard} from '../public/monitor-status-line.js';
import {windowMetrics} from '../src/domain/availability.server.ts';

// Render the same overview sample before and after the page learns when the monitor was created.
const minute=60000,day=1440*minute,now=Date.now()-30000,start=now-day/2;
function card(up,{down=0,paused=0,maintenance=0,seen={start},state='Healthy',readUnavailable=false,checking}={}){
 const last24h=windowMetrics(up,down,day,paused,maintenance);
 const monitor={definition:{enabled:true},state:{state},checking,availability:{last24h,lastCheckAt:last24h.observedMs?now-minute:null}};
 return statusCard(monitor,{data:{now,runner:{}},seen,readUnavailable}).replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
}
const sparse=card(3*minute);
assert.match(sparse,/^Up .*100% passing · since .*Based on 3 min observed · Unknown for 11 h 57 min/);
const full=card(720*minute);
assert.match(full,/100% passing · since .*12 h observed/);
assert.doesNotMatch(full,/Unknown/);
assert.doesNotMatch(card(720*minute,{seen:{}}),/Unknown for|since/);

// An edit can leave current health Unknown while earlier observations still count.
const revisions=[{revision:2,start:now-minute},{revision:1,start}];
const edited=card(600*minute,{state:'Unknown',seen:{start,revisions},paused:60*minute,maintenance:55*minute});
assert.ok(edited.includes(ago(now-minute,now)));
assert.match(edited,/100% passing · since .*10 h observed · Unknown for 5 min/);
assert.doesNotMatch(card(3*minute,{seen:{start,revisions:[{revision:2,start}]}}),/Unknown for|since/);
assert.match(card(2*minute,{state:'Failing',down:minute}),/^Down.*66\.66% passing .*3 min observed · Unknown for 11 h 57 min/);
assert.match(card(day-5*minute,{seen:{start:now-2*day}}),/100% passing · last 24 hours .*Unknown for 5 min/);
assert.doesNotMatch(card(715*minute+1),/Unknown for/);
assert.match(card(720*minute-1,{down:1}),/over 99\.99% passing/);
assert.doesNotMatch(card(0,{state:'Unknown'}),/passing/);
assert.doesNotMatch(card(minute,{readUnavailable:true}),/passing/);
assert.doesNotMatch(card(minute,{checking:{reporting:0,missing:[{name:'East'}]}}),/passing/);
