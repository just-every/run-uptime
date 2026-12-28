import {redactFailureText} from '../domain/failure-snapshot-text.mjs'

// A label can be the address itself, or contain a credential pasted alongside the name.
const labelFields=new Set(['name','displayName','label','categoryLabel','destination','destinationName',
 'value','environment','environments','regions','teamIds'])
export function alertLabel(label:string){
 return /@|\/\/|%40|%2f%2f|\b[\w.-]+\.[a-z]{2,}\//i.test(label)||redactFailureText(label)!==label?'[redacted]':label
}

// Route changes, previous policies and affected monitors nest labels. Keep opaque references,
// digests and the existing incident narratives intact. Never change the source used for a save.
export function alertLabels<T>(record:T,field=''):T{
 if(typeof record==='string')return (labelFields.has(field)?alertLabel(record):record) as T
 if(Array.isArray(record))return record.map(item=>alertLabels(item,field)) as T
 if(!record||typeof record!=='object')return record
 return Object.fromEntries(Object.entries(record).map(([key,value])=>[key,alertLabels(value,key==='id'&&(field==='teams'||field==='locations')?'label':key)])) as T
}

// The console also needs editable addresses and webhook templates. Only contact metadata
// belongs in a route read, preview or the updated route returned after a save.
const fields=['id','name','kind','enabled','explicitOnly','created_at','credentialsAvailable','credentialError',
 'webhookSigning','selected','eligible','reason','teamIds','contactSettings','order']
type Contact=Record<string,unknown>
const contact=(row:Contact)=>Object.fromEntries(fields.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]))
export function routeResult<T extends {recipients:Contact[];fallback:Contact[]}>({recipients,fallback,...route}:T){
 return alertLabels({...route,recipients:recipients.map(contact),fallback:fallback.map(contact)})
}
