import type {Bindings} from './control.server.ts'
import type {HousekeepingFailure} from './housekeeping-status.ts'
import {classifyStorage,type StorageClass} from './storage-error.ts'

type ClaimReport={dueThrough:number|null;oldNextDue:number|null;committedNextDue:number|null;outcome:string};
type DbClass=StorageClass|'overload'|'timeout'|'limit'|'connection'|'binding_error';
type Timing={calls:number;elapsedMs:number;maxMs:number};
const timing=():Timing=>({calls:0,elapsedMs:0,maxMs:0});
const add=(entry:Timing,elapsedMs:number)=>{
 entry.calls++;
 entry.elapsedMs+=elapsedMs;
 entry.maxMs=Math.max(entry.maxMs,elapsedMs);
};

function dbErrorClass(error:unknown):DbClass{
 const message=error instanceof Error?error.message:'';
 if(/overloaded|queued for too long/i.test(message))return 'overload';
 if(/exceeded timeout|timed out/i.test(message))return 'timeout';
 if(/too many (?:api requests|d1|subrequests)|query limit/i.test(message))return 'limit';
 if(/connection lost|connection reset/i.test(message))return 'connection';
 return classifyStorage(error)?.class??'binding_error';
}

export function cronErrorClass(error:unknown):string{
 if(classifyStorage(error))return 'd1_'+dbErrorClass(error);
 if(error instanceof CronStepError)return error.errorClass;
 if(!(error instanceof Error))return 'unknown';
 if(/acceptance window|acceptance authority expired/i.test(error.message))return 'acceptance_expired';
 if(error.name==='TimeoutError'||error.name==='AbortError')return 'timeout';
 if(/not admitted/i.test(error.message))return 'worker_not_admitted';
 return 'execution_error';
}

export class CronStepError extends Error{
 readonly errorClass:string;
 constructor(errorClass:string){
  super('Uptime scheduled work failed ('+errorClass+')');
  this.errorClass=errorClass;
 }
}

export class CronTrace{
 readonly startedAt=Date.now();
 readonly phases:Record<string,Timing>={};
 readonly db={...timing(),errors:{} as Partial<Record<DbClass,number>>,policyReads:timing(),decisionLock:timing(),decisionLockWaitMs:0};
 readonly counts:Record<string,number>={};
 readonly checks:Record<string,unknown>[]=[];
 readonly checkReports:StepReport[]=[];
 claim?:ClaimReport;
 readonly failedBindings:{operation:string;outcome:string}[]=[];
 reason:string|null=null;
 failedPhase:string|null=null;
 housekeepingFailures:HousekeepingFailure[]=[];
 #lockStart:number|undefined;
 #phase:string|undefined;

