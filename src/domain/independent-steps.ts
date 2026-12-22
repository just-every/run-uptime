import {cronErrorClass} from './cron-telemetry.server.ts'

/** Work whose parts do not depend on each other: each runs whatever happened to the one before it, and the first failure is raised
 * once all have had their turn. For alert delivery, so that one report, schedule or destination never holds back the others. */
export class IndependentSteps {
 #failed:{error:unknown}|undefined
 async run<T>(step:string,operation:()=>Promise<T>):Promise<T|undefined>{
  try{return await operation()}
  catch(error){
   this.#failed??={error}
   console.warn({event:'uptime_step_failed',step,errorClass:cronErrorClass(error)})
  }
 }
 report(){if(this.#failed)throw this.#failed.error}
}
