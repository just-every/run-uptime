/** Daily local-time quiet windows. UTC minute boundaries also cover repeated and
 * missing wall-clock minutes at daylight-saving transitions. */
/** A daily quiet window, or with `openDays` US-style business hours: start to end is the open window on those weekdays
 * (0 Sunday to 6 Saturday) and every other minute, weekends included, is quiet. */
export interface ContactQuietHours {timeZone:string;start:string;end:string;openDays?:number[]}
const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const minute=(value:string)=>Number(value.slice(0,2))*60+Number(value.slice(3));
const formatter=(timeZone:string)=>new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'});
const weekdays=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
/** A zone's wall clock: the weekday (0 Sunday) and the minute of the day at an instant. */
export function wallClock(timeZone:string){
 const format=formatter(timeZone);
 return (at:number)=>{const parts=format.formatToParts(at),part=(type:string)=>parts.find(p=>p.type===type)!.value;
  return {day:weekdays.indexOf(part('weekday')),minute:Number(part('hour'))*60+Number(part('minute'))}};
}
export function normalizeContactQuietHours(raw:any):ContactQuietHours{
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(key=>!['timeZone','start','end','openDays'].includes(key)))throw Error('Quiet hours need a time zone, start and end');
 if(typeof raw.timeZone!=='string'||!raw.timeZone||raw.timeZone.length>128||/^[+-]/.test(raw.timeZone))throw Error('Quiet hours need an IANA time zone');
 try{formatter(raw.timeZone)}catch{throw Error('Quiet hours need an IANA time zone')}
 if(typeof raw.start!=='string'||typeof raw.end!=='string'||!clock.test(raw.start)||!clock.test(raw.end)||raw.start===raw.end)throw Error('Quiet hours need distinct start and end times in HH:mm');
 if(raw.openDays===undefined)return {timeZone:raw.timeZone,start:raw.start,end:raw.end};
 if(!Array.isArray(raw.openDays)||!raw.openDays.length||raw.openDays.some((d:any)=>!Number.isInteger(d)||d<0||d>6)||new Set(raw.openDays).size!==raw.openDays.length)throw Error('Business hours need one to seven distinct weekdays, 0 (Sunday) to 6 (Saturday)');
 if(minute(raw.start)>=minute(raw.end))throw Error('Business hours must start before they end on the same day');
 return {timeZone:raw.timeZone,start:raw.start,end:raw.end,openDays:[...raw.openDays].sort((a:number,b:number)=>a-b)};
}
/** The one rule for whether a policy is quiet at a time on its own wall clock. Within a day the answer changes only at `edges`. */
export function quietRule(policy:ContactQuietHours){
 const start=minute(policy.start),end=minute(policy.end);
 return {edges:[start,end],quiet:({day,minute:local}:{day:number;minute:number})=>policy.openDays?!(policy.openDays.includes(day)&&local>=start&&local<end)
  :start<end?local>=start&&local<end:local>=start||local<end};
}
export function contactQuietUntil(policy:ContactQuietHours,now:number):number|null{
 const wall=wallClock(policy.timeZone),rule=quietRule(policy),quiet=(at:number)=>rule.quiet(wall(at));
 if(!quiet(now))return null;
 // Check each real minute, not a guessed UTC offset: a repeated hour can end
 // this window at the clock change itself, and a skipped end ends at the jump.
 // The bound also covers a whole skipped calendar day in the IANA database.
 for(let at=Math.floor(now/60000)*60000+60000;at<=now+(policy.openDays?8:3)*24*3600000;at+=60000)if(!quiet(at))return at;
 throw Error('Quiet hours have no end within its look-ahead');
}
