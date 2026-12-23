import { Buffer } from 'node:buffer';
import type { Json, PaginationCursorPolicy, ParsedRecord, ReaderLimits, SourceBundle, SourceCredentialPolicy, SourceLocation } from '../types.ts';
import { assertNoCredentials, canonicalJson, sha256 } from '../provenance/identity.ts';
import { CredentialError, credentialFieldText, heldCredential, liveCredentialRemoved, paginationPolicy, reflectedCredentialMatcher, removeCredentials, withholdsOriginal, type RemovedCredential } from '../provenance/credentials.ts';
import { reflectedNumberCredentialMatcher } from '../provenance/numeric-credentials.ts';
import { fail, ReaderError } from './errors.ts';

export function readerPaginationPolicy(value: unknown): PaginationCursorPolicy | undefined {
  try { return paginationPolicy(value); } catch { fail('INVALID_PAGINATION_CURSOR_POLICY'); }
}
export function readerCredentialPolicy(value: unknown): SourceCredentialPolicy {
  if (value !== undefined && value !== 'refuse' && value !== 'remove') fail('INVALID_CREDENTIAL_POLICY');
  return value ?? 'refuse';
}

export const DEFAULT_LIMITS = { maxBytes: 64 * 1024 * 1024, maxRecords: 100_000, maxRecordBytes: 1024 * 1024 };
export function limitsFor(input: ReaderLimits = {}): Required<ReaderLimits> {
  const limits = { ...DEFAULT_LIMITS, ...input };
  for (const value of Object.values(limits)) if (!Number.isSafeInteger(value) || value < 1) fail('INVALID_READER_LIMIT');
  return limits;
}
export function textId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) fail('INVALID_SOURCE_ID');
}
export function safeValue(value: unknown, secrets: readonly string[] = [], location?: SourceLocation, policy?: PaginationCursorPolicy): string {
  let json: string;
  try {
    json = canonicalJson(value);
    assertNoCredentials(value, policy);
  } catch (error) { fail('INVALID_OR_CREDENTIAL_SOURCE_DATA', location, error instanceof CredentialError ? credentialFieldText(error.field) : undefined); }
  if (repeatsCredential(value, secrets)) fail('CREDENTIAL_IN_SOURCE_DATA', location, credentialFieldText({ kind: 'reflected' }));
  return json;
}
/** Inspect scalar values; JSON escaping and numeric coercion cannot hide authentication. */
function repeatsCredential(value: unknown, secrets: readonly string[]): boolean {
  const reflectsCredential = reflectedCredentialMatcher(secrets);
  const reflectsNumber = reflectedNumberCredentialMatcher(secrets, reflectsCredential);
  const check = (item: unknown): boolean => {
    if (typeof item === 'string') return reflectsCredential(item);
    if (typeof item === 'number') return reflectsNumber(String(item));
    if (item === null || typeof item === 'boolean') return reflectsCredential(String(item));
    return !!item && typeof item === 'object' && Object.entries(item).some(([key, child]) => check(key) || check(child));
  };
  return check(value);
}