 async measure<T>(phase:string,operation:()=>T|Promise<T>):Promise<T>{
  const start=Date.now();
  const parent=this.#phase;
  this.#phase=phase;
  try{return await operation()}
  catch(error){this.failedPhase??=phase;throw error}
  finally{this.#phase=parent;add(this.phases[phase]??=timing(),Date.now()-start)}
 }

 mergeResultWrite(report:StepReport){
  const {db}=report;
  this.phases.resultWriteWorker=report.phases.write;
  this.db.calls+=db.calls;
  this.db.elapsedMs+=db.elapsedMs;
  this.db.maxMs=Math.max(this.db.maxMs,db.maxMs);
  for(const key of Object.keys(db.errors) as DbClass[])this.db.errors[key]=(this.db.errors[key]??0)+db.errors[key]!;
  this.failedBindings.push(...report.failedBindings??[]);
  this.counts.resultWriteDbCalls=db.calls;
  this.counts.resultWriteDbMs=db.elapsedMs;
 }

 snapshot(){
  return {elapsedMs:Date.now()-this.startedAt,phases:this.phases,db:this.db,counts:this.counts,
   ...(this.claim?{claim:this.claim}:{}),...(this.failedBindings.length?{failedBindings:this.failedBindings}:{}),
   ...(this.reason?{reason:this.reason}:{}),...(this.failedPhase?{failedPhase:this.failedPhase}:{}),
   ...(this.housekeepingFailures.length?{housekeepingFailures:this.housekeepingFailures}:{})};
 }

 bindings(env:Bindings):Bindings{
  const raw=env.DB,statements=new WeakMap<D1PreparedStatement,D1PreparedStatement>();
  // Record binding round trips, including provider queue time. Never emit SQL or values.
  const call=async<T>(method:string,sql:string,operation:()=>Promise<T>)=>{
   const start=Date.now();
   const lock=sql.startsWith('INSERT INTO agent_door_state(id,decision_lock,');
   const policy=sql.startsWith('SELECT * FROM agent_door_state WHERE id=1');
   const name=lock?'decisionLock':policy?'policyRead':this.#phase??'binding';
   if(lock)this.#lockStart??=start;
   try{return await operation()}
   catch(error){
    const errorClass=dbErrorClass(error);
    this.db.errors[errorClass]=(this.db.errors[errorClass]??0)+1;
    if(this.failedBindings.length<8)this.failedBindings.push({operation:name+'.'+method,outcome:'d1_'+errorClass});
    throw error;
   }finally{
    const elapsed=Date.now()-start;
    add(this.db,elapsed);
    if(policy)add(this.db.policyReads,elapsed);
    if(lock){
     add(this.db.decisionLock,elapsed);
     this.db.decisionLockWaitMs=Date.now()-this.#lockStart!;
    }
   }
  };
  const wrap=(statement:D1PreparedStatement,sql:string)=>{
   const wrapped=new Proxy(statement,{
    get(target,key,receiver){
     if(key==='bind')return (...values:unknown[])=>wrap(target.bind(...values),sql);
     if(key==='first'||key==='all'||key==='run'||key==='raw'){
      return (...args:unknown[])=>call(String(key),sql,()=>Reflect.apply(target[key],target,args));
     }
     return Reflect.get(target,key,receiver);
    },
   });
   statements.set(wrapped,statement);
   return wrapped;
  };
  const DB=new Proxy(raw,{
   get(target,key,receiver){
    if(key==='prepare')return (sql:string)=>wrap(target.prepare(sql),sql);
    if(key==='batch')return (parts:D1PreparedStatement[])=>call('batch','',()=>target.batch(parts.map(part=>statements.get(part)??part)));
    if(key==='exec')return (sql:string)=>call('exec',sql,()=>target.exec(sql));
    return Reflect.get(target,key,receiver);
   },
  });
  return {...env,DB};
 }
}

export function cronMeasure(trace?:CronTrace):CronTrace['measure']{
 return trace?trace.measure.bind(trace):async (_phase,operation)=>operation();
}

export type StepReport=ReturnType<CronTrace['snapshot']>;
export type CronStep<T>={value:T;report:StepReport}|{errorClass:string;report:StepReport};

export async function measureCronStep<T>(input:Bindings,operation:(env:Bindings,trace:CronTrace)=>Promise<T>):Promise<CronStep<T>>{
 const trace=new CronTrace();
 try{
  const value=await operation(trace.bindings(input),trace);
  return {value,report:trace.snapshot()};
 }catch(error){return {errorClass:cronErrorClass(error),report:trace.snapshot()}}
}

export function cronDbTotals(reports:StepReport[]){
 const total={...timing(),errors:{} as Partial<Record<DbClass,number>>};
 for(const {db} of reports){
  total.calls+=db.calls;
  total.elapsedMs+=db.elapsedMs;
  total.maxMs=Math.max(total.maxMs,db.maxMs);
  for(const [key,count] of Object.entries(db.errors) as [DbClass,number][])total.errors[key]=(total.errors[key]??0)+count;
 }
 return total;
}
