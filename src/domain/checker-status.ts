// Contact belongs to the assigned location, independently of older target results.
export const CHECKER_FRESH_MS=120000
// A check pinned to a region (PROBE-001) is only checking while its runner's operator binding verifies that region by fresh signed contact,
// or, on the hosted Worker, while that region's own checks are not being refused for running outside it.
const hostedRegion=(runner:any,region:string)=>runner?.hosted?runner.hostedRegions?.find((r:any)=>r.region===region):undefined
export function checkerReporting(runner:any,now:number,staleMs=CHECKER_FRESH_MS,region?:string|null){
 return Boolean(runner&&runner.revokedAt===null&&(!region||(runner.hosted?hostedRegion(runner,region)?.live:runner.regionStatus?.live&&runner.region===region))&&(runner.hosted||runner.lastContactAt!==null&&Number.isFinite(runner.lastContactAt)&&runner.lastContactAt<=now&&now-runner.lastContactAt<=staleMs))
}
// A location verified for another region than this check's (an operator re-bound it) is not checking this one.
const regionWhy=(runner:any,a:any)=>{
 if(runner?.hosted){const own=hostedRegion(runner,a.region);return {region:a.region,regionLabel:a.networkLabel,reason:own?'refused':'unavailable',detail:own?.reason??'This installation does not check from its own regions.'}}
 const status=runner?.regionStatus,rebound=Boolean(status?.live&&runner.region!==a.region)
 return {region:a.region,regionLabel:a.networkLabel,reason:rebound?'rebound':status?.state??'removed',detail:rebound?`This location is now verified for ${runner.regionLabel}, not ${a.networkLabel}.`:status?.reason??'This location was removed.'}
}
export function checkerStatus(definition:any,runners:any[],now:number,staleMs=CHECKER_FRESH_MS){
 const legacy=runners.find(r=>r.builtIn)
 const assigned=Object.values(definition.assignments??(legacy?{legacy:{runnerId:legacy.runnerId,networkLabel:legacy.networkLabel}}:{})) as any[]
 const missing=assigned.filter(a=>!checkerReporting(runners.find(r=>r.runnerId===a.runnerId),now,staleMs,a.region)).map(a=>{
  const runner=runners.find(r=>r.runnerId===a.runnerId)
  // A regional check says why its region is not verified: the verdict of its runner's binding and latest signed contact.
  return {name:runner?.networkLabel??a.networkLabel,thisComputer:Boolean(runner?.builtIn&&!runner?.hosted),lastContactAt:runner?.lastContactAt??null,
   ...(a.region?regionWhy(runner,a):{})}
 })
 return {missing,reporting:assigned.length-missing.length}
}