export class RecordCollector {
  readonly bundle: SourceBundle = { records: [], artifacts: [], diagnostics: [] };
  readonly seen = new Map<string, string>();
  readonly namespace: string;
  readonly limits: Required<ReaderLimits>;
  readonly secrets: readonly string[];
  readonly paginationCursorPolicy?: PaginationCursorPolicy;
  /** A record lost a credential value, so the source's original bytes are withheld. */
  credentialsRemoved = false;
  /** A record lost a live credential value, not only an exporter's marker. */
  liveCredentialsRemoved = false;
  /** Records named in the diagnostics and not brought in; they count toward the record limit. */
  private leftOut = 0;
  constructor(namespace: string, limits: Required<ReaderLimits>, secrets: readonly string[] = [], paginationCursorPolicy?: PaginationCursorPolicy) {
    paginationPolicy(paginationCursorPolicy);
    this.paginationCursorPolicy = paginationCursorPolicy;
    if (paginationCursorPolicy) this.bundle.paginationCursorPolicy = paginationCursorPolicy;
    textId(namespace); safeValue(namespace, secrets, undefined, paginationCursorPolicy);
    this.namespace = namespace; this.limits = limits; this.secrets = secrets;
  }
  /** With `removal`, each record's payload loses its plain credential values
   * (reported per record). One that still holds a credential, or repeats a value
   * removed from it or from the source value it came from (`removal.secrets`),
   * is left out and named, and the others come in. `removal.held` says the whole
   * source value could not be inspected: all its records are left out. */
  add(parsed: ParsedRecord[], location: SourceLocation, artifactHash: string, removal?: { secrets: readonly string[]; held?: string }): void {
    if (!Array.isArray(parsed)) fail('INVALID_PARSED_RECORDS', location);
    if (this.bundle.records.length + this.leftOut + parsed.length > this.limits.maxRecords) fail('SOURCE_RECORD_LIMIT', location);
    for (let record of parsed) {
      if (!record || typeof record !== 'object') fail('INVALID_PARSED_RECORD', location);
      try { textId(record.kind); textId(record.sourceId); } catch { fail('INVALID_PARSED_RECORD_ID', location); }
      let secrets = this.secrets, removed: RemovedCredential[] = [];
      if (removal) {
        let clean: ReturnType<typeof removeCredentials>;
        const held = removal.held;
        if (held !== undefined) { this.leaveOut(record, held, [...secrets, ...removal.secrets], location); continue; }
        try { clean = removeCredentials(record.payload, this.paginationCursorPolicy); } catch {
          const field = heldCredential(record.payload, this.paginationCursorPolicy);
          if (field === undefined) fail('INVALID_OR_CREDENTIAL_SOURCE_DATA', location);
          this.leaveOut(record, field, [...secrets, ...removal.secrets], location); continue;
        }
        record = { ...record, payload: clean.value };
        secrets = [...secrets, ...removal.secrets, ...clean.secrets];
        removed = clean.removed;
        if (removed.some(withholdsOriginal)) this.credentialsRemoved = true;
        if (removed.some(liveCredentialRemoved)) this.liveCredentialsRemoved = true;
      }
      let encoded: string;
      try { encoded = safeValue(record, secrets, location, this.paginationCursorPolicy); }
      catch (error) {
        const field = removal && error instanceof ReaderError
          ? error.field ?? heldCredential(record, this.paginationCursorPolicy) : undefined;
        if (field === undefined) throw error;
        this.leaveOut(record, field, secrets, location); continue;
      }
      if (Buffer.byteLength(encoded) > this.limits.maxRecordBytes) fail('SOURCE_RECORD_BYTE_LIMIT', location);
      if (record.pointer !== undefined && (typeof record.pointer !== 'string' || (record.pointer !== '' && !record.pointer.startsWith('/')))) fail('INVALID_SOURCE_POINTER', location);
      // Detach callback-owned objects; later callback mutations cannot alter earlier records.
      const payload: Json = JSON.parse(safeValue(record.payload, secrets, location, this.paginationCursorPolicy));
      const payloadHash = sha256(canonicalJson(payload));
      const actualLocation = { ...location, ...(record.pointer !== undefined ? { pointer: record.pointer } : {}) };
      const key = canonicalJson([record.kind, record.sourceId]);
      if (this.seen.has(key)) {
        const conflict = this.seen.get(key) !== payloadHash;
        this.bundle.diagnostics.push({ severity: conflict ? 'error' : 'warning', code: conflict ? 'DUPLICATE_SOURCE_CONFLICT' : 'DUPLICATE_SOURCE', message: conflict ? 'Source identity has different content.' : 'Source identity repeats identical content.', kind: record.kind, sourceId: record.sourceId, location: actualLocation });
      } else this.seen.set(key, payloadHash);
      this.bundle.records.push({ namespace: this.namespace, kind: record.kind, sourceId: record.sourceId, payload, payloadHash, artifactHash, location: actualLocation });
      for (const item of removed) this.bundle.diagnostics.push({ severity: 'warning', code: 'CREDENTIAL_REMOVED', message: removalMessage(item), kind: record.kind, sourceId: record.sourceId, location: actualLocation, field: item.path });
    }
  }
  /** Names a record that is not brought in: its kind and id unless they hold or
   * repeat a credential themselves, and always where it stood in the source. */
  private leaveOut(record: ParsedRecord, field: string, secrets: readonly string[], location: SourceLocation): void {
    this.leftOut++;
    this.credentialsRemoved = this.liveCredentialsRemoved = true;
    const name = { kind: record.kind, sourceId: record.sourceId };
    const nameable = heldCredential(name, this.paginationCursorPolicy) === undefined && !repeatsCredential(name, secrets);
    this.bundle.diagnostics.push({ severity: 'warning', code: 'CREDENTIAL_RECORD_LEFT_OUT',
      message: `This record was left out: it holds a ${field} that could not be taken out of it. Remove it at the source to bring the record in.`,
      ...(nameable ? name : {}), location });
  }
}

function removalMessage(item: RemovedCredential): string {
  const kept = 'the record is kept without it.';
  if (item.field.kind === 'url-userinfo') return 'A user name and password were removed from a URL; the record is kept.';
  if (item.field.kind === 'url-query') return `A credential query parameter was removed from a URL${item.withWords ? ', with the words written after it' : ''}; the record is kept.`;
  return `The value of ${credentialFieldText(item.field)} was removed${item.beforeUpload ? ' before upload' : ''}; ${kept}`;
}
