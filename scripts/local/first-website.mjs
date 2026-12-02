import {createHash,createHmac} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {websiteReport,websiteReportSql} from '../../src/domain/first-website-report.mjs';

// Resolve exactly the named D1 file the local Worker opened. This is the
// same Miniflare name derivation used by rer's native archive preflight.
export async function localWebsiteReport(root) {
 const config=JSON.parse(await readFile(join(root,'dist/server/wrangler.json'),'utf8'));
 const {database_id}=config.d1_databases.find(db=>db.binding==='DB');
 const namespace='miniflare-D1DatabaseObject';
 const key=createHash('sha256').update(namespace).digest();
 const digest=value=>createHmac('sha256',key).update(value).digest().subarray(0,16);
 const name=digest(database_id);
 const file=Buffer.concat([name,digest(name)]).toString('hex')+'.sqlite';
 const db=new DatabaseSync(join(root,'.wrangler/state/v3/d1',namespace,file),{readOnly:true});
 try {
  // The private runner has started. Allow one check timeout for its first
  // scheduled result. A slow result stays explicitly unknown.
  const query=db.prepare(websiteReportSql),deadline=Date.now()+10_000;
  for (;;) {
   const row=query.get();
   if (!row?.enabled || row.observedAt || Date.now()>=deadline) return websiteReport(row);
   await delay(250);
  }
 } finally {db.close();}
}
