/** Who did better on one case or measure: the old service, Uptime ('new'), neither, or null when it cannot be said. */
export type Better='old'|'new'|'same'|null
export type Basis='replay'|'side_by_side'
export type Outcome={basis:Basis;seen:boolean;incidentAt:number|null;alertAt:number|null;endedAt:number|null;
 /** An incident was already open when the outage began, so it brought no alert of its own. */
 covered:boolean;why:string;
 /** `alertAt` comes from the alert route saved today, not from an alert that was sent. */
 today:boolean;
 /** Set when the alert times do not decide it. */
 better?:Better;
 /** Whether there would have been an alert depends on what the old service's record does not hold. */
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
export type CaseRow={n:number;at:string;title:string;address:string;watched:boolean;basis:Basis;old:string;new:string;better:Better;note:string}
export type Measure={label:string;old:string|null;new:string;better:Better}

/** So few outages say little about the next one. */
const FEW=3,NUMBERS=['','One','Two','Three']
const SAME=60000,EXAMPLES=12,GOOD=3
/** What the company's Business takes in one example; the page keeps every word. */
const TITLE=160,SIDE=240
const short=(text:string,max:number)=>text.length>max?text.slice(0,max-1).trimEnd()+'…':text
const iso=(at:number)=>new Date(at).toISOString()
const clock=(at:number)=>iso(at).slice(0,16).replace('T',' ')+' UTC'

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

export function verdict({old,outcome}:Pick<Case,'old'|'outcome'>):Better{
 if(outcome.either&&!outcome.unsure){const [first,...others]=outcome.either.map(way=>verdict({old,outcome:way.outcome}));return others.every(better=>better===first)?first:null}
 // Silence is worse only than an old service that is known to have told somebody.
 if(outcome.better==='old'&&old&&old.alertedAt===null)return old.toldNobody?'same':null
 if(outcome.better!==undefined)return outcome.better
 if(old!.toldNobody)return 'new'
 if(outcome.covered)return 'same'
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
 const before=!old?`${service} recorded no outage`:`Down ${old.to===null?'to the end of its record':`for ${duration(old.to-old.from)}`}; ${old.toldNobody?'told nobody':old.alertedAt===null?'alert time not given':`alerted ${after(old.alertedAt-old.from)}`}`
 let now
 // Where nobody was set up to hear of an incident, the incident is on record and only its alert is today's.
 const opened=outcome.incidentAt===null||!old?'':' '+after(outcome.incidentAt-from)
 const {between}=outcome,alerted=()=>between?`between ${duration(between[0]-from)}${between[0]<from?' before':''} and ${duration(between[1]-from)} ${between[1]<from?'before':'after'} ${outcome.older?'its recorded start':'it began'}`:after(outcome.alertAt!-from)
 if(outcome.ifOn)now=`No alert: ${outcome.why}. If it were on: ${row({...c,outcome:outcome.ifOn},service).new}`
 else if(outcome.either)now=(outcome.unsure?`Cannot be told: ${outcome.why}. `:'')+outcome.either.map(way=>`If ${way.when}: ${row({...c,outcome:way.outcome},service).new}`).join('. ')
 else if(outcome.unsure)now=`Cannot be told: ${outcome.why}`
 else if(outcome.alertAt===null)now=outcome.incidentAt===null?`${outcome.seen?'Seen, but no alert':'No alert'}: ${outcome.why}`:`${replayed?'Would have opened an incident':'Opened an incident'}${opened}, but no alert: ${outcome.why}`
 else if(outcome.covered)now=`${outcome.today?'An alert would already be':'An alert was already'} open from ${duration(from-outcome.alertAt)} earlier${c.sameAs?` for case ${c.sameAs}`:''}, so no second one`
 else now=`${outcome.slow?'No outage, but a slow notice':replayed?'Would have alerted':outcome.today?`Opened an incident${opened}; today\'s alert rules would have alerted`:'Alerted'} ${alerted()}${reached(outcome.told??[],from)}${outcome.endedAt===null?'':`; over after ${duration(outcome.endedAt-from)}`}${outcome.untold?.length?`. Not told: ${people(outcome.untold)}`:''}`
 const note=[c.note&&(/[.!?]$/.test(c.note)?c.note:c.note+'.'),c.listed>1?`Listed ${c.listed} times, counted once.`:'',c.sameAs?`One incident with case ${c.sameAs}.`:'',c.paused&&replayed&&!outcome.ifOn?'This check is off today; the answer takes it as switched on.':'',
  old&&outcome.alertAt===null&&outcome.better==='old'&&verdict(c)===null?`Whether ${service} told anyone was not given, so who did better is not judged.`:'',
  old&&outcome.alertAt!==null&&verdict(c)===null?old.alertedAt===null?`When ${service} alerted was not given, so who was first is unknown.`:outcome.either?'Who was first depends on what the old check found wrong.':outcome.older?'Who was first depends on when it really began and on the minute the check runs on.':'Who was first depends on the minute the check runs on.':''].filter(Boolean).join(' ')
 return {n:c.n,at:iso(from),title:c.title,address:c.address,watched:c.monitorId!==null,basis:outcome.basis,old:before,new:now,better:verdict(c),note}
}

const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b),middle=sorted.length>>1;return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2}

