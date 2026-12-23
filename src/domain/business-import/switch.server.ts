import type {Bindings} from '../control.server.ts'
import type {D1Sql} from '../../base/modules/import-kit/src/d1/types.ts'
import {importSwitch} from '../../base/modules/owner-claim/import-switch.mjs'
import {DOOR_KEY} from './door-key.ts'

/** Whether Business may bring records in now, as one condition: what the import door itself asks, for the screens and the
 * status read that report it. Without a linked Business the owner's saved opt-in answers. */
export async function businessImportsOpen(env:Bindings):Promise<D1Sql>{
 return (await importSwitch(env.DB,{key:DOOR_KEY,setting:env.RER_IMPORT_DOOR,
  unpaired:{sql:'COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?),0)',params:[DOOR_KEY]}})).open
}
