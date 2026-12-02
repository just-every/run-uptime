import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readFile,readdir,stat} from 'node:fs/promises';
import {sourceInstant} from '../src/domain/source-history/model.ts';
import {historyRootCause} from '../src/domain/source-history/json.ts';
import {parseJson} from '../src/domain/definitions/format.ts';

const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) :
 value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])) : value;
export const digestOf = value => hash(JSON.stringify(canonical(value)));
const fileLimit = 2 * 1024 * 1024;
const sourceId = value => Number.isSafeInteger(value) && value >= 0 ||
 typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? String(value) : null;

async function readJson(path, kind) {
 if ((await stat(path)).size > fileLimit) throw Error(`${kind} exceeds 2 MiB.`);
 try { return parseJson(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(path)),kind); }
 catch { throw Error(`${kind} must be UTF-8 JSON.`); }
}

// Accept one raw API response, or an ordered JSON array of saved response pages.
// nextLink is never fetched by the receiving installation.
function rows(value, kind) {
 const pages = Array.isArray(value) ? value : [value];
 if (!pages.length || pages.some(p => !Array.isArray(p?.data) || !Object.hasOwn(p,'nextLink') ||
  (p.nextLink !== null && (typeof p.nextLink !== 'string' || !p.nextLink)))) {
  throw Error(`${kind} must contain saved API v3 pages with data and nextLink.`);
 }
 for (const [index,page] of pages.entries()) {
  if ((index === pages.length-1) !== (page.nextLink === null)) throw Error(`${kind} contains a missing or out-of-order page at position ${index+1}.`);
 }
 const links = pages.flatMap(p => p.nextLink === null ? [] : [p.nextLink]);
 if (new Set(links).size !== links.length) throw Error(`${kind} repeats a nextLink.`);
 return pages.flatMap(p => p.data);
}

function unique(records) {
 const groups = new Map(), entries = records.map((record,index) => ({sourceId:sourceId(record?.id),index}));
 const accepted = [];
 for (const entry of entries) {
  if (!entry.sourceId) { entry.reason='Missing stable source ID.'; continue; }
  const group = groups.get(entry.sourceId) ?? [];
  group.push(entry);
  groups.set(entry.sourceId,group);
 }
 for (const group of groups.values()) {
  const first = records[group[0].index];
  const conflict = group.some(({index}) => digestOf(records[index]) !== digestOf(first));
  for (const [index,entry] of group.entries()) {
   if (conflict) entry.reason='Conflicting rows for this source ID.';
   else if (index) entry.reason='Duplicate row for this source ID; only its first occurrence is eligible.';
   else accepted.push(first);
  }
 }
 return {records:accepted, entries};
}

const reportOnly = {
 'status-pages':'Uptime has no public status pages. Import the page into Lamp, including its branding and links.',
 announcements:'Uptime does not publish customer announcements. Preserve their original publication state in Lamp without sending.',
 'maintenance-windows':'The source maintenance schedule is not converted. Review its dates, timezone and scope before setting local maintenance.',
 'monitor-groups':'The source monitor group and its configuration are not converted.',
 tags:'The source tag and its relationships are not converted.',
 integrations:'The source integration and any delivery credentials require separate local authorization.',
};