function measures(cases:Case[]):Measure[]{
 const outages=cases.filter(c=>c.old),extras=cases.filter(c=>!c.old&&c.outcome.alertAt!==null),n=outages.length
 const seen=outages.filter(c=>c.outcome.seen).length,alerted=outages.filter(c=>c.outcome.alertAt!==null),timed=outages.filter(c=>c.old!.alertedAt!==null)
 const unsure=outages.filter(c=>c.outcome.unsure).length,missed=n-alerted.length-unsure,every=timed.length+outages.filter(c=>c.old!.toldNobody).length===n
 const more=timed.length>alerted.length+unsure?'old':!every?null:alerted.length>timed.length?'new':unsure?null:'same'
 const pairs=alerted.filter(c=>c.old!.alertedAt!==null&&!c.outcome.covered)
 const won=(better:Better)=>pairs.filter(c=>verdict(c)===better).length
 const opened=outages.filter(c=>c.outcome.incidentAt!==null),together=opened.filter(c=>c.sameAs).length
 const list:Measure[]=[
  {label:'Outages at least one check met',old:String(n),new:String(seen),better:seen<n?'old':'same'},
  {label:'Outages it opened an incident for',old:null,new:`${opened.length}${together?`, in ${plural(opened.length-together,'incident')}`:''}`,better:null},
  {label:'Outages alerted on',old:every?String(timed.length):timed.length?`${timed.length} known`:'not given',new:`${alerted.length}${unsure?`, and ${unsure} cannot be told`:''}`,better:more},
 ]
 const unheard=outages.filter(c=>c.outcome.incidentAt!==null&&c.outcome.alertAt===null).length
 if(unheard)list.splice(2,0,{label:'Incidents nobody was told of',old:null,new:String(unheard),better:null})
 if(pairs.length){
  const old=median(pairs.map(c=>c.old!.alertedAt!-c.old!.from)),now=median(pairs.map(c=>c.outcome.alertAt!-c.old!.from))
  list.push({label:`Typical wait for an alert, where both alerted (${plural(pairs.length,'outage')})`,old:duration(old),new:now<0?after(now):duration(now),better:sooner(now-old)},
   {label:'Alerted first, by a minute or more',old:String(won('old')),new:String(won('new')),better:won('old')===won('new')?'same':won('old')>won('new')?'old':'new'})
 }else{
  const own=alerted.filter(c=>!c.outcome.covered).map(c=>c.outcome.alertAt!-c.old!.from)
  if(own.length){const wait=median(own);list.push({label:'Typical wait for an alert',old:'not given',new:wait<0?after(wait):duration(wait),better:null})}
 }
 const waits=opened.filter(c=>!c.outcome.covered).map(c=>c.outcome.incidentAt!-c.old!.from)
 if(waits.length){const wait=median(waits);list.push({label:'Typical time to open an incident',old:null,new:wait<0?after(wait):duration(wait),better:null})}
 list.push({label:'Reported by this service alone',old:String(missed),new:String(extras.length),better:null})
 return list
}

