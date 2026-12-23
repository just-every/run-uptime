import {quietRule,wallClock,type ContactQuietHours} from './contact-quiet.ts'
import {union,type Span} from './source-history/segments.server.ts'

// The hours of the week in which an outage would be confirmed and every contact that can be sent to is held by quiet hours. A held
// contact counts as settled, so no fallback contact steps in either (notification-fallback.server.ts). This only informs.
type HeldContact={delayMinutes:number;quiet:ContactQuietHours[]}
export type Unheard={always:boolean;hours:string[];timeZone:string;later:{from:string;hours:string[]}[];text:string}
const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR,WEEK=7*DAY
const days=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'],mondayFirst=(day:number)=>(day+6)%7

/** When a rule is quiet between two whole hours, by the rule that holds the alarms. It can change only at the rule's own
 * edges, so each hour is read once, and minute by minute where the clocks change. */
function quietSpans(policy:ContactQuietHours,from:number,to:number):Span[]{
 const wall=wallClock(policy.timeZone),rule=quietRule(policy),spans:Span[]=[]
 let since:number|null=null,local=wall(from)
 for(let hour=from;hour<to;hour+=HOUR){
  const next=wall(hour+HOUR),steady=next.minute===(local.minute+60)%1440
  const minutes=steady?[0,...rule.edges.map(edge=>(edge-local.minute+1440)%1440).filter(m=>m>0&&m<60).sort((a,b)=>a-b)]:Array.from({length:60},(_,m)=>m)
  for(const m of minutes){
   const at=hour+m*MINUTE,quiet=rule.quiet(m?wall(at):local)
   if(quiet)since??=at
   else if(since!==null){spans.push([since,at]);since=null}
  }
  local=next
 }
 if(since!==null)spans.push([since,to])
 return spans
}
const shared=(a:Span[],b:Span[])=>a.flatMap(([x,y])=>b.map(([s,e]):Span=>[Math.max(x,s),Math.min(y,e)])).filter(([s,e])=>e>s)
/** The spans of confirmation times for which each contact, after its own delay, meets quiet hours. */
function unheardSpans(contacts:HeldContact[],from:number,to:number){
 return contacts.map(({delayMinutes,quiet})=>union(quiet.flatMap(rule=>quietSpans(rule,from,to+DAY)))
  .map(([a,b]):Span=>[Math.max(from,a-delayMinutes*MINUTE),Math.min(to,b-delayMinutes*MINUTE)]).filter(([a,b])=>b>a)).reduce(shared)
}

/** When any of the zones moves its clocks in the coming year. Only then can the hours of two zones shift against each other. */
function clockChanges(zones:string[],now:number){
 const walls=zones.map(wallClock),at=(t:number)=>walls.map(wall=>(wall(t).minute-t/MINUTE%1440+2880)%1440).join(),changes:number[]=[]
 for(let day=now,seen=at(now);day<now+365*DAY;day+=DAY){
  const next=at(day+DAY)
  if(next!==seen)for(let hour=day;hour<day+DAY;hour+=HOUR)if(at(hour+HOUR)!==at(hour))changes.push(hour+HOUR)
  seen=next
 }
 return changes
}