export async function loadFiles(options) {
 const kinds = ['monitors','seats','incidents','incident-details',...Object.keys(reportOnly)];
 const files = Object.fromEntries(await Promise.all(kinds.filter(kind=>options[kind]).map(async kind=>[kind,await readJson(options[kind],kind)])));
 const monitors = unique(rows(files.monitors,'monitors'));
 if (monitors.entries.length > 500) throw Error('The move accepts up to 500 monitor rows, including duplicates.');
 if (files.seats !== undefined && !Array.isArray(files.seats)) throw Error('seats must contain the saved /user/all-alert-contacts response array.');
 const incidents = unique(files.incidents === undefined ? [] : rows(files.incidents,'incidents'));
 const details = unique(files['incident-details'] === undefined ? [] :
  Array.isArray(files['incident-details']) ? files['incident-details'] : [files['incident-details']]);
 const summaries=new Map(incidents.records.map(row=>[String(row.id),row]));
 const byId=new Map(details.records.map(row=>[String(row.id),row]));
 const sameTime=(left,right)=>left===right||(typeof left==='string'&&typeof right==='string'&&Date.parse(left)===Date.parse(right));
 for(const entry of details.entries){
  if(entry.reason)continue;
  const summary=summaries.get(entry.sourceId),detail=byId.get(entry.sourceId);
  if(!summary){entry.reason='No unique saved incident summary identifies this detail’s monitor.';continue}
  if(!Object.hasOwn(detail,'rootCause') || ['status','cause','reason','duration'].some(key=>!Object.hasOwn(detail,key)||detail[key]!==summary[key]) ||
     !sameTime(detail.startedAt,summary.startedAt)||!sameTime(detail.resolvedAt,summary.resolvedAt)){
   byId.delete(entry.sourceId);
   entry.reason='The saved detail is incomplete or disagrees with its incident summary. Capture both at the same time.';
   continue;
  }
 }
 const comments = [], commentsByIncident = new Map(), commentDigests = [];
 if (options['incident-comments']) {
  const files = (await readdir(options['incident-comments'],{withFileTypes:true})).filter(entry=>entry.isFile()&&entry.name.endsWith('.json')).map(entry=>entry.name).sort();
  for (const file of files) {
   const incidentId=sourceId(file.slice(0,-5));
   if (!incidentId) throw Error('Save comment pages as <incident-id>.json.');
   const page = await readJson(join(options['incident-comments'],file),'incident comments');
   commentDigests.push([incidentId,digestOf(page)]);
   const parsed = unique(rows(page,'incident comments'));
   const retained=[];
   const records=new Map(parsed.records.map(comment=>[String(comment.id),comment]));
   for (const entry of parsed.entries) {
    const row={...entry,incidentId};
    if (!row.reason&&!summaries.has(incidentId)) row.reason='No unique source incident identifies this comment thread.';
    if (!row.reason) {
     const comment=records.get(row.sourceId);
     if (typeof comment.comment!=='string'||typeof comment.user?.fullName!=='string'||typeof comment.publishOnStatusPage!=='boolean') {
      row.reason='The saved row lacks the v3 comment text, source author or publication flag.';
     } else {
      try { sourceInstant(comment.created,'comment creation time'); }
      catch { row.reason='The saved comment has no valid source creation time.'; }
     }
     if(!row.reason)retained.push(comment);
    }
    comments.push(row);
   }
   if (summaries.has(incidentId)) commentsByIncident.set(incidentId,retained);
  }
 }
 const incidentNotes = new Map();
 for (const row of incidents.records) {
  if (!sourceId(row.monitor?.id)) throw Error('An incident summary is missing its source monitor ID.');
  const detail = byId.get(String(row.id));
  const notes=['The source incident is retained as history. Source type, cause code and status are not separately mapped. Acknowledgement and alert state do not become live incident state.'];
  const savedComments=commentsByIncident.get(String(row.id))?.length??0;
  if (row.commentsCount>savedComments) notes.push(`${row.commentsCount-savedComments} source comments referenced without a unique saved row.`);
  if (detail?.rootCause && row.reason) notes.push('The detailed root cause replaces the summary reason in the history record.');
  if (detail?.rootCause?.responseDownloadUrl) notes.push('The temporary response download URL and attachment are not carried.');
  if (detail?.rootCause?.requestHeaders||detail?.rootCause?.responseHeaders) notes.push('Diagnostic request and response header values are withheld.');
  incidentNotes.set(String(row.id),notes);
 }
 const history = incidents.records.map(row=>({...row,
  ...(byId.has(String(row.id))?{rootCause:historyRootCause(byId.get(String(row.id)).rootCause)}:{}),
  ...(commentsByIncident.has(String(row.id))?{comments:commentsByIncident.get(String(row.id))}:{}),
 }));
 const unsupported = Object.fromEntries(Object.entries(reportOnly).filter(([kind])=>files[kind]!==undefined).map(([kind,reason])=>[
  kind,rows(files[kind],kind).map((row,index)=>({sourceId:sourceId(row?.id),index,reason})),
 ]));
 return {fileDigest:digestOf([files,commentDigests]),monitors,seats:files.seats,incidents,details,comments,history,incidentNotes,unsupported};
}