function headline(cases:Case[],basis:Basis,service:string,from:number,to:number){
 const outages=cases.filter(c=>c.old),extras=cases.filter(c=>!c.old&&c.outcome.alertAt!==null).length
 const period=`between ${iso(from).slice(0,10)} and ${iso(to).slice(0,10)}`
 const more=extras?`${plural(extras,'alert')} of its own`:''
 if(!outages.length)return `${service[0].toUpperCase()+service.slice(1)} recorded no outage ${period}, and Uptime ${more?`raised ${more}`:basis==='replay'?'was not checking for all of it, so there is nothing to compare':'raised no alert'}.`
 const mixed=outages.some(c=>c.outcome.basis!==basis&&c.monitorId)
 const alerted=outages.filter(c=>c.outcome.alertAt!==null),count=(better:Better)=>alerted.filter(c=>verdict(c)===better).length
 const today=alerted.filter(c=>c.outcome.today).length
 const did=basis==='side_by_side'?!today?'Uptime alerted':today<alerted.length?'Uptime alerted, or would have under today\'s alert rules,':'Uptime was watching and, under today\'s alert rules, would have alerted':mixed?'Uptime alerted, or would have under today\'s checks and alert rules,':`Under today's checks and alert rules${outages.some(c=>c.paused&&!c.outcome.ifOn&&c.outcome.basis==='replay')?', once its checks are switched on':''}, Uptime would have alerted`
 const alone=alerted.filter(c=>c.old!.toldNobody).length,first=count('new')-alone,later=count('old'),same=count('same'),open=alerted.length-alone-first-later-same
 const wait=later?duration(median(alerted.filter(c=>verdict(c)==='old').map(c=>c.outcome.alertAt!-c.old!.alertedAt!))):''
 const unsure=outages.filter(c=>c.outcome.unsure).length,missed=outages.length-alerted.length-unsure
 const parts=[first?`sooner on ${first}`:'',later?`later on ${later} (typically by ${wait})`:'',same?`at about the same time on ${same}`:'',alone?`where ${service} told nobody on ${alone}`:'',open?`first or later cannot be said on ${open}`:'',missed?`with no alert on ${missed}`:'',unsure?`on ${unsure} nobody can tell from this record`:'',more?`it raised ${more}`:''].filter(Boolean)
 return `${did} on ${alerted.length} of the ${plural(outages.length,'outage')} ${service} recorded ${period}${parts.length?': '+[parts.slice(0,-1).join(', '),parts.at(-1)].filter(Boolean).join(' and '):''}.${outages.length<=FEW?` ${outages.length===1?'One outage is':`${NUMBERS[outages.length]} outages are`} too few to choose a service by.`:''}`
}

