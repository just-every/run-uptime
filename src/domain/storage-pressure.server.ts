import type {Bindings} from './control.server.ts'
import {mailSender} from './mail.server.ts'
import {ownerAccount} from './owner-account.server.ts'
import {databaseSize,DATABASE_LIMIT_BYTES} from './storage-size.server.ts'

// Installation-local, outside the run-notice namespace. Earlier Workers leave this one row alone.
// Even with continuous Cron it holds at most 29 observations, including both ends of the week.
// Sort the quiet key before run- so even the end of the status range never steps over it.
const ID='database-pace',ACTIVE='run-storage-pace',DAY=86_400_000,INTERVAL=DAY/4,FREE=500_000_000
type Point=[at:number,bytes:number]
type Episode={since:number;claimed?:boolean;clearSince?:number}
type History={points:Point[];episode?:Episode}
type Row={id:string;at:number;outcome:string}
const date=(at:number)=>new Date(at).toISOString().slice(0,10)
const mb=(bytes:number)=>Number((bytes/1e6).toFixed(3))
const action='Check your D1 plan and available space now. Verify a backup and independent monitoring. Longer check intervals slow growth and detection.'
const effect='If writes fail, checks can stop or lose results. Outage and recovery alerts can fail too. There may be no final warning.'

function estimate(points:Point[]){
 const [from,startBytes]=points[0],[asOf,databaseBytes]=points[points.length-1]
 const days=(asOf-from)/DAY
 const bytesPerDay=days>=1?(databaseBytes-startBytes)/days:null
 const remaining=(limit:number)=>databaseBytes>=limit?0:bytesPerDay!==null&&bytesPerDay>0?(limit-databaseBytes)/bytesPerDay:Infinity
 // Above the Free ceiling, do not send a permanent "Free is full" alarm to every larger installation.
 const free=databaseBytes<=FREE?remaining(FREE):Infinity,paid=remaining(DATABASE_LIMIT_BYTES)
 const left=Math.min(free,paid)
 if(left>=30)return {left,measured:bytesPerDay!==null}
 const due=(days:number)=>days===0?'already reached':`around ${date(asOf+days*DAY)} UTC`
 const title=`Uptime may run out of database space. ${[free<30?'Free limit (500 MB) '+due(free):'',paid<30?'Paid limit (10 GB) '+due(paid):''].filter(Boolean).join(' · ')}`
 const pace=bytesPerDay===null?'Less than a day of history.':`Net growth of ${mb(bytesPerDay)} MB/day over ${Number(days.toFixed(2))} days (${points.length} samples).`
 const evidence=`${mb(databaseBytes)} MB on ${date(asOf)} UTC. ${pace} Plan unknown. ${databaseBytes>FREE?'This exceeds the 500 MB Free limit. ':paid>=30?'Paid allows 10 GB. ':''}Dates assume the same pace. A burst or cleanup can change it.`
 return {left,measured:true,warning:{title,evidence,action,effect,from,startBytes,asOf,databaseBytes,bytesPerDay,samples:points.length,
  freeLimitBytes:FREE,paidLimitBytes:DATABASE_LIMIT_BYTES,plan:null,
  freeLimitDate:free<30?date(asOf+free*DAY):null,paidLimitDate:paid<30?date(asOf+paid*DAY):null}}
}

// Put the single row inside the existing run-status range only while there is a warning.
// A healthy Monitors tab needs no extra lookup. Neither key is a run, failure or queued notice.
export function storageWarning(saved:Row[],now:number){
 const row=saved.find(row=>row.id===ACTIVE)
 if(!row)return
 const {points,episode}=JSON.parse(row.outcome) as History
 if(!episode)return
 const {warning}=estimate(points)
 if(!warning)return
 const stale=now-row.at>2*INTERVAL
 return {...warning,since:episode.since,stale,...(stale?{title:'Last estimate is stale. '+warning.title}:{})}
}

/** Called after scheduled work. The time and size come from the same run, never from a monitor or a storage tool call. */
export async function recordStorage(env:Bindings,now:number,meta:D1Meta,saved:Row[],lastRun?:number){
 const size=databaseSize(meta)
 if(size===null)return
 let prior=saved.find(row=>row.id===ACTIVE)
 if(!prior){
  // Check for a due sample on the first run of each quarter hour, even if Cron skipped the boundary.
  const quarter=15*60_000
  if(lastRun!==undefined&&Math.floor(lastRun/quarter)===Math.floor(now/quarter))return
  prior=await env.DB.prepare('SELECT id,at,outcome FROM monitoring_watch WHERE id=?').bind(ID).first<Row>()??undefined
 }
 if(prior&&prior.at>now-INTERVAL)return
 const history:History=prior?JSON.parse(prior.outcome):{points:[]}
 const points=history.points.filter(([at])=>at>=now-7*DAY)
 points.push([now,size])
 const {left,measured,warning}=estimate(points)
 let episode=history.episode
 if(warning){
  episode={since:episode?.since??now,claimed:episode?.claimed}
 }else if(episode){
  // A lost week gives no evidence of recovery. Require sustained headroom before another message.
  if(!measured||left<35)delete episode.clearSince
  else if(now-(episode.clearSince??=now)>=DAY)episode=undefined
 }
 // The console shows even the first crossing. Confirm a non-urgent jump on the next sample before mailing.
 const notify=warning&&episode&&!episode.claimed&&(left<=1||history.episode&&estimate(history.points).warning)
 const sender=notify?mailSender(env):null,owner=sender&&await ownerAccount(env)
 if(sender&&owner&&episode)episode.claimed=true
 const id=warning?ACTIVE:ID,value=JSON.stringify({points,episode})
 // Competing ticks cannot overwrite a newer observation or take the same mail twice. Committing the claim first
 // can lose mail on interruption, but never hides the warning in Monitors or repeats an uncertain send.
 const result=await (prior?
  env.DB.prepare('UPDATE monitoring_watch SET id=?,at=?,outcome=? WHERE id=? AND at=?').bind(id,now,value,prior.id,prior.at):
  env.DB.prepare('INSERT OR IGNORE INTO monitoring_watch(id,at,outcome) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM monitoring_watch WHERE id IN (?,?))').bind(id,now,value,ID,ACTIVE)).run()
 if(!result.meta.changes||!sender||!owner||!warning||!episode)return
 const text=[warning.title,warning.evidence,action,effect,env.UPTIME_ORIGIN&&env.UPTIME_ORIGIN+'/app/monitors'].filter(Boolean).join('\n\n')
 try{
  const result=await sender.send({deliveryId:'storage-pace:'+episode.since,from:env.MAIL_FROM,to:[owner.email],subject:warning.title,text})
  if(result.status!=='accepted'&&result.status!=='development')console.warn({event:'uptime_storage_notice_not_confirmed'})
 }catch{console.warn({event:'uptime_storage_notice_not_confirmed'})}
}
