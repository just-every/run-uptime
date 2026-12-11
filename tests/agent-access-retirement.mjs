import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {accessToken, seconds, signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';

export async function proveAccessRetirement(context, monitorId) {
 const {business, origin, signer} = context;
 const tokenId = randomUUID(), now = seconds(), expires = now + 300;
 const retired = await accessToken(context, {jti:tokenId, exp:expires, scope:'uptime:read'});
 const sibling = await accessToken(context, {exp:expires, scope:'uptime:read'});
 const read = async token => {
  const reply = await context.tool('uptime.monitors.read', {id:monitorId}, {token});
  if (reply.status === 200) assert.equal(reply.result.structuredContent.id, monitorId);
  return reply.status;
 };
 assert.equal(await read(retired), 200);
 assert.equal(await read(sibling), 200);
 const revocation = await signJws(signer.privateKey, signer.kid, 'rer-agent-access-revocation+jwt', {
  iss:signer.issuer, aud:origin, business, installation_id:signer.installationId,
  token_id:tokenId, token_exp:expires, iat:now, exp:expires,
 });
 for (let delivery = 0; delivery < 2; delivery++) {
  const response = await context.request('/api/rer/agent-access/revoke', {
   method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({revocation}),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {revoked:true, business, installation_id:signer.installationId, token_id:tokenId});
  assert.equal(await read(retired), 401);
  assert.equal(await read(sibling), 200);
 }
}
