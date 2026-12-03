import assert from 'node:assert/strict';
import {randomUUID, webcrypto} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {accessToken, autonomousPolicy, policyEnvelope, seconds, signJws} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {authRequest} from './auth-test-support.mjs';

export async function pingdomBusiness(origin, email) {
 const pair = await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'}, true, ['sign','verify']);
 const issuer = 'https://business.example.test', installationId = randomUUID(), kid = 'pingdom-move';
 const keys = {[kid]: await webcrypto.subtle.exportKey('jwk', pair.publicKey)};
 const context = {origin, business:randomUUID(), consent:randomUUID(), agentId:'pingdom-move-'+randomUUID(), revision:0, seq:0,
  surface:{specialist:'monitoring-operator',tools:[{scope:'uptime:operate'}]}, signer:{issuer,installationId,kid,privateKey:pair.privateKey},
  person:{email,sub:randomUUID()}};
 const call = authRequest(origin);
 return {
  bindings:{RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_APP_ORIGIN:origin,
   RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(keys),RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys})},
  async pair() {
   const iat = seconds();
   const settings = await signJws(pair.privateKey,kid,'rer-business-settings+jwt',{v:1,iss:issuer,aud:origin,sub:installationId,
    business:context.business,email,owner_id:context.person.sub,jti:randomUUID(),iat,exp:iat+300,rev:1,values:{},logo:null,team:null});
   assert.equal((await call('/api/rer/business-settings',{settings})).status,200,'Business pairs with the admitted owner');
   const {policy} = await policyEnvelope(context,autonomousPolicy());
   assert.equal((await call('/api/rer/agent-policy',{policy})).status,200,'Business adopts its standing policy');
  },
  token: overrides => accessToken(context,overrides),
 };
}

// Write individual simulated response bodies in the same wire shape as saved vendor JSON.
// No export wrapper is passed to the CLI, and deliberate non-exported editor settings stay behind.
export async function pingdomResponseFiles(capture, directory) {
 const responses = structuredClone(capture.responses);
 for (const page of [responses['/checks']].flat()) {
  for (const summary of page.checks) {
   const check = responses['/checks/'+summary.id]?.check ?? summary;
   const saved = capture.savedSettings[summary.id];
   if (saved.userids) check.userids = saved.userids.split(',').map(Number);
   else delete check.userids;
   check.teams = saved.teamids ? saved.teamids.split(',').map(id=>({id:Number(id)})) : [];
   summary.severity_level = check.severity ?? summary.severity;
   delete check.severity;
   delete summary.severity;
   for (const key of ['probe_filters','sendnotificationwhendown','notifyagainevery','notifywhenbackup']) if (saved[key] !== undefined) check[key] = saved[key];
   if (check.probe_filters?.length === 0) delete check.probe_filters;
   if (summary.id === 7307) check.probe_filters = ['region: NA'];
   if (check.type?.http) check.type.http.requestheaders = {'User-Agent':'Synthetic Linden status check'};
   if (summary.id === 7309) Object.assign(check.type.http,{username:'synthetic-probe-user',password:'synthetic-only-request-value'});
  }
 }
 for (const contact of responses['/alerting/contacts'].contacts) {
  const targets = contact.notification_targets;
  for (const target of Array.isArray(targets) ? targets.filter(target => 'address' in target) : targets.email) {
   target.severity = target.severity.toLowerCase();
  }
 }
 const args = ['--captured-at',String(capture.capturedAt)];
 for (const [path,pages] of Object.entries(responses)) {
  for (const [index,page] of [pages].flat().entries()) {
   const file = join(directory,path.slice(1).replaceAll('/','-')+'-'+index+'.json');
   await writeFile(file,JSON.stringify(page),{mode:0o600});
   args.push('--response',path+'='+file);
  }
 }
 return args;
}
