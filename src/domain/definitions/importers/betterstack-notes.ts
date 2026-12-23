// What a saved Better Stack monitor or heartbeat says about its state, people and planned work that no monitor definition holds.
// Fields: https://betterstack.com/docs/uptime/api/create-a-new-monitor/ (maintenance_*, policy_id, confirmation_period).
const text=(value:unknown,max=60)=>String(value??'').trim().slice(0,max)
const DAYS:Record<string,string>={mon:'Monday',tue:'Tuesday',wed:'Wednesday',thu:'Thursday',fri:'Friday',sat:'Saturday',sun:'Sunday'}
/** Answers and settings that say nothing an owner has to act on, or that the notes below or the importers put in words. */
export const QUIET_FIELDS=['status','last_checked_at','created_at','updated_at','team_name','sort_index','remember_cookies','paused','paused_at','policy_id','call','sms','email','push','critical_alert','team_wait',
 'confirmation_period','recovery_period','maintenance_days','maintenance_from','maintenance_to','maintenance_timezone']
/** Settings and state the owner must know before a monitor starts, in the order they matter. */
export function stateNotes(a:any):string[]{
 const notes:string[]=[]
 if(a.paused===true||a.status==='paused')notes.push(`Paused in Better Stack${a.paused_at?` since ${text(a.paused_at,10)}`:''}: leave it paused in Uptime unless its owner wants it back.`)
 else if(a.status==='down')notes.push('Down in Better Stack when this file was saved. Uptime opens its own incident once it confirms the failure after you resume this monitor.')
 if(a.maintenance_from&&a.maintenance_to){
  const days=(Array.isArray(a.maintenance_days)?a.maintenance_days:[]).map((day:unknown)=>DAYS[String(day)]).filter(Boolean)
  notes.push(`Maintenance window is not imported: ${days.length&&days.length<7?`every ${days.join(', ')}`:'every day'} from ${text(a.maintenance_from,5)} to ${text(a.maintenance_to,5)}, time zone ${text(a.maintenance_timezone)||'UTC'}. Schedule it on the monitor in Uptime before you resume it, or planned work alerts people.`)
 }
 const ways=[['call','phone call'],['sms','text message']].filter(([key])=>a[key]===true).map(([,word])=>word)
 notes.push(`Who is alerted is not imported${a.policy_id!=null?`: Better Stack used escalation policy ${text(a.policy_id,20)}`:ways.length?`: Better Stack alerted by ${ways.join(' and ')}`:''}. Uptime sends email, Slack and webhook alerts to the contacts in Settings › Alerts; it does not phone or text anyone and has no on-call rota. If someone must be woken, connect a service that calls before you pause the old monitor.`)
 if(a.confirmation_period>0)notes.push(`Better Stack waited ${text(a.confirmation_period,10)} s before it alerted.`)
 return notes
}
