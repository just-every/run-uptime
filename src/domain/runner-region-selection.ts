import {HOSTED_RUNNER_ID,workerEligible} from './hosted-runner.ts'
import type {Runner} from './runner-registration.server.ts'
// @ts-ignore Shared managed-region vocabulary and binding status (PROBE-001).
import {HOSTED_REGIONS,regionLabel} from './region.mjs'
// @ts-ignore
import {regionStatus} from './region-binding.mjs'

// PROBE-001: each region a monitor names becomes a runner whose operator binding and fresh signed contact verify that region now.
// Never a name, never what a runner reports, never the edge's reading of where it connects from. An earlier choice stays while it
// still verifies, else the most recently verified runner is taken, so a save never moves a working check for nothing. With no
// verified runner there, a hosted installation checks a public HTTP or keyword monitor the Worker can run (an interval of a minute
// or more) from the region itself (`hosted`: its Durable Object in that region, src/domain/region-probe.server.ts, whose every
// result must measure a data center of the region). A paused monitor may keep or take a runner whose binding is valid but not
// verifying now, so pausing during an outage is never refused and never moves a bound location's check to the Worker; a region
// the Worker already checked stays the Worker's. Enabling needs live, verified capacity. Nothing else is substituted: no capacity
// refuses, by name.
export type Capacity={now:number;staleMs:number;hosted?:boolean}
const recent=(a:Runner,b:Runner)=>(b.signed_contact_at??0)-(a.signed_contact_at??0)||(a.runner_id<b.runner_id?-1:1)
const eligible=(r:Runner)=>r.revoked_at===null&&r.runner_id!==HOSTED_RUNNER_ID
function refusal(rows:Runner[],region:string,{now,staleMs}:Capacity,pinned?:Runner){
 const label=regionLabel(region),status=(r:Runner)=>regionStatus(r,now,staleMs)
 if(pinned)return `Location ${pinned.network_label} is not verified for ${label}: ${status(pinned).reason} A name or the place a runner connects from does not place it.`
 const bound=rows.filter(r=>eligible(r)&&r.bound_region===region)
 if(bound.length)return `No location is verified for ${label} now. ${bound.map(r=>`${r.network_label}: ${status(r).reason}`).join(' ')}`
 return `No location is bound to ${label}. In Locations, an operator binds a location to its region, network and egress addresses; Uptime then verifies them from the location's signed contact. A name or the place a runner connects from does not place it.`
}
export function regionalAssignments(rows:Runner[],definition:any,given:any,capacity:Capacity){
 const out:Record<string,{runnerId:string;region:string}>={}
 definition.regions.forEach((region:string,i:number)=>{
  // An earlier choice is found by its region, so reordering the regions never moves a working check.
  const probe=definition.probes[i],byRegion=Object.values(given??{}).find((a:any)=>a&&typeof a==='object'&&a.region===region) as any,earlier=byRegion??given?.[probe],earlierId=typeof earlier==='string'?earlier:earlier?.runnerId
  const status=(r:Runner)=>regionStatus(r,capacity.now,capacity.staleMs)
  const inRegion=(r:Runner)=>eligible(r)&&status(r).boundRegion===region&&status(r).bound
  const live=rows.filter(r=>inRegion(r)&&status(r).live).sort(recent)
  // A runner the owner or an API caller named for this probe must really be bound there; one kept from the monitor's own earlier
  // regional revision (it carries the region) is replaced when it no longer qualifies.
  const kept=earlierId?rows.find(r=>r.runner_id===earlierId):undefined,keptFromRegions=Boolean(byRegion)||typeof earlier==='object'&&Boolean(earlier?.region)
  const hosted=Boolean(capacity.hosted&&workerEligible(definition)&&Object.hasOwn(HOSTED_REGIONS,region)),keptHosted=hosted&&kept?.runner_id===HOSTED_RUNNER_ID
  if(kept&&!keptFromRegions&&!inRegion(kept)&&!keptHosted)throw Error(refusal(rows,region,capacity,kept))
  let pick=kept&&inRegion(kept)&&live.includes(kept)?kept:live[0]
  if(!pick&&!definition.enabled&&!keptHosted)pick=kept&&inRegion(kept)?kept:rows.filter(inRegion).sort(recent)[0]
  if(!pick&&hosted){out[probe]={runnerId:HOSTED_RUNNER_ID,region};return}
  if(!pick)throw Error(refusal(rows,region,capacity))
  out[probe]={runnerId:pick.runner_id,region}
 })
 return out
}
