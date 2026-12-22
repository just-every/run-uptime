// What a saved UptimeRobot monitor says about its state, people and planned work that no monitor definition holds.
const DAYS=['','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
const text=(value:unknown,max=80)=>String(value??'').trim().slice(0,max)
const minutes=(value:number)=>`${value.toLocaleString('en-US')} minute${value===1?'':'s'}`

function windowNote(window:any){
 if(!window||typeof window!=='object'||typeof window.time!=='string'||typeof window.duration!=='number')return 'Maintenance windows are not imported: schedule maintenance on the monitor in Uptime.'
 const days=Array.isArray(window.days)?window.days.filter((day:unknown)=>Number.isInteger(day)):[]
 const when=window.interval==='weekly'&&days.every((day:number)=>DAYS[day])?`every ${days.map((day:number)=>DAYS[day]).join(', ')||'week'}`
  :window.interval==='monthly'?`monthly${days.length?` on day ${days.join(', ')}`:''}`:window.interval==='once'?`once on ${text(window.date)||'an unnamed date'}`:text(window.interval)||'at an unnamed interval'
 const every=typeof window.repeatEvery==='number'&&window.repeatEvery>1?`, repeating every ${window.repeatEvery} intervals`:''
 return `Maintenance window “${text(window.name)}” is not imported: ${when} at ${text(window.time,5)} for ${minutes(window.duration)}${every}, ${window.status==='paused'?'paused':'active'}. The file does not name its time zone: it is the one in the UptimeRobot account settings. Schedule it in Uptime with that zone before you resume this monitor.`
}
/** Settings and state the owner must know before a monitor starts, in the order they matter. */
export function stateNotes(m:any):string[]{
 const notes:string[]=[],status=String(m.status??'').toUpperCase()
 if(status==='PAUSED')notes.push('Paused in UptimeRobot: leave it paused in Uptime unless its owner wants it back.')
 if(['DOWN','LOOKS_DOWN'].includes(status))notes.push('Down in UptimeRobot when this file was saved. Uptime opens its own incident once it confirms the failure after you resume this monitor.')
 for(const window of Array.isArray(m.maintenanceWindows)?m.maintenanceWindows:[])notes.push(windowNote(window))
 const timed=(Array.isArray(m.assignedAlertContacts)?m.assignedAlertContacts:[]).filter((c:any)=>c&&(c.threshold>0||c.recurrence>0))
 for(const c of timed)notes.push(`UptimeRobot alert contact ${text(c.alertContactId,20)} was told ${c.threshold>0?`after ${minutes(c.threshold)}`:'at once'}${c.recurrence>0?` and again every ${minutes(c.recurrence)}`:''}. Set the same delay on its Uptime alert route.`)
 return notes
}
