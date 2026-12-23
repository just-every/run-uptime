/** The receiver must deduplicate signed requests by webhook-id / stable event id.
 * Test sends and drills deliberately stay single-attempt, even on a signed receiver. */
export function deduplicatedNotification(credential:any,event:any){
 return event.kind!=='test'&&typeof credential.signing_secret==='string'&&credential.signing_secret.length>=32&&(credential.webhook?.signing??true);
}
export function notificationRetryPolicy(input:any){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['maxAttempts','windowMs'].includes(k))||!Number.isSafeInteger(input.maxAttempts)||input.maxAttempts<1||input.maxAttempts>10||!Number.isSafeInteger(input.windowMs)||input.windowMs<1000||input.windowMs>86400000)throw Error('Retry policy needs 1–10 attempts and a 1000–86400000 ms window');
 return {maxAttempts:input.maxAttempts as number,windowMs:input.windowMs as number};
}
/** A lookup that failed before any grant left the alert provably unsent: it
 * retries within the delivery's original budget instead of failing for good. */
export const lookupUnavailable={kind:'retryable',code:'lookup_unavailable'} as const
export const STANDARD_RETRY={maxAttempts:6,windowMs:600000} as const
// With the standard policy, an alarm that a deduplicating receiver did not take is offered on after its first tries: every five
// minutes in the first hour and every fifteen after it, until it is taken or its outage is over. Its delivery keeps the first tries
// and the latest two, so it stays within what every release stores and exports. A policy a company saved itself ends as it says.
export const OFFER_EVERY_MS=300000
const LATER_EVERY_MS=900000,FIRST_HOUR_MS=3600000
/** The attempts and delays a new delivery is stored with. A last delay of OFFER_EVERY_MS marks one that is offered on. */
export function storedRetry(eligible:boolean,event:any,policy:{maxAttempts:number;windowMs:number}=STANDARD_RETRY){
 const maxAttempts=eligible?policy.maxAttempts:1,retryDelaysMs=Array.from({length:maxAttempts-1},(_,i)=>1000*2**i);
 return eligible&&event.kind==='trigger'&&maxAttempts===STANDARD_RETRY.maxAttempts&&policy.windowMs===STANDARD_RETRY.windowMs?
  {maxAttempts:maxAttempts+2,retryDelaysMs:[...retryDelaysMs,OFFER_EVERY_MS,OFFER_EVERY_MS]}:{maxAttempts,retryDelaysMs};
}
/** Injected randomness is bounded before use; only the resulting time is stored.
 * Retry-After is a minimum, including when jitter would otherwise shorten it. */
export function notificationRetryTime(row:{attempts:number;max_attempts:number;created_at:number;window_ms:number;standing?:number},outcome:any,now:number,random:()=>number=Math.random):{nextAt:number|null;exhausted:boolean}{
 if(outcome.code==='retry_window_exhausted')return {nextAt:null,exhausted:true};
 const retry=outcome.kind==='uncertain'||outcome.kind==='retryable'||outcome.status>=500&&outcome.status<=599||outcome.status===429;
 if(!retry||outcome.status>=400&&outcome.status<500&&outcome.status!==429)return {nextAt:null,exhausted:false};
 const end=row.created_at+row.window_ms;
 const sample=random();if(!Number.isFinite(sample)||sample<0||sample>1)throw Error('Invalid retry jitter source');
 const jittered=(delay:number)=>now+Math.max(Math.round(delay*(0.8+0.4*sample)),outcome.retryAfterMs??0);
 const nextAt=jittered(1000*2**(row.attempts-1));
 if(row.standing&&(row.attempts>=STANDARD_RETRY.maxAttempts||nextAt>=end))
  return {nextAt:jittered(now-row.created_at<FIRST_HOUR_MS?OFFER_EVERY_MS:LATER_EVERY_MS),exhausted:false};
 if(nextAt>=end||now>=end)return {nextAt:null,exhausted:true};
 return {nextAt:row.attempts<row.max_attempts?nextAt:null,exhausted:false};
}
