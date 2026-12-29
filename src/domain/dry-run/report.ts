/** Who did better on one case or measure: the old service, Uptime ('new'), neither, or null when it cannot be said. */
export type Better='old'|'new'|'same'|null
export type Basis='replay'|'side_by_side'
export type Outcome={basis:Basis;seen:boolean;incidentAt:number|null;alertAt:number|null;endedAt:number|null;
 /** The outage began before the first scheduled check was due. */
 firstDue?:number;
 /** An incident was already open when the outage began, so it brought no alert of its own. */
 covered:boolean;why:string;
 /** `alertAt` comes from the alert route saved today, not from an alert that was sent. */
 today:boolean;
 /** Set when the alert times do not decide it. */
 better?:Better;
 /** Missing observations or an inconclusive replay leave it unknown whether Uptime would have alerted. */
 unsure?:boolean;
 /** The earliest and latest alert, where they depend on the minute the check runs on. `alertAt` is for its schedule today. */
 between?:[number,number];
 /** They also depend on how long before its recorded start the outage really began. */
 older?:boolean;
 /** The contacts of today's alert route, each with the time of the alert or with what kept it from going out. */
 told?:Told[];untold?:Untold[];
 /** What the check would have done, when it is off today and so does nothing. */
 ifOn?:Outcome;
 /** The alert is a slow notice: the address answered, so no incident opens and no downtime counts. */
 slow?:boolean;
 /** One outcome for each thing the old check may have found wrong. */
 either?:{when:string;outcome:Outcome}[]}
/** An outcome with those it holds. */
const within=(outcome:Outcome):Outcome[]=>[outcome,...[outcome.ifOn,...outcome.either?.map(way=>way.outcome)??[]].flatMap(o=>o?within(o):[])]
export type Told={id:string;name:string;at:number}
export type Untold={id:string;name:string;why:string}
export type Case={n:number;kind:'outage'|'extra';title:string;address:string;monitorId:string|null;paused:boolean;
 old:{from:number;to:number|null;alertedAt:number|null;toldNobody:boolean}|null;note:string;
 /** How many of the given events were this same outage. */
 listed:number;
 /** The request said what the old check found wrong. */
 failureGiven:boolean;
 /** The earlier case whose incident this one falls into. */
 sameAs?:number;outcome:Outcome}
export type CaseRow={n:number;at:string;title:string;address:string;watched:boolean;basis:Basis;partial?:boolean;old:string;new:string;better:Better;note:string}
export type Measure={label:string;old:string|null;new:string;better:Better}

/** So few outages say little about the next one. */
const FEW=3,NUMBERS=['','One','Two','Three']
const SAME=60000,EXAMPLES=12,GOOD=3
/** What the company's Business takes in one example; the page keeps every word. */
const TITLE=160,SIDE=240
const short=(text:string,max:number)=>text.length>max?text.slice(0,max-1).trimEnd()+'…':text
const iso=(at:number)=>new Date(at).toISOString()
const clock=(at:number)=>iso(at).slice(0,16).replace('T',' ')+' UTC'
function instant(at:number,from:number){
 const stamp=iso(at),sameDay=stamp.slice(0,10)===iso(from).slice(0,10)
 return stamp.slice(sameDay?11:0,-1).replace('T',' ').replace(/\.000$/,'')+' UTC'
}

