import { readFile } from 'node:fs/promises';
import { cloudflare } from '@runeditrun/rer/modules/deploy-kit/provider';
import { ownerResourceName } from '@runeditrun/rer/modules/deploy-kit/owner';

// After the deploy's health check, which adds the deploy's website as the first monitor (src/domain/first-website.server.ts),
// read the live database once and say what Uptime is watching, so the deploy output names it. A failed read says so; it
// never fails a deploy that is already live.
export async function firstWebsiteLine({ env, statePath, worker }) {
 if (!env.UPTIME_START_URL) return undefined;
 const url = URL.canParse(env.UPTIME_START_URL) ? new URL(env.UPTIME_START_URL).href : env.UPTIME_START_URL;
 try {
  const state = JSON.parse(await readFile(statePath, 'utf8')), id = state.owned?.d1?.[ownerResourceName(worker, 'DB')]?.id;
  if (typeof id !== 'string') throw new Error('no-database-record');
  const api = cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const sql = "SELECT (SELECT json_extract(definition,'$.intervalMs') FROM monitors WHERE json_extract(definition,'$.url')=?1 AND json_extract(definition,'$.enabled')=1 LIMIT 1) AS interval_ms,(SELECT added FROM uptime_first_website WHERE id=1) AS added";
  const [{ results: [row] }] = await api.request(`/d1/database/${id}/query`, { method: 'POST', body: { sql, params: [url] } });
  if (Number.isSafeInteger(row?.interval_ms)) return `Uptime is watching ${url} ${row.interval_ms === 60000 ? 'every minute' : `every ${Math.round(row.interval_ms / 1000)} seconds`}. ${(env.MAIL_PROVIDER || 'none') === 'none' ? 'Email is off, so nobody is told about an outage yet: add a Slack or webhook destination under Settings › Alerts.' : "Alerts go to the owner's sign-in address after setup finishes."}`;
  return `Uptime is not watching ${url}: ${row?.added === 0 ? 'this installation already had monitors, and Uptime never changes them' : row?.added === 1 ? 'it was added once and has since been removed or paused; Uptime does not add it again' : 'the health check could not add it; see the Worker log for the refusal and add a monitor in the console'}.`;
 } catch {
  return `Could not read whether Uptime is watching ${url}; the owner sees it under Monitors after signing in.`;
 }
}
