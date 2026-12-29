import type {ReadSource} from './read-selection.ts'
import type {sourceSegments} from './segments.server.ts'
type History=NonNullable<Awaited<ReturnType<typeof sourceSegments>>>
/** Which history an uptime figure counts, in words for the person who is handed the report. */
export interface FigureSource {source:string;cutover:string}

export function sourceWords(selection:ReadSource|null,sources:string[],cutover='the cutover'){
 const imported=`Imported ${sources.join(' and ')} history`
 if(selection==='blended')return `${imported} up to ${cutover}, Uptime's own checks from then on`
 if(selection!==null&&selection!=='Uptime')return `Imported ${selection} history only. Uptime's own checks are not counted`
 return `Uptime's own checks only, ${selection===null?'over the whole period':`from ${cutover} on`}. ${imported} is not counted`
}
export function cutoverWords({at,mode}:History['cutover'],timeZone:string){
 if(at===null)return 'Not set: Uptime has made no scheduled check yet'
 const time=new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(at)
 return `${time} (${mode==='owner'?'chosen by the owner':"Uptime's first scheduled check"})`
}
const applied=(selection:ReadSource|null,cutover:string)=>selection==='Uptime'||selection==='blended'?cutover:`${cutover}. Not used in this figure`

export const figureSource=(history:History,selection:ReadSource|null,timeZone:string):FigureSource=>({
 source:sourceWords(selection,history.segments.map(s=>s.source)),cutover:applied(selection,cutoverWords(history.cutover,timeZone))})

/** The sum over a service's monitors. Null when none of them has imported history: there is only one reading then. */
export function serviceFigureSource(members:{sourceHistory?:History;figureSource?:FigureSource}[],selection:ReadSource|null):FigureSource|null{
 const cutovers=new Set(members.flatMap(m=>m.figureSource?[m.figureSource.cutover]:[]))
 if(!cutovers.size)return null
 const sources=[...new Set(members.flatMap(m=>m.sourceHistory?.segments.map(s=>s.source)??[]))].sort()
 return {source:sourceWords(selection,sources,"each monitor's cutover"),cutover:cutovers.size===1?[...cutovers][0]:'Differs: see each monitor'}
}
export const NO_IMPORT:FigureSource={source:"Uptime's own checks only. This monitor has no imported history",cutover:'None'}
