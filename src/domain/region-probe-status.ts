// @ts-ignore Shared managed-region vocabulary (PROBE-001).
import {HOSTED_REGIONS,regionLabel} from './region.mjs'

// PROBE-001: what each of a hosted installation's own regions last did (src/domain/region-probe.server.ts records it): checking, or
// its last result refused, with the reason. Shown on the monitor of a check pinned there and on Locations.
export const regionProbeQuery='SELECT region,colo,refused FROM region_probes'
type ProbeRow={region:string;colo:string|null;refused:string|null}
export type HostedRegion={region:string;regionLabel:string;live:boolean;colo:string|null;reason:string}
export function hostedRegionView(rows:ProbeRow[]):Record<string,HostedRegion>{
 return Object.fromEntries(Object.keys(HOSTED_REGIONS).map(region=>{
  const row=rows.find(r=>r.region===region),label=regionLabel(region)
  const reason=row?.refused==='outside'?`Its last check ran in Cloudflare's ${row.colo} data center, outside ${label}, so its result was refused. The next check starts in a fresh placement.`:
   row?.refused==='unmeasured'?'Cloudflare gave no data center for its last check, so its result was refused. The next check starts in a fresh placement.':
   `Checked from Cloudflare in ${label}${row?.colo?`; its last check ran in ${row.colo}`:''}. Each result records the data center it ran in.`
  return [region,{region,regionLabel:label,live:!row?.refused,colo:row?.colo??null,reason}]
 }))
}
