// What a person reads when Uptime waits for their yes, on its approval page and on a Business's Today. Agents keep the exact
// native wording in each tool's description. Every value asked for is still shown; only its label changes.
const titles:Record<string,string>={
 'checks.run':'Check it once now, outside its schedule',
 'monitors.create':'Start watching a page or service',
 'monitors.update':'Change how something is watched',
 'monitors.dispose':'Remove a paused test check and its history',
 'destinations.update':'Change where alerts go',
 'destinations.test':'Send a test alert',
 'destinations.drill':'Send a practice alert and ask for a confirmation',
 'access.update':'Change what a team member may do in Uptime',
 'privacy.erase':'Erase a check and its records',
 'maintenance.update':'Save the planned maintenance as previewed',
 'discovery.start':'Look through a website for pages to watch',
}
export const ownerTitle=(name:string,title:string)=>titles[name]??title

const labels:Record<string,string>={
 name:'Name',url:'Address',canaryUrl:'Page to compare with, which shows whether the fault is yours',enabled:'Runs on its schedule',service:'Service',
 confirmSlots:'Failed checks in a row before it counts as down',recoverSlots:'Good checks in a row before it counts as back',
}
const times:Record<string,(time:string)=>string>={intervalMs:time=>'Checks every '+time,timeoutMs:time=>'Waits up to '+time+' for an answer'}
function spoken(ms:number):string|undefined{
 if(!Number.isSafeInteger(ms)||ms<1000||ms%1000)return undefined
 const [n,unit]=ms%3_600_000===0?[ms/3_600_000,'hour']:ms%60_000===0?[ms/60_000,'minute']:[ms/1000,'second']
 return `${n} ${unit}${n===1?'':'s'}`
}
/** One field of a check in plain words, or undefined to leave it as the agent wrote it. */
export function ownerField(key:string,value:unknown):string|undefined{
 if(times[key]){const time=typeof value==='number'?spoken(value):undefined;return time&&times[key](time)}
 if(!Object.hasOwn(labels,key)||value!==null&&typeof value==='object')return undefined
 return `${labels[key]}: ${value===null?'none':value===true?'yes':value===false?'no':String(value)}`
}
