import {ToolRefusal} from '../base/modules/agent-door/index.ts'
import type {Bindings} from '../domain/control.server.ts'
import {readCredential,type CredentialRow} from '../domain/notification-credentials.server.ts'
// @ts-ignore Canonical deployment endpoint shared with setup.
import {oncallHandoffUrl} from '../domain/oncall-handoff-url.mjs'

const candidates=`FROM notification_destinations d
 WHERE d.kind='webhook' AND d.enabled=1 AND d.deleted_at IS NULL
 AND json_extract(d.webhook_template,'$.mode')='oncall'
 AND json_extract(d.webhook_template,'$.template.source')=? ORDER BY d.id`
const unavailable=()=>new ToolRefusal('oncall_handoff_unavailable')

// Endpoint URLs are encrypted. Use the portable source to narrow the read,
// then compare the actual encrypted endpoint to the canonical deployment URL.
export async function drillParent(env:Bindings){
 const handoff=oncallHandoffUrl(env.ONCALL_HANDOFF_URL)
 if(!handoff)throw unavailable()
 const source=handoff.pathname.slice('/api/ingress/'.length)
 const rows=(await env.DB.prepare(`SELECT d.id,d.credential_id,d.webhook_template ${candidates}`).bind(source)
  .all<{id:string;credential_id:string;webhook_template:string}>()).results
 let parent:{id:string;origin:string;service:string;environment:string}|undefined
 for(const row of rows){
  const credential=await env.DB.prepare('SELECT * FROM notification_credentials WHERE id=? AND destination_id=?')
   .bind(row.credential_id,row.id).first<CredentialRow>()
  if(!credential||credential.unavailable_at!=null)throw unavailable()
  const saved=await readCredential(env,credential,{repairUnavailable:false}).catch(()=>{throw unavailable()})
  if(saved.endpoint!==handoff.href)continue
  const config=saved.webhook?.config
  if(parent||!saved.webhook?.signing||!saved.signing_secret||config?.mode!=='oncall'||config.template.source!==source||
    row.webhook_template!==JSON.stringify(config))throw unavailable()
  parent={id:credential.id,origin:handoff.origin,service:config.template.service,environment:config.template.environment}
 }
 if(!parent)throw unavailable()
 // A second destination, rotation or disable during decryption invalidates the
 // snapshot. No parent plaintext is bound to SQL or retained in drill custody.
 return {...parent,fence:{sql:`(SELECT json_group_array(json_array(id,credential_id)) FROM (SELECT d.id,d.credential_id ${candidates}))=?
  AND EXISTS(SELECT 1 FROM notification_credentials WHERE id=? AND ciphertext IS NOT NULL AND retired_at IS NULL AND unavailable_at IS NULL)`,
  params:[source,JSON.stringify(rows.map(r=>[r.id,r.credential_id])),parent.id]}}
}
