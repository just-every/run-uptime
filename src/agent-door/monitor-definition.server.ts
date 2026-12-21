import {ToolRefusal} from '../base/modules/agent-door/index.ts'
import {FILE_FIELDS} from '../domain/definitions/format.ts'
// @ts-ignore Native monitor validation is JavaScript shared with the runner.
import {validateDefinition} from '../domain/policy.mjs'

// A definition file holds every portable field. These belong to the installation.
const FIELDS=[...FILE_FIELDS,'assignments','externalCheck','canaryUrl']

const refusal=(reason?:string)=>new ToolRefusal('native_operation_refused',reason,reason?{reason:reason.slice(0,1000)}:{})

/** The validator drops fields it does not know. An agent that sent one would believe the setting is on, so refuse it. */
export function checkedDefinition(input:any,grants:number[],submitted:any,before?:any){
 let next
 try{next=validateDefinition(input,grants)}catch(error){
  // Only the validator's own words. Reads redact a saved address, so a reason that repeats one stays private.
  const reason=error instanceof Error&&error.constructor===Error?error.message:undefined
  throw refusal(reason&&before?.url&&reason.includes(before.url)?undefined:reason)
 }
 const unknown=Object.keys(submitted).filter(field=>!FIELDS.includes(field))
 if(unknown.length)throw refusal(`Unknown monitor field${unknown.length>1?'s':''} ${unknown.slice(0,5).map(field=>`“${field.slice(0,60)}”`).join(', ')}. Nothing was saved. A monitor takes ${FIELDS.join(', ')}.`)
 return next
}
