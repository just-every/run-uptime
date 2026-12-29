import {monitorReport,reportSla,type MonitorReport} from './index.server.ts'
import {configuredPeriod} from './configured-period.server.ts'
import {credentialMonitorFilter,type CredentialEnvironment} from '../api-keys/model.server.ts'
import {windowMetrics} from '../availability.server.ts'
import {ordinaryMonitor} from '../due-watch.server.ts'
import {ReportInputError} from './period.ts'
import {readSource} from '../source-history/read-selection.ts'
import {NO_IMPORT,serviceFigureSource,type FigureSource} from '../source-history/figure-source.ts'
export async function serviceReport(env:CredentialEnvironment,service:string,params:URLSearchParams,now=Date.now(),{forDelivery=false}={}){
 if(!service||service.length>100)throw new ReportInputError('Choose a service name')
 const filter=credentialMonitorFilter(env,'m')
 const rows=(await env.DB.prepare(`SELECT m.id FROM monitors m WHERE json_extract(m.definition,'$.service')=?
  AND ${filter.sql} ${forDelivery?'AND '+ordinaryMonitor:''} ORDER BY m.id`).bind(service,...filter.params).all<{id:string}>()).results
 if(!rows.length)return null
 const period=await configuredPeriod(env,params,now),members:MonitorReport[]=[]
 const selected=new URLSearchParams(params);selected.delete('zone');selected.set('timeZone',period.timeZone)
 for(const row of rows){const report=await monitorReport(env,row.id,selected,now);if(report)members.push(report)}
 const sum=(key:'upMs'|'notPassingMs'|'windowMs'|'pausedMs'|'maintenanceMs')=>members.reduce((sum,m)=>sum+m.availability[key],0)
 const availability=windowMetrics(sum('upMs'),sum('notPassingMs'),sum('windowMs'),sum('pausedMs'),sum('maintenanceMs'))
 const figureSource=serviceFigureSource(members,readSource(params))
 return {schemaVersion:1,generatedAt:now,service:{name:service,monitors:members.map(m=>m.monitor)},period,denominatorPolicy:'Sum of member-monitor time, with each member calculated by the same immutable period engine. Unknown, paused and maintenance time remain separate; no average of percentages or percentiles.',...(figureSource?{figureSource}:{}),availability,
 sla:reportSla(availability,period.slaTargetPercent),
 incidentSummary:{count:members.reduce((n,m)=>n+m.incidentSummary.count,0),durationInPeriodMs:members.reduce((n,m)=>n+m.incidentSummary.durationInPeriodMs,0)},members}
}
/** `source` and `cutover` follow the original columns, and only where imported history makes more than one figure possible. */
export function serviceReportCsv(report:NonNullable<Awaited<ReturnType<typeof serviceReport>>>){
 const cell=(v:unknown)=>{const text=String(v??'');return '"'+(/^[\s]*[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'},rows:unknown[][]=[['scope','monitor_id','monitor_name','from','to','time_zone','metric','value',...(report.figureSource?['source','cutover']:[])]]
 const add=(scope:string,id:string,name:string,values:Record<string,unknown>,from?:FigureSource)=>{const words=report.figureSource?[from?.source,from?.cutover]:[];for(const [key,value]of Object.entries(values))rows.push([scope,id,name,report.period.from,report.period.to,report.period.timeZone,key,value,...words])}
 add('service','',report.service.name,report.availability,report.figureSource);for(const member of report.members)add('monitor',member.monitor.id,member.monitor.name,member.availability,member.figureSource??NO_IMPORT)
 return rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'
}
