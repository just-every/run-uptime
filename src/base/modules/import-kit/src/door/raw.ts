import { Buffer } from 'node:buffer';
import type { ParsedRecord, ReaderLimits, SourceBundle } from '../types.ts';
import { limitsFor, RecordCollector, safeValue, textId } from '../readers/records.ts';
import { fail } from '../readers/errors.ts';
import { heldCredential } from '../provenance/credentials.ts';
import type { ImportDoorRawRuntimeOptions } from './types.ts';
import type { UploadRow } from './uploads.ts';

type RawUpload = Pick<UploadRow, 'name' | 'bundle_sha256' | 'total_bytes'>;
export async function readRawSource(options: ImportDoorRawRuntimeOptions, upload: RawUpload, bytes: Uint8Array, namespace: string, limits: ReaderLimits): Promise<SourceBundle> {
  return (await readRawSourceRemovals(options,upload,bytes,namespace,limits)).source;
}
/** Upload custody is already verified. Never decode it before the seed reads it.
 * A record holding a credential loses it, or is left out and named, as in the
 * other formats; the exact original is then withheld. */
export async function readRawSourceRemovals(options: ImportDoorRawRuntimeOptions, upload: RawUpload,
  bytes: Uint8Array, namespace: string, limits: ReaderLimits): Promise<{source: SourceBundle; liveCredentialsRemoved: boolean}> {
  const bounded = limitsFor(limits), location = {artifact: upload.name};
  textId(upload.name); safeValue(upload.name);
  if (bytes.byteLength > bounded.maxBytes) fail('SOURCE_BYTE_LIMIT',location);
  // Snapshot custody before the callback, whose working buffer may be mutated.
  const base64 = Buffer.from(bytes).toString('base64');
  let records: ParsedRecord[];
  try {
    records = await options.readRaw({bytes:Uint8Array.from(bytes),name:upload.name,sha256:upload.bundle_sha256,size:upload.total_bytes},Object.freeze({...bounded}));
  } catch { fail('SOURCE_RAW_READER_FAILED',location); }
  const collector = new RecordCollector(namespace,bounded,[]);
  if (!Array.isArray(records)) fail('INVALID_PARSED_RECORDS',location);
  // Only a record the strict rule refuses is cleaned: the rest come in exactly as read.
  for (const record of records) collector.add([record],location,upload.bundle_sha256,heldCredential(record) === undefined ? undefined : {secrets:[]});
  collector.bundle.artifacts.push({name:upload.name,sha256:upload.bundle_sha256,size:upload.total_bytes,
    original:collector.credentialsRemoved ? {status:'unavailable',reason:'credentials-removed'} : {status:'available',base64}});
  return {source:collector.bundle,liveCredentialsRemoved:collector.liveCredentialsRemoved};
}
