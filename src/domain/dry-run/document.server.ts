import type {Bindings} from '../control.server.ts'
import {documentHeaders,escapeHtml,notFoundDocument,productName,shellDocument} from '../document-shell.server.ts'
import type {Better,Report} from './report.ts'

const path=/^\/app\/dry-runs\/([0-9a-f-]{36})$/
export const isDryRunPage=(value:string)=>path.test(value)

const style=`body{padding-top:32px}main{width:min(100%,1160px)}h2{margin:36px 0 12px;color:var(--ink);font-size:21px;line-height:1.3}.lead{color:var(--ink);font-size:19px}.facts{color:var(--muted);font-size:15px}
table{width:100%;border-collapse:collapse;font-size:15px;line-height:1.5}th,td{padding:12px 14px 12px 0;text-align:left;vertical-align:top;border-top:1px solid var(--line);overflow-wrap:anywhere}thead th{border-top:0;color:var(--muted);font-size:13px;font-weight:600}tbody th{color:var(--ink);font-weight:600}
.cases th:first-child{width:26%}.cases td:nth-child(2),.cases td:nth-child(3){width:29%}.sub{display:block;color:var(--muted);font-size:13px;font-weight:400}.better{font-weight:600;color:var(--ink)}tr:target{background:#fff6ec}ul{margin:0;padding-left:20px}li{margin:0 0 8px}
@media (max-width:760px){thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}table,tbody,tr,th,td{display:block}.cases th:first-child,.cases td{width:auto!important}tr{padding:16px 0;border-top:1px solid var(--line)}th,td{padding:0 0 6px;border:0}td::before{content:attr(data-label) ": ";color:var(--muted);font-weight:600}}`

const time=(iso:string)=>`<time datetime="${iso}">${iso.slice(0,10)} ${iso.slice(11,19)}</time>`

/** One dry run with every case. Times are UTC, as the old service's events carried their own offsets. */
export async function dryRunDocument(env:Bindings,request:Request){
 const id=path.exec(new URL(request.url).pathname)![1]
 const saved=await env.DB.prepare('SELECT result FROM dry_runs WHERE id=?').bind(id).first<{result:string}>()
 if(!saved)return notFoundDocument()
 const run=JSON.parse(saved.result) as Report,service=escapeHtml(run.service[0].toUpperCase()+run.service.slice(1))
 const recorded=run.all.some(c=>c.basis==='side_by_side')
 // Keep the saved scores, receipts and case links. The old report alone cannot reconstruct the original evidence.
 const earlier=run.gaps===undefined&&run.all.some(c=>c.watched)
 const score=earlier?'Original score':'Did better'
 const warning=earlier?`<p id="earlier"><strong>Earlier comparison.</strong> This report may count missing check results as missed alerts or replay outages Uptime had already monitored. Treat those cases and affected totals as unknown. Run the comparison again with the original outages and receipts.</p>`:''
 const names:Record<string,string>={old:service,new:productName,same:'Neither'}
 const better=(value:Better)=>`<span class="better">${value?names[value]:'Not judged'}</span>${earlier&&value?'<a class="sub" href="#earlier">About this earlier score</a>':''}`
 const heads=(...labels:string[])=>`<thead><tr>${labels.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead>`
 const evidence=run.basis==='side_by_side'
  ?run.all.some(c=>c.partial)?'Some outages began before Uptime started checking. The comparison uses the available record.':'This comparison uses the two services’ retained records.'
  :`Replayed with the checks and alert rules saved when this ran${recorded?', or read from the record where Uptime was already checking':''}.`
 const card=`<h1>Dry run against ${escapeHtml(run.service)}</h1>${warning}<p class="lead">${escapeHtml(run.headline)}</p>
<p class="facts">${time(run.period.from)} to ${time(run.period.to)}. ${evidence} Ran ${time(run.ran_at)}. All times are UTC. No one was alerted and no live figure changed.</p>
<h2>In short</h2><table>${heads('Measure',service,productName,score)}<tbody>${run.measures.map(m=>`<tr><th scope="row">${escapeHtml(m.label)}</th><td data-label="${service}">${escapeHtml(m.old??'Not known')}</td><td data-label="${productName}">${escapeHtml(m.new)}</td><td data-label="${score}">${better(m.better)}</td></tr>`).join('')}</tbody></table>
<h2>Every case (${run.cases})</h2>${run.all.length?`<table class="cases">${heads('Outage',service,productName,score)}<tbody>${run.all.map(c=>`<tr id="case-${c.n}"><th scope="row">${escapeHtml(c.title)}<span class="sub">Case ${c.n} · ${time(c.at)}</span>${c.address===c.title?'':`<span class="sub">${escapeHtml(c.address)}</span>`}</th><td data-label="${service}">${escapeHtml(c.old)}</td><td data-label="${productName}">${escapeHtml(c.new)}<span class="sub">${escapeHtml([...(c.watched?[c.basis==='replay'?'Replayed.':'From the record.']:[]),c.note].join(' ').trim())}</span></td><td data-label="${score}">${better(c.better)}</td></tr>`).join('')}</tbody></table>`:'<p>There is no outage or alert in this period.</p>'}
<h2>What this cannot show</h2><ul>${run.not_compared.map(line=>`<li>${escapeHtml(line)}</li>`).join('')}</ul>`
 return new Response(shellDocument({title:`Dry run · ${productName}`,card,style}),{headers:documentHeaders})
}
