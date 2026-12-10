// An IANA zone name as Intl resolves it, or null. Shared by notification preferences and the deploy's UPTIME_TIME_ZONE check.
export function ianaTimeZone(value){
 if(typeof value!=='string'||value.length>80||! /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(value))return null;
 try{return new Intl.DateTimeFormat('en-US',{timeZone:value}).resolvedOptions().timeZone}catch{return null}
}
