import {sha256} from '../../base/modules/import-kit/src/provenance/identity.ts'

/** Permanent installation-local door key, independent of later owner claims. */
export const DOOR_KEY='uptime-monitor'

export const targetIdFor=(source:{prefix:string},namespace:string,id:string)=>
 source.prefix+'-'+sha256(JSON.stringify([DOOR_KEY,namespace,id]))