function limits(cases:Case[],{service,to,outside,covered}:Input){
 const outages=cases.filter(c=>c.old),replayed=outages.filter(c=>c.outcome.basis==='replay'&&c.monitorId),count=(test:(c:Case)=>unknown)=>outages.filter(test).length
 const unwatched=count(c=>!c.monitorId),untimed=count(c=>c.old!.alertedAt===null&&!c.old!.toldNobody),open=count(c=>c.old!.to===null),paused=replayed.filter(c=>c.paused).length,unsaid=replayed.filter(c=>!c.failureGiven).length,extras=cases.length-outages.length
 const today=cases.filter(c=>c.outcome.basis==='side_by_side'&&c.outcome.today).length,repeated=cases.reduce((n,c)=>n+c.listed-1,0)
 return [
  replayed.length?`${replayed.length===outages.length?'Every outage was':`${replayed.length} of ${outages.length} outages were`} replayed from the times ${service} recorded, as if every Uptime location met the same failure throughout and its external check passed; only running both shows what Uptime would really have met. A start is when ${service} noticed, and the trouble may be older; a case allows for that only where the events say by how much.`:'',
  replayed.length?`A replay cannot show outages ${service} missed or alerts Uptime would have raised by itself, and it cannot tell a false alarm of ${service} from an outage. Where the minute a check runs on decides whether or when it alerts, the case says so.`:'',
  [unsaid?`What ${service} found wrong is not given for ${plural(unsaid,'outage')}, so each was replayed as an address that did not answer. One that was only slow, showed the wrong text or failed a step of a journey may bring no alert from Uptime.`:'',
   untimed?`Whether and when ${service} alerted is not known for ${plural(untimed,'outage')}, so who did better is not judged there.`:''].filter(Boolean).join(' '),
  [unwatched?`${plural(unwatched,'outage')} ${unwatched===1?'was':'were'} at an address no Uptime check watches.`:'',
   paused?replayed.some(c=>c.outcome.ifOn)?`${plural(paused,'outage')} ${paused===1?'is':'are'} on a check that is off today, so Uptime would have said nothing; the case also gives what it would do switched on.`:'Every check these outages concern is off today; the answer takes them as switched on.':'',
   repeated?`${plural(repeated,'event')} repeated an outage listed before and ${repeated===1?'was':'were'} not counted again.`:'',
   outside?`${plural(outside,'event')} outside the period ${outside===1?'was':'were'} left out.`:'',
   open?`${plural(open,'outage')} with no end ${open===1?'is':'are'} taken to last until ${clock(to)}.`:''].filter(Boolean).join(' '),
  covered?`The imported history covers ${clock(covered.from)} to ${clock(covered.to)}; outside that, nothing is known of ${service}.`:extras?`Uptime's own alerts can be about addresses ${service} was not watching; the events do not say what it watched.`:'',
  [today?`Uptime had no contact switched on for ${plural(today,'incident')} it opened, so what it would have sent there comes from today's alert rules.`:'',
   'An alert counts from when Uptime hands it to the contact\'s provider, which does not show that anyone read it. Uptime sends no text messages and makes no calls of its own, so an alert at night may wake nobody.'].filter(Boolean).join(' '),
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
   const key=c.outcome.alertAt===null?`${c.monitorId??c.address} ${c.outcome.why}`:String(c.n),group=groups.get(key)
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
 for(const c of cases)if(c.outcome.incidentAt!==null){const key=`${c.monitorId} ${c.outcome.incidentAt}`,first=incidents.get(key);if(first)c.sameAs=first;else incidents.set(key,c.n)}
 const watched=cases.filter(c=>c.monitorId),basis:Basis=(cases.length?watched.length>0&&watched.every(c=>c.outcome.basis==='side_by_side'):ranBeside)?'side_by_side':'replay'
 return {basis,period:{from:iso(from),to:iso(to)},ran_at:iso(now),cases:cases.length,headline:headline(cases,basis,service,from,to),measures:measures(cases),
  examples:examples(cases).map(([c,more])=>{const {at,title,old,new:now,better,note:own,n}=row(c,service),note=[own,more?`${plural(more,'more case')} like this.`:''].filter(Boolean).join(' ');return {at,title:short(title,TITLE),old:short(old,SIDE),new:short(now,SIDE),better,...(note?{note:short(note,SIDE)}:{}),url:`${url}#case-${n}`}}),
  not_compared:limits(cases,input),url,service,
  /** The contacts the cases name, so that erasing one takes this dry run with it. */
  contacts:[...new Set(cases.flatMap(c=>within(c.outcome)).flatMap(o=>[...o.told??[],...o.untold??[]].map(p=>p.id)))],all:cases.map(c=>row(c,service))}
}
export type Report=ReturnType<typeof report>
