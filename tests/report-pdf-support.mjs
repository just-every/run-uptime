import assert from 'node:assert/strict';
import {decodePDFRawStream,PDFName} from 'pdf-lib';

// Read the printed lines through the bundled font's Unicode map, independent of PDF metadata.
const decode=stream=>Buffer.from(decodePDFRawStream(stream).decode()).toString();
export function assertReportSheets(pdf,report){
 const pages=pdf.getPages();
 const fonts=pages[0].node.Resources().lookup(PDFName.of('Font'));
 const font=pdf.context.lookup(fonts.entries()[0][1]);
 const cmap=decode(font.lookup(PDFName.of('ToUnicode')));
 const glyphs=new Map();
 for(const [,id,hex] of cmap.matchAll(/<([\dA-F]{4})> <([\dA-F]+)>/g))
  glyphs.set(id,Buffer.from(hex,'hex').swap16().toString('utf16le'));
 const sheets=pages.map(page=>{
  const content=decode(page.node.Contents().lookup(0));
  return Array.from(content.matchAll(/<([\dA-F]+)> Tj/g),([,line])=>line.replace(/.{4}/g,id=>glyphs.get(id))).join(' ');
 });
 // The JSON and PDF downloads have their own generation timestamps.
 const generated=sheets[0].match(/Generated .+? \/ \S+/)?.[0];
 assert.ok(generated?.endsWith(' / '+report.period.timeZone));
 const period=sheets[0].match(/Period: .+? exclusive/)?.[0];
 assert.ok(period);
 const {name,id,revision}=report.monitor;
 for(const [index,sheet] of sheets.entries()){
  for(const label of [name,`Monitor ${id} / revision ${revision}`,generated,period,`Page ${index+1} of ${pages.length}`])
   assert.ok(sheet.includes(label),`Missing "${label}" on report page ${index+1}`);
 }
 assert.equal(sheets.join(' ').match(/UTC bucket \d/g)?.length,report.latency.series.length);
 return sheets;
}
