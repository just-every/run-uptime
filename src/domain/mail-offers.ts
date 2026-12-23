// DELIVERY-001: when a mail about an outage that its provider did not take is offered again. A provider that refuses for good
// (a wrong address, key or sender) is not asked twice.
const MINUTE=60000,HOUR=60*MINUTE,DAY=24*HOUR
// The scheduled run comes once a minute. This much before the full pause is over, the run of that minute finds the mail due.
const RUN_COMES=10000
// The service, or Cloudflare in front of it, says that the request was not handled: out of service, or no connection to it was made.
const NOT_HANDLED=[503,521,523,525]
export const refusedForNow=(status:number|undefined)=>status!==undefined&&NOT_HANDLED.includes(status)
/** The attempt `a` ended without a clear answer, so that mail may have arrived. */
export const mayHaveArrived=(a:string)=>`(${a}.outcome_category='uncertain' AND COALESCE(${a}.status,0) NOT IN (${NOT_HANDLED.join(',')}))`

// Resend drops a second mail with the same delivery id for 24 hours. SendGrid, Cloudflare and the rer relay promise no such thing.
const dropsSecond=(provider:string|undefined,sinceFirst:number)=>provider==='resend'&&sinceFirst<23*HOUR
const UNKNOWN_RECOVERIES=3

export type Unanswered={kind:string;provider?:string
 /** False when it is unknown whether the provider took the mail: then every further try can bring a second one. */
 refused:boolean
 /** When the provider named the time itself. */
 notBefore?:number
 firstAt:number;now:number
 /** How many tries of this mail ended without a clear answer, this one included. */
 unknown:number
 /** The pause the owner chose between reminders of this outage, 0 for none, and how many of them at most. */
 repeatMs:number;maxRepeats?:number|null}

/** When to offer the mail again, or undefined when this was its last try. The end of the outage stops a Down mail (incident-contacts). */
export function nextOffer({kind,provider,refused,notBefore=0,firstAt,now,unknown,repeatMs,maxRepeats=null}:Unanswered):number|undefined{
 if(kind!=='trigger'&&kind!=='recovery')return refused&&notBefore?notBefore:undefined
 const since=now-firstAt,harmless=refused||dropsSecond(provider,since)
 if(kind==='recovery'&&(Math.max(now,notBefore)-firstAt>=DAY||!harmless&&unknown>=UNKNOWN_RECOVERIES))return undefined
 // Half as long again as the trouble has lasted, from 1 to 5 minutes, 15 minutes after the first hour and an hour after the first day.
 const steady=since<HOUR?Math.min(5*MINUTE,Math.max(MINUTE,since/2)):since<DAY?15*MINUTE:HOUR
 // Where the mail may have arrived, the pause doubles from 2 minutes to 4 hours, but is not longer than that of the reminders it stands in
 // for, as many as there would be.
 const reminders=repeatMs&&(maxRepeats===null||unknown<=maxRepeats)?repeatMs:Infinity
 const sparse=Math.min(4*HOUR,MINUTE*2**unknown,reminders)
 return Math.max(notBefore,now+Math.round(harmless?steady:sparse)-RUN_COMES)
}
