import {ToolRefusal} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
import {rumReport,rumSites,rumVisits} from '../domain/rum/sites.server.ts'
import {authority,type Context} from './authority.server.ts'

const rowLimit=200

/** Real-user figures, under the rule their own API has: a workspace owner, for the whole workspace. */
export async function visitsRead(env:Bindings,ctx:Context,{site,hours=24}:{site?:string;hours?:number}){
 await authority(env,ctx,'owner',[],undefined,true)
 const sites=(await rumSites(env)).sites.map(({id,origin,enabled,samplePercent})=>({id,origin,enabled,samplePercent}))
 if(site===undefined){
  const visits=await rumVisits(env,sites.map(row=>row.id),hours)
  return {hours,denominator:'sampled page views',sites:sites.map(row=>({...row,...visits.get(row.id)!.total}))}
 }
 const selected=sites.find(row=>row.id===site||row.origin===site)
 if(!selected)throw new ToolRefusal('not_found',undefined,{reason:'No measured site has this ID or origin. Leave site out to list them.'})
 const [{rows,dropped,denominator},visits]=await Promise.all([rumReport(env,selected.id,hours),rumVisits(env,[selected.id],hours)])
 const {total,byHour}=visits.get(selected.id)!
 return {hours,denominator,site:selected,...total,byHour,rows:rows.sort((a:any,b:any)=>b.views-a.views).slice(0,rowLimit),totalRows:rows.length,dropped}
}
