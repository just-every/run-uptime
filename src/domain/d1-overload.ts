// D1 refuses a database that consumed too much in a 10-second window (Cloudflare code 7429, "D1 DB is overloaded").
// That is a retry-later answer, not a fault of the door or the installation's configuration: callers say so and when to retry.
export const D1_OVERLOAD_RETRY_SECONDS=20
export const D1_OVERLOADED_MESSAGE=`Uptime's database is overloaded: too much was read in the last 10 seconds. Nothing was changed. Retry after ${D1_OVERLOAD_RETRY_SECONDS} seconds.`
const OVERLOADED=/D1 DB is overloaded|^D1[^\n]*\b7429\b/i

/** True for D1's overload refusal, on the error or any error it wraps. */
export function isD1Overloaded(error:unknown):boolean{
 for(let current=error,depth=0;current instanceof Error&&depth<5;current=current.cause,depth++)if(OVERLOADED.test(current.message))return true
 return false
}

/** The 503 answer for an overloaded database: code d1_overloaded, retry_after in seconds and a matching Retry-After header. */
export function d1OverloadedResponse(){
 return Response.json({code:'d1_overloaded',error:D1_OVERLOADED_MESSAGE,retry_after:D1_OVERLOAD_RETRY_SECONDS},
  {status:503,headers:{'retry-after':String(D1_OVERLOAD_RETRY_SECONDS),'cache-control':'no-store'}})
}
