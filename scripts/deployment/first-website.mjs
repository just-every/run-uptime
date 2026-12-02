import { readFile } from 'node:fs/promises';
import { cloudflare } from '@runeditrun/rer/modules/deploy-kit/provider';
import { ownerResourceName } from '@runeditrun/rer/modules/deploy-kit/owner';
import { websiteReport, websiteReportSql } from '../../src/domain/first-website-report.mjs';

// After the deploy's health check, which adds the deploy's website as the first monitor (src/domain/first-website.server.ts),
// read the live database once and say what Uptime is watching, so the deploy output names it. A failed read says so; it
// never fails a deploy that is already live.
export async function firstWebsiteLine({ env, statePath, worker }) {
 if (!env.UPTIME_START_URL) return undefined;
 try {
  const state = JSON.parse(await readFile(statePath, 'utf8')), id = state.owned?.d1?.[ownerResourceName(worker, 'DB')]?.id;
  if (typeof id !== 'string') throw new Error('no-database-record');
  const api = cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const [{ results: [row] }] = await api.request(`/d1/database/${id}/query`, { method: 'POST', body: { sql: websiteReportSql } });
  return websiteReport(row) ?? 'No first website decision was recorded. Open /setup to choose a website.';
 } catch {
  return 'Could not read the first website monitor after deployment. Sign in to check its status.';
 }
}
