#!/usr/bin/env node
import {randomUUID} from 'node:crypto';
import {parseArgs} from 'node:util';
import {readFile} from 'node:fs/promises';
import {readPingdomApiFiles} from './pingdom-api-files.mjs';
import {decodeDefinitionBytes, parseJson} from '../src/domain/definitions/format.ts';

const hex = /^[a-f0-9]{64}$/;
const steps = ['stage', 'preview', 'apply', 'replay', 'undo'];

async function run() {
 const [step, ...args] = process.argv.slice(2);
 if (!steps.includes(step)) throw Error('Choose stage, preview, apply, replay or undo.');
 const {values} = parseArgs({args, options: {
  origin: {type: 'string'}, response: {type: 'string', multiple: true}, 'captured-at': {type: 'string'},
  locations: {type: 'string'}, 'stage-id': {type: 'string'}, digest: {type: 'string'},
 }});
 if (!values.origin) throw Error('Supply the installation with --origin.');
 const url = new URL(values.origin);
 if (url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
  (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) {
  throw Error('Use an HTTPS installation origin. HTTP is available on loopback.');
 }
 const token = process.env.UPTIME_BUSINESS_AGENT_TOKEN;
 if (!token) throw Error('Set UPTIME_BUSINESS_AGENT_TOKEN to the Business agent access token for this installation.');
 const headers = {'content-type': 'application/json', authorization: `Bearer ${token}`};
 async function post(path, body) {
  const response = await fetch(url.origin + path, {method: 'POST', redirect: 'error', headers, body: JSON.stringify(body)});
  const value = await response.json();
  if (!response.ok || value.error || value.result?.isError) {
   const error = value.result?._meta?.['com.runeditrun/error'] ?? value.error;
   const code = error?.code ?? (typeof error === 'string' ? error : 'request_failed');
   throw Error(`Pingdom ${step} refused (HTTP ${response.status}): ${error?.reason ?? code}`);
  }
  return value;
 }
 if (step === 'stage') {
  if (values['stage-id'] || values.digest) throw Error('Stage accepts response files, capture time and optional location mappings.');
  const capture = await readPingdomApiFiles({responses: values.response, capturedAt: values['captured-at']});
  const locations = values.locations ? parseJson(decodeDefinitionBytes(await readFile(values.locations)), 'locations file') : {};
  return post('/api/rer/pingdom-move/stage', {capture, locations});
 }
 if (values.response || values['captured-at'] || values.locations) throw Error('Supply response files and locations to stage first.');
 const stageId = values['stage-id'];
 if (!stageId || !hex.test(stageId)) throw Error('Supply the stage handle with --stage-id.');
 const toolArgs = {stage_id: stageId};
 if (step !== 'preview') {
  if (!values.digest || !hex.test(values.digest)) throw Error('Supply the reviewed digest with --digest.');
  toolArgs.digest = values.digest;
  toolArgs.idempotency_key = randomUUID();
 }
 const name = step === 'replay' ? 'apply' : step;
 const value = await post('/mcp', {jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name: `uptime.pingdom.${name}`, arguments: toolArgs}});
 if (!value.result?.structuredContent) throw Error(`Pingdom ${step} returned no result.`);
 return value.result.structuredContent;
}

try { console.log(JSON.stringify(await run())); }
catch (error) { console.error(error.message); process.exitCode = 1; }