export function duration(ms:number){
 const seconds=Math.round(Math.abs(ms)/1000)
 const parts=[[Math.floor(seconds/86400),'d'],[Math.floor(seconds/3600)%24,'h'],[Math.floor(seconds/60)%60,'min'],[seconds%60,'s']].filter(([n])=>n)
 return parts.length?parts.slice(0,2).map(([n,unit])=>`${n} ${unit}`).join(' '):'0 s'
}
const after=(ms:number)=>Math.abs(ms)<500?'at once':ms<0?`${duration(ms)} before it began`:`after ${duration(ms)}`
const NAMES=4
function listed(names:string[]){
 const all=names.length>NAMES?[...names.slice(0,NAMES-1),`${names.length-NAMES+1} more`]:names
 return [all.slice(0,-1).join(', '),all.at(-1)].filter(Boolean).join(' and ')
}
const grouped=<T extends {name:string}>(list:T[],by:(item:T)=>string)=>{const groups=new Map<string,string[]>();for(const item of list)groups.set(by(item),[...groups.get(by(item))??[],item.name]);return [...groups]}
/** Contacts nobody told, by what kept each from hearing. */
export const people=(untold:Untold[])=>grouped(untold,u=>u.why).map(([why,names])=>`${listed(names)}, ${why}`).join('; ')
/** Whom an alert would have reached: the first ones, then the later ones with their own times. */
function reached(told:Told[],from:number){
 const [first,...later]=grouped(told,t=>String(t.at))
 return `${first?` (${listed(first[1])})`:''}${later.map(([at,names])=>`, ${listed(names)} ${after(Number(at)-from)}`).join('')}`
}
const plural=(n:number,word:string)=>`${n} ${word}${n===1?'':'s'}`
const sooner=(difference:number):Better=>Math.abs(difference)<SAME?'same':difference<0?'new':'old'

/** A continuing incident can explain several outages. It supplies only one opening alert and one timing comparison. */
const continuing=({sameAs,outcome}:Pick<Case,'sameAs'|'outcome'>)=>outcome.alertAt!==null&&(sameAs!==undefined||outcome.covered)

export function verdict({old,outcome,sameAs}:Pick<Case,'old'|'outcome'|'sameAs'>):Better{
 if(outcome.unsure||continuing({sameAs,outcome}))return null
 if(outcome.either){const [first,...others]=outcome.either.map(way=>verdict({old,outcome:way.outcome}));return others.every(better=>better===first)?first:null}
 // Silence is worse only than an old service that is known to have told somebody.
 if(outcome.better==='old'&&old&&old.alertedAt===null)return old.toldNobody?'same':null
 if(outcome.better!==undefined)return outcome.better
 if(old!.toldNobody)return 'new'
 const [first,last]=outcome.between??[outcome.alertAt!,outcome.alertAt!],{alertedAt}=old!
 if(alertedAt!==null){
  // Later at worst and about the same at best is later. Only a range from sooner to later leaves it open.
  const ends=[sooner(first-alertedAt),sooner(last-alertedAt)]
  return ends.includes('new')&&ends.includes('old')?null:ends.find(end=>end!=='same')??'same'
 }
 // Without the old alert's time, only an alert before the outage it recorded is known to be the first.
 return last<=old!.from-SAME?'new':null
}

/** A check that is off today would have said nothing. Only when every check these outages concern is off, as before a move is
 * switched on, does the answer take them as if they were on. */
function asOfToday(cases:Omit<Case,'n'>[]):Omit<Case,'n'>[]{
 const allOff=cases.every(c=>!c.old||!c.monitorId||c.paused)
 return allOff?cases:cases.map(c=>c.paused&&c.old&&c.outcome.basis==='replay'?{...c,outcome:{basis:'replay',seen:false,incidentAt:null,alertAt:null,endedAt:null,covered:false,today:true,
  why:'this check is off today',better:'old',ifOn:c.outcome}}:c)
}

