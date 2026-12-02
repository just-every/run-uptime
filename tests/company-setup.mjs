import assert from 'node:assert/strict';
import {randomUUID,webcrypto} from 'node:crypto';
import {join} from 'node:path';
import {validateConfiguration} from '../src/domain/startup-config.mjs';
import {signJws,seconds} from '../src/base/modules/agent-door/conformance/crypto.mjs';
import {authRequest,emailSignIn,testAuthBindings} from './auth-test-support.mjs';
import {availablePorts,cleanupDirectory,migratedWorker,runtimeDirectory} from './notify-acceptance-runtime.mjs';

// Upgrade path for a claimed install whose owner never visited /setup. The
// Business sends the profile without the owner's browser cookie or password.
const directory=await runtimeDirectory(),[port]=await availablePorts(1),origin='http://127.0.0.1:'+port;
const issuer='https://business.example.test',installationId=randomUUID(),business=randomUUID(),kid='company-test';
const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const keys={[kid]:await webcrypto.subtle.exportKey('jwk',pair.publicKey)};
const bindings={...testAuthBindings,UPTIME_START_URL:'https://example.com/store',UPTIME_ORIGIN:origin,
 RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,keys})};
const currentEmail='fern@company.example.test',externalUrl='https://independent.example.test/';
assert.throws(()=>validateConfiguration({UPTIME_START_URL:'https://app.localhost/'},{scope:'settings',suppliedOnly:true}),/UPTIME_START_URL/);
const call=authRequest(origin);
async function profile(name,rev,overrides={}){
 const iat=seconds();
 return {settings:await signJws(pair.privateKey,kid,'rer-business-settings+jwt',{v:1,iss:issuer,aud:origin,sub:installationId,
  business,email:currentEmail,jti:randomUUID(),iat,exp:iat+300,rev,values:{display_name:name},logo:null,team:null,...overrides})};
}
const publicState=async()=>(await (await call('/setup/state')).json()).state;
let worker;
try{
 const persist=join(directory,'worker');
 const original=await migratedWorker({port,persist,bindings:{...testAuthBindings,UPTIME_ORIGIN:origin}});worker=original.worker;
 assert.equal((await call('/auth/bootstrap',{token:bindings.SETUP_TOKEN,displayName:'Fern Morris'})).status,303);
 const originalCookie=await emailSignIn(origin,{bindings,secondFactor:false});
 assert.equal((await call('/api/profile',{email:currentEmail},{cookie:originalCookie})).status,200);
 await original.DB.prepare('UPDATE external_check SET url=? WHERE id=1').bind(externalUrl).run();
 await worker.dispose();worker=null;
 const runtime=await migratedWorker({port,persist,bindings});worker=runtime.worker;
 const cookie=await emailSignIn(origin,{bindings:{...bindings,OWNER_EMAIL:currentEmail},secondFactor:false});
 const postProfile=body=>call('/api/rer/business-settings',body);
 const privateRead=async path=>(await call(path,undefined,{cookie})).json();
 assert.equal(await publicState(),'unclaimed');
 assert.equal((await postProfile(await profile('Wrong owner',1,{email:bindings.OWNER_EMAIL}))).status,403);
 assert.equal(await publicState(),'unclaimed');

 // Fail the native revision insert after the profile is durably accepted.
 // Retrying the same signed delivery must repair both the monitor and marker.
 const {DB}=runtime;
 const accepted=await profile('Fern Works',1);
 await DB.prepare("CREATE TRIGGER refuse_first_revision BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT,'simulated storage failure'); END").run();
 assert.equal((await postProfile(accepted)).status,503,'the current owner profile attempts first run even after the owner changed their sign-in email');
 assert.equal(await publicState(),'unclaimed');
 assert.equal(await DB.prepare('SELECT COUNT(*) FROM monitors').first('COUNT(*)'),0);
 await DB.prepare('DROP TRIGGER refuse_first_revision').run();
 const repeats=await Promise.all([postProfile(accepted),postProfile(accepted)]);
 for(const r of repeats)assert.equal(r.status,409,'Business reports that it already received this profile revision');
 assert.equal(await publicState(),'claimed');
 assert.equal((await call('/setup',undefined,{cookie})).headers.get('location'),'/app/monitors');
 const {operator}=await privateRead('/auth/session');
 assert.equal(operator.email,currentEmail);assert.equal(operator.displayName,'Fern Morris');assert.equal(operator.role,'owner');
 assert.deepEqual(await privateRead('/api/installation-name'),{installationName:'Fern Works'});
 const {monitors}=await privateRead('/api/overview');
 assert.equal(monitors.length,1);assert.equal(monitors[0].revision,1);
 assert.equal(monitors[0].definition.url,bindings.UPTIME_START_URL);
 assert.equal(monitors[0].definition.enabled,true);
 assert.equal(monitors[0].definition.intervalMs,60000);
 assert.ok(monitors[0].definition.freshnessMs>monitors[0].definition.intervalMs,'a passing check stays fresh until the next scheduled slot');
 assert.equal(monitors[0].definition.externalCheck,'settings','the first website uses the existing independent external check');
 assert.equal(await DB.prepare('SELECT url FROM external_check WHERE id=1').first('url'),externalUrl);
 assert.equal((await postProfile(await profile('Fern Workshop',2))).status,200);
 assert.deepEqual(await privateRead('/api/installation-name'),{installationName:'Fern Workshop'});
 assert.equal((await privateRead('/api/overview')).monitors.length,1);
 assert.equal((await call('/api/overview')).status,401);
 console.log('Signed Business profile completed first run, preserved ownership and one monitor across failure, concurrent retries and a company rename.');
}finally{await worker?.dispose();await cleanupDirectory(directory)}
