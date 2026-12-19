// Lamp's Connect Uptime address has a source ULID followed by a 32-byte base64url key.
export const lampIntakePath=/^\/api\/intake\/[0-9A-Za-z]{26}\/[A-Za-z0-9_-]{43}$/
const ulid=/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/
const validId=(value:unknown):value is string=>typeof value==='string'&&ulid.test(value)

// Only these fields cross the receiver boundary. Use a compact encoding before
// the normal echo scrubber: the JSON property "incidentId" shares a protected
// prefix with "incidentKey" in the signed request. Never exempt either ID from
// the credential and body echo checks, including on the runner's finish RPC.
export function lampExcerpt(body:string){
 if(body.length>512)return ''
 try{
  const r=JSON.parse(body)
  if(r?.status!==202||typeof r.replayed!=='boolean'||!validId(r.receiptId)||
   !(r.incidentId===null||validId(r.incidentId))||Object.keys(r).length!==4)return ''
  return `lamp:${r.receiptId}:${r.incidentId??'-'}:${Number(r.replayed)}`
 }catch{return ''}
}

export function lampReceipt(excerpt:unknown){
 if(typeof excerpt!=='string')return null
 const [source,receiptId,id,replayed,...extra]=excerpt.split(':')
 if(source!=='lamp'||!validId(receiptId)||(id!=='-'&&!validId(id))||
   !['0','1'].includes(replayed)||extra.length)return null
 return {receiptId,incidentId:id==='-'?null:id,replayed:replayed==='1'}
}