function row(c:Case,service:string):CaseRow{
 const {old,outcome}=c,replayed=outcome.basis==='replay',from=old?.from??outcome.incidentAt!
 const before=!old?`${service} recorded no outage`:`Down ${old.to===null?'to the end of its record':`for ${duration(old.to-old.from)}`}. ${old.toldNobody?'Nobody received an alert':old.alertedAt===null?'Receipt time unknown':`Receipt reported ${after(old.alertedAt-old.from)} (${instant(old.alertedAt,from)})`}`
 let now
 // Where nobody was set up to hear of an incident, the incident is on record and only its alert is today's.
 const opened=outcome.incidentAt===null||!old?'':' '+after(outcome.incidentAt-from)
 const {between}=outcome,alerted=()=>between?`between ${duration(between[0]-from)}${between[0]<from?' before':''} and ${duration(between[1]-from)} ${between[1]<from?'before':'after'} ${outcome.older?'its recorded start':'it began'}`:after(outcome.alertAt!-from)
 if(outcome.ifOn)now=`No alert: ${outcome.why}. If it were on: ${row({...c,outcome:outcome.ifOn},service).new}`
 else if(outcome.either)now=(outcome.unsure?`Cannot be told: ${outcome.why}. `:'')+outcome.either.map(way=>`If ${way.when}: ${row({...c,outcome:way.outcome},service).new}`).join('. ')
 else if(outcome.unsure)now=`Cannot be told: ${outcome.why}`
 else if(outcome.alertAt===null)now=outcome.incidentAt===null?`${outcome.seen?'Seen, but no alert':'No alert'}: ${outcome.why}`:`${replayed?'Would have opened an incident':'Opened an incident'}${opened}, but no alert: ${outcome.why}`
 else if(continuing(c))now=`${c.sameAs?'The outages share one incident':'The incident was already open'}. ${outcome.today?'Projected alert':'Provider accepted the opening alert'} at ${instant(outcome.alertAt,from)}. No separate alert to time.`
 else if(!outcome.today)now=`Incident opened at ${instant(outcome.incidentAt!,from)}. Provider accepted the opening alert ${alerted()} (${instant(outcome.alertAt,from)}).${outcome.endedAt===null?'':` Incident ended at ${instant(outcome.endedAt,from)}.`}`
 else now=`${outcome.slow?'No outage, but a slow notice':replayed?'Would have alerted':`Opened an incident${opened}; today\'s alert rules would have alerted`} ${alerted()}${reached(outcome.told??[],from)}${outcome.endedAt===null?'':`; over after ${duration(outcome.endedAt-from)}`}${outcome.untold?.length?`. Not told: ${people(outcome.untold)}`:''}`
 const note=[outcome.firstDue!==undefined?`Uptime's first scheduled check was due at ${instant(outcome.firstDue,from)}. The earlier part of this outage is unknown.`:'',
  c.listed>1?`Listed ${c.listed} times, counted once.`:'',c.sameAs?`One incident with case ${c.sameAs}.`:'',c.note&&(/[.!?]$/.test(c.note)?c.note:c.note+'.'),c.paused&&replayed&&!outcome.ifOn?'This check is off today; the answer takes it as switched on.':'',
  old&&outcome.alertAt===null&&outcome.better==='old'&&verdict(c)===null?`Whether ${service} told anyone was not given, so who did better is not judged.`:'',
  old&&outcome.alertAt!==null&&!continuing(c)&&verdict(c)===null?old.alertedAt===null?`When ${service} alerted was not given, so who was first is unknown.`:outcome.either?'Who was first depends on what the old check found wrong.':outcome.older?'Who was first depends on when it really began and on the minute the check runs on.':'Who was first depends on the minute the check runs on.':''].filter(Boolean).join(' ')
 return {n:c.n,at:iso(from),title:c.title,address:c.address,watched:c.monitorId!==null,basis:outcome.basis,...(outcome.firstDue!==undefined?{partial:true}:{}),old:before,new:now,better:verdict(c),note}
}

const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b),middle=sorted.length>>1;return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2}

const missingChecks=({outcome}:Case)=>outcome.basis==='side_by_side'&&outcome.unsure

