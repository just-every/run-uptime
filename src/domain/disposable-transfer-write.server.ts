import type {Bindings} from './control.server.ts'
import {fencedDatabase} from './access-database.server.ts'
import {mutationGuard} from './audit.server.ts'

// The opposite commit order matters too: a request which read its source
// before disposal cannot subsequently publish those old bytes into custody.
export async function fenceCaptureWrites(env:Bindings):Promise<Bindings>{
 const disposals=await env.DB.prepare('SELECT disposals FROM uptime_disposable_custody_epoch WHERE id=1').first<number>('disposals')
 const db=fencedDatabase(env.DB,async statements=>{
  const guard=mutationGuard(env,'EXISTS(SELECT 1 FROM uptime_disposable_custody_epoch WHERE id=1 AND disposals=?)',[disposals])
  return (await env.DB.batch([guard,...statements])).slice(1)
 })
 return {...env,DB:db}
}
