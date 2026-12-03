import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { DEFINITION_BYTES, decodeDefinitionBytes, parseJson } from '../src/domain/definitions/format.ts';
import { refusedRead } from '../src/domain/pingdom-move/api-responses.ts';

const responsePath = /^\/(?:checks(?:\/[1-9]\d*)?|alerting\/(?:contacts|teams)|maintenance|summary\.outage\/[1-9]\d*)$/;
const usage = message => Object.assign(new Error(message), { exitCode: 2 });

async function readPage(filePath, label, endpoint) {
 const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  .catch(() => { throw new Error(`Cannot open the saved Pingdom response for ${label}.`); });
 try {
  const stat = await file.stat();
  if (!stat.isFile()) throw new Error(`The saved Pingdom response for ${label} must be a regular file.`);
  if (stat.size > DEFINITION_BYTES) throw new Error(`The saved Pingdom response for ${label} exceeds 2 MiB.`);
  const chunks = [];
  for await (const chunk of file.createReadStream({ start: 0, end: DEFINITION_BYTES, autoClose: false })) chunks.push(chunk);
  const page = parseJson(decodeDefinitionBytes(Buffer.concat(chunks)), `saved Pingdom response for ${label}`);
  // A 403 for /maintenance is kept: the move names maintenance windows as unknown instead of refusing.
  if (endpoint === '/maintenance' && refusedRead(page)) return page;
  if (!page || typeof page !== 'object' || Array.isArray(page) || Object.hasOwn(page, 'error')) {
   throw new Error(`Supply one successful Pingdom JSON response body for ${label}.`);
  }
  return page;
 } finally {
  await file.close();
 }
}

export async function readPingdomApiFiles({ responses, capturedAt }) {
 if (typeof capturedAt !== 'string' || !/^\d{1,12}$/.test(capturedAt) || Number(capturedAt) > 253402300799) {
  throw usage('--captured-at needs a Unix timestamp in seconds.');
 }
 if (!responses?.length) throw usage('Supply the saved Pingdom files with --response PATH=FILE.');

 const pages = new Map();
 let bytes = 0;
 for (const [index, argument] of responses.entries()) {
  const separator = argument.indexOf('=');
  const endpoint = argument.slice(0, separator);
  const filePath = argument.slice(separator + 1);
  if (separator < 0 || !responsePath.test(endpoint) || !filePath) {
   throw usage(`Response ${index + 1} needs a supported Pingdom API 3.1 path and local file as PATH=FILE.`);
  }
  const page = await readPage(filePath, `${endpoint} (response ${index + 1})`, endpoint);
  bytes += Buffer.byteLength(JSON.stringify(page));
  if (bytes > DEFINITION_BYTES) throw new Error('The combined Pingdom responses exceed 2 MiB.');
  if (!pages.has(endpoint)) pages.set(endpoint, []);
  pages.get(endpoint).push(page);
 }

 const capture = {
  format: 'pingdom-api-3.1',
  capturedAt: Number(capturedAt),
  responses: Object.fromEntries([...pages].map(([endpoint, list]) => [endpoint, list.length === 1 ? list[0] : list])),
 };
 if (Buffer.byteLength(JSON.stringify(capture)) > DEFINITION_BYTES) throw new Error('The combined Pingdom capture exceeds 2 MiB.');
 return capture;
}