function tally(cases:Case[]){
 const outages=cases.filter(c=>c.old),extras=cases.filter(c=>!c.old&&c.outcome.alertAt!==null&&!c.outcome.today).length
 const alerted=outages.filter(c=>c.outcome.alertAt!==null&&!continuing(c))
 const accepted=alerted.filter(c=>!c.outcome.today),projected=alerted.filter(c=>c.outcome.today)
 const shared=outages.filter(continuing).length,unsure=outages.filter(c=>c.outcome.unsure).length
 const silent=outages.filter(c=>c.outcome.alertAt===null&&!c.outcome.unsure)
 return {outages,extras,accepted,projected,shared,unsure,silent,gaps:outages.filter(missingChecks).length}
}

const waitTime=(ms:number)=>ms<0?after(ms):duration(ms)
/** Never let a projection change a recorded wait or a count of who was first. */
function alertTimes(alerts:Case[],projected:boolean):Measure[]{
 if(!alerts.length)return []
 const pairs=alerts.filter(c=>c.old!.alertedAt!==null)
 const label=projected?'Typical wait with projected alerts':'Typical wait for receipt or provider acceptance'
 const wait=median((pairs.length?pairs:alerts).map(c=>c.outcome.alertAt!-c.old!.from))
 if(!pairs.length)return [{label,old:'not given',new:waitTime(wait),better:null}]
 const old=median(pairs.map(c=>c.old!.alertedAt!-c.old!.from))
 const earlier=pairs.filter(c=>verdict(c)==='new').length,later=pairs.filter(c=>verdict(c)==='old').length
 return [
  {label:`${label} (${plural(pairs.length,'outage')})`,old:duration(old),new:waitTime(wait),better:sooner(wait-old)},
  {label:projected?'Projected first by a minute or more':'First by a minute or more (receipt vs. acceptance)',old:String(later),new:String(earlier),better:later===earlier?'same':later>earlier?'old':'new'},
 ]
}

function measures({outages,extras,accepted,projected,shared,unsure,silent,gaps}:ReturnType<typeof tally>):Measure[]{
 const n=outages.length,seen=outages.filter(c=>c.outcome.seen).length,timed=outages.filter(c=>c.old!.alertedAt!==null)
 const every=timed.length+outages.filter(c=>c.old!.toldNobody).length===n,alerted=accepted.length+projected.length
 const mixed=accepted.length>0&&projected.length>0
 const uncertain=gaps?`${unsure} unknown`:`${unsure} cannot be told`
 // Keep every reported receipt in the totals, but don't rank totals with holes in Uptime's record.
 const more=gaps||shared||mixed?null:timed.length>alerted+unsure?'old':!every?null:alerted>timed.length?'new':unsure?null:'same'
 const opened=outages.filter(c=>c.outcome.incidentAt!==null),together=opened.filter(c=>c.sameAs).length
 const replay=outages.some(c=>c.monitorId&&c.outcome.basis==='replay')?' (including replay)':''
 const list:Measure[]=[
  {label:'Outages at least one check met'+replay,old:String(n),new:gaps?`${seen}, and ${gaps} unknown`:String(seen),better:gaps?null:seen<n?'old':'same'},
  {label:'Outages with an incident'+replay,old:null,new:`${opened.length}${together?`, in ${plural(opened.length-together,'incident')}`:''}`,better:null},
  {label:projected.length?'Outages alerted on (including projections)':'Outages alerted on',old:every?String(timed.length):timed.length?`${timed.length} known`:'not given',new:unsure?`${alerted}, and ${uncertain}`:String(alerted),better:more},
 ]
 if(n)list.push({label:'Listed outages with an opening alert accepted by a provider',old:null,new:String(accepted.length),better:null})
 if(projected.length)list.push({label:"Projected alerts under today's rules",old:null,new:String(projected.length),better:null})
 if(shared)list.push({label:'Outages covered by an existing alert',old:null,new:String(shared),better:null})
 const unheard=opened.filter(c=>!c.sameAs&&c.outcome.alertAt===null).length
 if(unheard)list.splice(2,0,{label:'Incidents without an alert',old:null,new:String(unheard),better:null})
 list.push(...alertTimes(accepted,false),...alertTimes(projected,true))
 for(const basis of ['side_by_side','replay']){
  const waits=opened.filter(c=>!c.sameAs&&!c.outcome.covered&&c.outcome.basis===basis).map(c=>c.outcome.incidentAt!-c.old!.from)
  if(waits.length)list.push({label:basis==='replay'?'Projected time to open an incident':'Typical time to open an incident',old:null,new:waitTime(median(waits)),better:null})
 }
 list.push({label:'Reported by this service alone',old:String(silent.filter(c=>c.old!.alertedAt!==null).length),new:String(extras),better:null})
 return list
}

