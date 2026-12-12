import type {Bindings} from './control.server.ts'
import {mutationGuard} from './audit.server.ts'
import {sha} from './runner-crypto.ts'
import {DisposableInUse} from './disposable-cleanup.server.ts'

export type History={comment_id:string;version:number;text:string;edited_at:number}
export type Note={id:string;version:number;text:string|null;created_at:number;updated_at:number;deleted_at:number|null;agent_origin:string}

// Use the same rows as the erasure plan. Bind every field of the collaboration
// snapshot inside its transaction, including edits that preserve the row key.
export function incidentSnapshotGuard(env:Bindings,table:string,{_rowid_,...row}:Record<string,unknown>){
 return mutationGuard(env,`EXISTS(SELECT 1 FROM ${table} WHERE rowid=? AND ${Object.keys(row).map(k=>`"${k}" IS ?`).join(' AND ')})`,
  [_rowid_,...Object.values(row)])
}

// Keep only the creator's narrative and its native edit history. Author
// identity comes from the private receipt binding. Never revive deleted text.
export async function drillRecord(binding:string,notes:Note[],history:History[]){
 if(!notes.length)return null
 const comments=[]
 for(const note of notes){
  const edits=history.filter(h=>h.comment_id===note.id).sort((a,b)=>a.version-b.version)
  if(note.deleted_at===null){
   const original=edits[0]?.text??note.text
   if(original===null||await sha(original)!==JSON.parse(note.agent_origin)?.textHash)throw new DisposableInUse()
  }
  comments.push({id:note.id,text:note.text,version:note.version,createdAt:note.created_at,updatedAt:note.updated_at,deletedAt:note.deleted_at,
   history:edits.map(h=>({version:h.version,text:h.text,editedAt:h.edited_at}))})
 }
 return JSON.stringify({binding,comments:comments.sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id))})
}
