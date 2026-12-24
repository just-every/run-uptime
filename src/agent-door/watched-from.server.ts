import type {Bindings} from '../domain/control.server.ts'
import {externalCheck,externalCheckOf} from '../domain/external-check.server.ts'
import {builtInExternal} from '../domain/first-website.server.ts'

const host=(url:string)=>new URL(url).host

// Where the saved check runs, and the outside page that tells its outage from a fault of the location's own network. Only
// the page's host is named: an address the owner chose can carry a private path. Each location names the page it asks, because
// one can have been given another than the rest.
export async function watchedFrom(env:Bindings,definition:any){
 const settings=await externalCheck(env),used=externalCheckOf(definition,settings)
 const asked=(a:any)=>a.canaryUrl?host(used.own===null?used.url??a.canaryUrl:a.canaryUrl):null
 const locations=Object.entries<any>(definition.assignments??{}).map(([id,a])=>({id,name:a.networkLabel,...(a.region?{region:a.region}:{}),externalCheck:asked(a)}))
 const networks=new Set(locations.map(row=>row.name)).size,own=used.own!==null
 // A paused check has no outside page yet. One on a single network takes the installation's when it starts.
 const url=used.url??(definition.enabled||networks>1||definition.type==='heartbeat'?null:settings.url)
 if(url===null)return {locations,externalCheck:null}
 const builtIn=!own&&builtInExternal(url),differ=new Set(locations.map(row=>row.externalCheck)).size>1
 return {locations,externalCheck:{host:host(url),chosen:own?'this_monitor':builtIn?'built_in_default':'installation',
  meaning:`A failure counts as an outage only while ${differ?'the page named under that location':host(url)} still answers from the same location${networks>1?' or another network sees it too':''}.${
   builtIn?' Nobody here chose that page: it is the one Uptime comes with. The owner can choose another in Settings › General › External check, or save canaryUrl on this monitor with a public page the company does not run.':''}`}}
}