function headline({outages,extras,accepted,projected,shared,unsure,silent,gaps}:ReturnType<typeof tally>,basis:Basis,service:string,from:number,to:number){
 const start=iso(from).slice(0,10),end=iso(to).slice(0,10),period=start===end?`on ${start}`:`between ${start} and ${end}`
 const more=extras?`${plural(extras,'alert')} of its own`:''
 if(!outages.length)return `${service[0].toUpperCase()+service.slice(1)} recorded no outage ${period}, and Uptime ${more?`raised ${more}`:basis==='replay'?'was not checking for all of it, so there is nothing to compare':'raised no alert'}.`
 const mixed=outages.some(c=>c.outcome.basis!==basis&&c.monitorId)
 const alerted=accepted.length?accepted:projected
 const count=(better:Better)=>alerted.filter(c=>verdict(c)===better).length
 const did=accepted.length||basis==='side_by_side'&&!projected.length?"Providers accepted Uptime's opening alerts"
  :mixed||basis==='side_by_side'?"Under today's alert rules, Uptime would have alerted"
  :`Under today's checks and alert rules${outages.some(c=>c.paused&&!c.outcome.ifOn&&c.outcome.basis==='replay')?', once its checks are switched on':''}, Uptime would have alerted`
 const alone=alerted.filter(c=>c.old!.toldNobody).length,first=count('new')-alone,later=count('old'),same=count('same'),open=alerted.length-alone-first-later-same
 const wait=later?duration(median(alerted.filter(c=>verdict(c)==='old').map(c=>c.outcome.alertAt!-c.old!.alertedAt!))):''
 const timing=listed([first?`sooner on ${first}`:'',later?`later on ${later} (${later>1?'typically ':''}by ${wait})`:'',same?`at about the same time on ${same}`:''].filter(Boolean))
 return [
  gaps===outages.length
   ?`${service[0].toUpperCase()+service.slice(1)} recorded ${plural(outages.length,'outage')} ${period}. Whether Uptime alerted is unknown. No retained check result or overlapping incident covers the time compared.`
   :`${did} on ${alerted.length} of the ${plural(outages.length,'outage')} ${service} recorded ${period}${timing?', '+timing:''}${unsure?`, and on ${unsure} nobody can tell from this record`:''}.`,
  alone?`${service} reported no receipt on ${alone}.`:'',open?`Who was first is unknown on ${open}.`:'',
  shared?`${plural(shared,'outage')} shared an existing alert.`:'',
  accepted.length&&projected.length?`Today's rules project ${plural(projected.length,'additional alert')}.`:'',
  silent.length?`The comparison shows no Uptime alert for ${plural(silent.length,'outage')}.`:'',more?`Uptime raised ${more}.`:'',
  outages.length<=FEW?`${outages.length===1?'One outage is':`${NUMBERS[outages.length]} outages are`} too few to choose a service by.`:'',
 ].filter(Boolean).join(' ')
}

