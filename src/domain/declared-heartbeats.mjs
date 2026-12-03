// UPTIME_DECLARED_HEARTBEATS names the heartbeat monitors the deploy declares, by exact monitor name, separated by
// commas (for example "m1-runner fleet"). Only the deploy sets it. Each name is 1 to 100 characters with no
// surrounding spaces or control characters, at most 20 names; anything else reads as unset.
export function declaredHeartbeats(value){
 if(typeof value!=='string'||!value)return null;
 const names=value.split(',');
 if(names.length>20||names.some(name=>!name||name!==name.trim()||name.length>100||/[\x00-\x1f\x7f-\x9f]/.test(name)))return null;
 return new Set(names);
}