/** Spans as a person says them: `Mon–Fri 18:00–20:00`, or `Fri 18:00 – Mon 08:00` for a longer one. */
function described(spans:Span[],timeZone:string){
 const wall=wallClock(timeZone),clock=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`
 const groups=new Map<string,{start:number;days:Set<number>}>(),long=new Map<string,number>()
 for(const [from,to] of spans){
  const a=wall(from),b=wall(to),until=b.minute===0?'24:00':clock(b.minute),last=b.minute===0?(b.day+6)%7:b.day
  if(to-from<DAY&&(last===a.day||b.minute<=a.minute)){
   const time=`${clock(a.minute)}–${until}`,group=groups.get(time)??{start:a.minute,days:new Set()}
   groups.set(time,group);group.days.add(mondayFirst(a.day))
  }else long.set(`${days[a.day]} ${clock(a.minute)} – ${days[last]} ${until}`,mondayFirst(a.day)*1440+a.minute)
 }
 const names=(set:Set<number>)=>{
  if(set.size===7)return 'every day'
  const runs:number[][]=[]
  for(const day of [...set].sort())if(runs.at(-1)?.at(-1)===day-1)runs.at(-1)!.push(day);else runs.push([day])
  const name=(day:number)=>days[(day+1)%7]
  return runs.map(run=>run.length>2?`${name(run[0])}–${name(run.at(-1)!)}`:run.map(name).join(', ')).join(', ')
 }
 return [...[...groups].map(([time,{start,days}])=>({at:Math.min(...days)*1440+start,text:`${names(days)} ${time}`})),...[...long].map(([text,at])=>({at,text}))]
  .sort((a,b)=>a.at-b.at).map(item=>item.text)
}
const EVERY='every hour of the week'
const same=(a:string[],b:string[])=>a.join()===b.join()

const day=(date:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'}).format(Date.parse(date))
/** The same in words, for whoever previews, saves or reads a route. */
function inWords({always,hours,timeZone,later}:Omit<Unheard,'text'>,{contacts,filtered,fallback}:Reach){
 if(filtered)return 'Nobody would be told of an outage at any hour: the limits of this route leave its outages out.'
 if(!contacts.length)return 'Nobody would be told of an outage at any hour: no chosen contact can be sent to now.'
 const spare=fallback?' A fallback contact does not step in for a contact that is only held.':''
 if(always&&!later.length)return `Nobody would be told of an outage at any hour: quiet hours hold every contact all week.${spare}`
 return [hours.length?`Nobody would be told of an outage confirmed in these hours: ${hours.join('; ')} (${timeZone}).`:`Somebody would be told at every hour of the coming week, but not all year (${timeZone}).`,
  ...later.map(({from,hours})=>`From ${day(from)}, after a clock change: ${hours.join('; ')||'none'}.`),
  `Quiet hours hold every contact then. Each hears of it when their own quiet hours end, if the outage still lasts.${spare}`].join(' ')
}
/** Whom a route would tell of an outage: the contacts it can send to, whether its limits leave outages out, and whether it names a fallback. */
export type Reach={contacts:HeldContact[];filtered:boolean;fallback:boolean}
/** Reads any number of routes at one moment; monitors that share a route share the work. */
export function unheardReader(timeZone:string,now=Date.now()){
 const known=new Map<string,Unheard|null>()
 return (reach:Reach)=>{
  const key=JSON.stringify(reach)
  if(!known.has(key)){const found=unheardHours(reach.filtered?[]:reach.contacts,timeZone,now);known.set(key,found&&{...found,text:inWords(found,reach)})}
  return known.get(key)!
 }
}

/** Null when somebody would be told at every hour. `now` starts the week that is described, `later` says from which day a
 * clock change makes the hours different. */
export function unheardHours(contacts:HeldContact[],timeZone:string,now:number):Omit<Unheard,'text'>|null{
 if(!contacts.length)return {always:true,hours:[EVERY],timeZone,later:[]}
 if(contacts.some(contact=>!contact.quiet.length))return null
 const start=Math.floor(now/HOUR)*HOUR
 const week=(from:number,to:number,within:(span:Span)=>boolean)=>{const spans=unheardSpans(contacts,from,to);return spans.some(([a,b])=>b-a>=WEEK)?[EVERY]:described(spans.filter(within),timeZone)}
 // From a week back, so that hours that have already begun are named from their true start.
 const hours=week(start-WEEK,start+2*WEEK,([a,b])=>b>now&&a<start+WEEK)
 const zones=[...new Set([timeZone,...contacts.flatMap(contact=>contact.quiet.map(rule=>rule.timeZone))])],later:Unheard['later']=[]
 const changes=zones.length>1?clockChanges(zones,start):[]
 for(const [index,at] of changes.entries()){
  // The week from the day after this change, or less when the next change comes sooner: the day itself is like no other.
  const from=at+DAY,until=Math.min(from+WEEK,changes[index+1]??Infinity)
  if(until<=from)continue
  const next=week(at,at+2*WEEK,([a])=>a>=from&&a<until)
  if(!same(next,later.at(-1)?.hours??hours))later.push({from:new Intl.DateTimeFormat('en-CA',{timeZone,dateStyle:'short'}).format(at),hours:next})
 }
 return hours.length||later.some(change=>change.hours.length)?{always:hours[0]===EVERY,hours,timeZone,later}:null
}