function limits(cases:Case[],{service,to,outside,covered}:Input,gaps:number){
 const outages=cases.filter(c=>c.old),replayed=outages.filter(c=>c.outcome.basis==='replay'&&c.monitorId),count=(test:(c:Case)=>unknown)=>outages.filter(test).length
 const unwatched=count(c=>!c.monitorId),untimed=count(c=>c.old!.alertedAt===null&&!c.old!.toldNobody),open=count(c=>c.old!.to===null),paused=replayed.filter(c=>c.paused).length,unsaid=replayed.filter(c=>!c.failureGiven).length,extras=cases.length-outages.length
 const today=cases.filter(c=>!c.sameAs&&c.outcome.basis==='side_by_side'&&c.outcome.today).length,repeated=cases.reduce((n,c)=>n+c.listed-1,0)
 const partial=count(c=>c.outcome.firstDue!==undefined)
 return [
  replayed.length?`${replayed.length===outages.length?'Every outage was':`${replayed.length} of ${outages.length} outages were`} replayed from the times ${service} recorded, as if every Uptime location met the same failure throughout and its external check passed; only running both shows what Uptime would really have met. A start is when ${service} noticed, and the trouble may be older; a case allows for that only where the events say by how much.`:'',
  replayed.length?`A replay cannot show outages ${service} missed or alerts Uptime would have raised by itself, and it cannot tell a false alarm of ${service} from an outage. Where the minute a check runs on decides whether or when it alerts, the case says so.`:'',
  [unsaid?`What ${service} found wrong is not given for ${plural(unsaid,'outage')}, so each was replayed as an address that did not answer. One that was only slow, showed the wrong text or failed a step of a journey may bring no alert from Uptime.`:'',
   untimed?`Whether and when ${service} alerted is not known for ${plural(untimed,'outage')}, so who did better is not judged there.`:''].filter(Boolean).join(' '),
  [gaps?`For ${plural(gaps,'outage')} Uptime has no retained check result covering the time compared and no overlapping incident. A receipt from ${service} cannot establish that Uptime missed an alert.`:'',
   partial?`${plural(partial,'outage')} began before Uptime's first scheduled check. The earlier time stays unknown. Waits start when ${service} reported the outage.`:'',
   unwatched?`${plural(unwatched,'outage')} ${unwatched===1?'was':'were'} at an address no Uptime check watches.`:'',
   paused?replayed.some(c=>c.outcome.ifOn)?`${plural(paused,'outage')} ${paused===1?'is':'are'} on a check that is off today, so Uptime would have said nothing; the case also gives what it would do switched on.`:'Every check these outages concern is off today; the answer takes them as switched on.':'',
   repeated?`${plural(repeated,'event')} repeated an outage listed before and ${repeated===1?'was':'were'} not counted again.`:'',
   outside?`${plural(outside,'event')} outside the period ${outside===1?'was':'were'} left out.`:'',
   open?`${plural(open,'outage')} with no end ${open===1?'is':'are'} taken to last until ${clock(to)}.`:''].filter(Boolean).join(' '),
  covered?`The imported history covers ${clock(covered.from)} to ${clock(covered.to)}; outside that, nothing is known of ${service}.`:extras?`Uptime's own alerts can be about addresses ${service} was not watching; the events do not say what it watched.`:'',
  [today?`Uptime had no contact switched on for ${plural(today,'incident')} it opened, so what it would have sent there comes from today's alert rules.`:'',
   `Times compare ${service}'s reported receipt with the first provider acceptance of Uptime's opening alert or a projection where marked. Recovery alerts do not count. Neither acceptance nor a projection proves that a person received the alert. Uptime sends no text messages and makes no calls of its own.`].filter(Boolean).join(' '),
 ].filter(Boolean).slice(0,6)
}

/** Worst for Uptime first: outages it stayed silent on, then those nobody can tell, then late alerts, then alerts of its own. A few better ones follow.
 * A check that flapped shows once, with the number of cases like it, so that it does not crowd out the others. */
