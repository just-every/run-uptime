import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { providerFixture } from './provider-fixture.mjs';

// Keeps the canonical SQLite-backed provider alive across real CLI processes.
// Only loopback RPC is used: neither the bridge nor preload contacts a provider.
export async function providerBridge(t, environment = 'production') {
  const fixture = providerFixture();
  const key = randomBytes(32).toString('hex');
  const uploads = [], failures = [];
  let healthRequests = 0, interruptGroupedImport = false, interruptedGroupedImport = false, interruptedGroup;
  let tokenRetirement;
  const server = createServer(async (request, response) => {
    try {
      assert.ok(request.headers['x-test-key'] === key, 'authenticated test bridge request');
      assert.equal(request.method, 'POST');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks).toString());
      const target = new URL(input.url);
      assert.ok(['https://api.cloudflare.com', `https://uptime-monitor-${environment}.fixture-account.workers.dev`, `https://${fixture.accountId}.r2.cloudflarestorage.com`].includes(target.origin));
      if (target.origin === `https://uptime-monitor-${environment}.fixture-account.workers.dev`) healthRequests++;
      const headers = input.headers;
      const bytes = Buffer.from(input.body, 'base64');
      let body = target.hostname.endsWith('.r2.cloudflarestorage.com') ? bytes : bytes.length ? bytes.toString() : undefined;
      let result;
      if (headers['content-type']?.startsWith('multipart/form-data')) {
        body = await new Response(bytes, { headers }).formData();
      }
      // The original fixture uses plain header objects with this casing.
      if (headers.authorization) { headers.Authorization = headers.authorization; delete headers.authorization; }
      if (target.origin === `https://${fixture.accountId}.r2.cloudflarestorage.com` && input.method === 'PUT') {
        const sql = bytes.toString();
        const names = [...sql.matchAll(/INSERT INTO d1_migrations\(name,sha256,state\) VALUES \('([^']+)'/g)].map(match => match[1]);
        const applied = fixture.state.databases[0]?.db.prepare("SELECT COUNT(*) AS n FROM d1_migrations WHERE state='applied'").get().n ?? 0;
        if (interruptGroupedImport && applied > 0 && names.length > 1) {
          interruptGroupedImport = false; interruptedGroupedImport = true;
          interruptedGroup = names;
          result = new Response('test interruption before grouped migration import', { status: 503 });
        }
      }
      if (target.pathname === `/client/v4/accounts/${fixture.accountId}/workers/scripts/uptime-monitor-${environment}` && input.method === 'PUT') {
        uploads.push({ method: input.method });
      }
      if (tokenRetirement && input.method === 'DELETE' && target.pathname.endsWith('/secrets/SETUP_TOKEN')) {
        const {arrive, released} = tokenRetirement;
        tokenRetirement = undefined;
        arrive();
        await released;
      }
      if (result === undefined) result = await fixture.fetch(input.url, { method: input.method, headers: { ...headers, ...(headers['content-length'] ? { 'Content-Length': headers['content-length'] } : {}) }, body, redirect: 'error' });
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()).toString('base64') }));
    } catch (error) {
      failures.push(error);
      response.statusCode = 500; response.end('test-provider-error');
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fixture.close();
    assert.deepEqual(failures, [], 'test provider must handle every real controller request');
  });
  return { ...fixture, uploads, get healthRequests() { return healthRequests; },
    holdTokenRetirement() {
      const {promise:started, resolve:arrive} = Promise.withResolvers();
      const {promise:released, resolve:release} = Promise.withResolvers();
      tokenRetirement = {arrive, released};
      return {started, release};
    },
    interruptBeforeGroupedMigrationImport() { interruptGroupedImport = true; },
    get interruptedGroupedImport() { return interruptedGroupedImport; },
    get interruptedGroup() { return interruptedGroup; },
    transport: { origin: `https://uptime-monitor-${environment}.fixture-account.workers.dev`, bridge: `http://127.0.0.1:${server.address().port}`, key },
  };
}
