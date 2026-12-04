import {Buffer} from 'node:buffer'
import {readArchive, type createPortability} from '@runeditrun/rer/modules/portability'
import {readChunkedArchive} from './archive-chunks.ts'
import {TRANSFER_BYTES} from './archive-transfer-limits.ts'
import {businessErasureScope} from './business-import/erasure.server.ts'
import type {Bindings} from './control.server.ts'
import {DisposableInUse} from './disposable-cleanup.server.ts'
import {mutationGuard} from './audit.server.ts'

// An owner's download is independent custody. Check the retained transfer, including
// its outer rows and its verified Uptime payload. A partial or unfamiliar capture
// cannot prove exclusion. Leave such a handle intact for the owner.
async function excludesMonitor(exports:Awaited<ReturnType<typeof createPortability>>['exports'],job:string,id:string){
 const parts:Buffer[]=[]
 let bytes=0
 for await(const record of readArchive(await exports.download(job))){
  if(record.kind==='manifest'&&(record.objects.length||record.payloads.length!==1||record.payloads[0].name!=='uptime'||record.payloads[0].size>TRANSFER_BYTES))return false
  if(record.kind!=='part')continue
  for(const item of record.items){
   if(item.kind==='row'){if(JSON.stringify(item.row).includes(id))return false;continue}
   if(item.kind!=='payload'||item.name!=='uptime'||item.offset!==bytes)return false
   const part=Buffer.from(item.data,'base64')
   bytes+=part.length
   if(bytes>TRANSFER_BYTES)return false
   parts.push(part)
  }
 }
 // The chunk reader verifies the manifest, fragments and graph before inspecting
 // the decoded rows. Other formats require owner custody.
 const archive=await readChunkedArchive(new Response(Buffer.concat(parts)).body!)
 return !JSON.stringify(archive.payload).includes(id)
}

export async function disposableTransferFence(env:Bindings,id:string,name:string,service:Awaited<ReturnType<typeof createPortability>>){
 const epoch=await env.DB.prepare('SELECT version FROM uptime_disposable_custody_epoch WHERE id=1').first<number>('version')
 if(epoch===null)throw new DisposableInUse()
 const attached=await businessErasureScope(env,id,name,true)
 if(attached.namespaces.length||attached.uploads.length||attached.archives.length)throw new DisposableInUse()
 if(await env.DB.prepare('SELECT 1 FROM pingdom_move_stage UNION ALL SELECT 1 FROM ik_door_plans WHERE complete=0 LIMIT 1').first())throw new DisposableInUse()
 const jobs=await env.DB.prepare('SELECT id,kind,phase FROM rer_portability_jobs').all<{id:string;kind:string;phase:string}>()
 for(const job of jobs.results){
  // Abort withdraws downloads and the journal removes all saved parts.
  if((job.phase==='aborted'||job.kind==='import'&&job.phase==='complete')&&!await env.DB.prepare('SELECT 1 FROM rer_portability_segments WHERE job=? UNION ALL SELECT 1 FROM rer_portability_parts WHERE job=? LIMIT 1').bind(job.id,job.id).first())continue
  if(job.kind!=='export'||job.phase!=='complete')throw new DisposableInUse()
  try{if(await excludesMonitor(service.exports,job.id,id))continue}catch{/* Unreadable membership stays with the owner. */}
  throw new DisposableInUse()
 }
 return mutationGuard(env,'EXISTS(SELECT 1 FROM uptime_disposable_custody_epoch WHERE id=1 AND version=?)',[epoch])
}