function examples(cases:Case[]):[Case,number][]{
 const length=(c:Case)=>(c.old!.to??Infinity)-c.old!.from,late=(c:Case)=>c.outcome.alertAt!-c.old!.alertedAt!
 const longest=(a:Case,b:Case)=>length(a)===length(b)?a.n-b.n:length(b)-length(a)
 const outages=cases.filter(c=>c.old),silent=outages.filter(c=>c.outcome.alertAt===null),told=outages.filter(c=>c.outcome.alertAt!==null)
 const worst=[...silent.filter(c=>verdict(c)==='old').sort(longest),...silent.filter(c=>c.outcome.better==='old'&&verdict(c)===null).sort(longest),...silent.filter(c=>c.outcome.unsure).sort(longest),...told.filter(c=>verdict(c)==='old').sort((a,b)=>late(b)-late(a)),...cases.filter(c=>!c.old)]
 const rest=[...told.filter(c=>verdict(c)==='new'),...told.filter(c=>verdict(c)==='same'),...told.filter(c=>verdict(c)===null),...silent.filter(c=>!worst.includes(c))]
 const alike=(list:Case[])=>{
  const groups=new Map<string,[Case,number]>()
  for(const c of list){
   // Two gaps can have different receipts, including confirmed silence versus no information.
   const receipt=missingChecks(c)?c.old!.alertedAt??c.old!.toldNobody:null
   const key=c.outcome.alertAt===null?JSON.stringify([c.monitorId??c.address,c.outcome.why,receipt]):String(c.n),group=groups.get(key)
   if(group)group[1]++;else groups.set(key,[c,0])
  }
  return [...groups.values()]
 }
 const bad=alike(worst),good=alike(rest),kept=bad.slice(0,EXAMPLES-Math.min(GOOD,good.length))
 return [...kept,...good.slice(0,EXAMPLES-kept.length)]
}

type Input={url:string;service:string;from:number;to:number;now:number;cases:Omit<Case,'n'>[];outside:number;covered:{from:number;to:number}|null;ranBeside:boolean}
export function report(input:Input){
 const {url,service,from,to,now,ranBeside}=input,startOf=(c:Omit<Case,'n'>)=>c.old?.from??c.outcome.incidentAt!
 const cases:Case[]=asOfToday(input.cases).sort((a,b)=>startOf(a)-startOf(b)).map((c,index)=>({...c,n:index+1}))
 const incidents=new Map<string,number>()
 for(const c of cases)if(c.outcome.incidentAt!==null){const key=`${c.monitorId} ${c.outcome.basis} ${c.outcome.incidentAt}`,first=incidents.get(key);if(first)c.sameAs=first;else incidents.set(key,c.n)}
 const watched=cases.filter(c=>c.monitorId),basis:Basis=(cases.length?watched.length>0&&watched.every(c=>c.outcome.basis==='side_by_side'):ranBeside)?'side_by_side':'replay'
 const counts=tally(cases)
 return {basis,period:{from:iso(from),to:iso(to)},ran_at:iso(now),cases:cases.length,headline:headline(counts,basis,service,from,to),measures:measures(counts),
  examples:examples(cases).map(([c,more])=>{const {at,title,old,new:now,better,note:own,n}=row(c,service),note=[own,more?`${plural(more,'more case')} like this.`:''].filter(Boolean).join(' ');return {at,title:short(title,TITLE),old:short(old,SIDE),new:short(now,SIDE),better,...(note?{note:short(note,SIDE)}:{}),url:`${url}#case-${n}`}}),
  not_compared:limits(cases,input,counts.gaps),url,service,gaps:counts.gaps,
  /** The contacts the cases name, so that erasing one takes this dry run with it. */
  contacts:[...new Set(cases.flatMap(c=>within(c.outcome)).flatMap(o=>[...o.told??[],...o.untold??[]].map(p=>p.id)))],all:cases.map(c=>row(c,service))}
}
// Earlier saved reports contain formatted cases and scores, without an explicit count of missing observations.
export type Report=Omit<ReturnType<typeof report>,'gaps'>&{gaps?:number}
