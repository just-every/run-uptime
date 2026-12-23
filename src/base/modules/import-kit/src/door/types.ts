import type { D1Database, D1Sql, D1TargetAdapter } from '../d1/types.ts';
import type { D1ReversalPolicy } from '../d1/undo-types.ts';
import type { ImportMapping, ImportPlan, Json, SourceRecord, TargetRow, ParsedRecord, ReaderLimits } from '../types.ts';
import type { DoorGrant } from './protocol.ts';
import type { ImportDoorIntake } from './intake/types.ts';
export type { ImportDoorIntake, IntakeFormat } from './intake/types.ts';

/** Verified upload custody passed to the seed's archive or binary reader. */
export interface ImportDoorRawUpload {
  readonly bytes: Uint8Array;
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}
/** One decoded source; existing adapters may keep the mount's format. */
export interface ImportDoorSource {
  mapping: ImportMapping;
  /** The adopter has installed the indexed lineage migration and can consume
   * paged lineage answers. Snapshots from earlier releases stay readable. */
  indexedLineage?: boolean;
  /** Called while planning a file that holds records of somebody erased here,
   * once per other record: `null` leaves it out with them (their conversation,
   * booking or invoice), a payload keeps it (somebody else's, unchanged or
   * without its mentions of them). Pure; `erased` must never be stored or
   * logged. Without it a file whose other kinds of record point at an erased
   * one is refused. */
  withoutErased?(record: SourceRecord, erased: readonly SourceRecord[]): Json | null;

  parse: import('../types.ts').FileSourceInput['parse'];
  ownerPrincipalId?: string;
  format?: 'json' | 'ndjson';
  /** Project declared fields before the first persistent byte. Shared by both mounts. */
  intake?: ImportDoorIntake;
}
export interface ImportDoorRawSource extends Omit<ImportDoorSource, 'format' | 'parse' | 'intake'> {
  format: 'raw';
  /** Bound archive expansion while reading; return inert source records. */
  readRaw(upload: ImportDoorRawUpload, limits: Readonly<Required<ReaderLimits>>): ParsedRecord[] | Promise<ParsedRecord[]>;
  parse?: undefined;
  intake?: undefined;
}
export type ImportDoorResolvedSource = ImportDoorSource | ImportDoorRawSource;
export interface ImportDoorRuntimeOptions extends ImportDoorSource {
  database: D1Database;
  targets: D1TargetAdapter;
  /** The seed's actual owner principal, so its ordinary import history/undo works. */
  ownerPrincipalId: string;
  destination: string;
  format: 'json' | 'ndjson';
  limits?: ReaderLimits;
  /** Sources whose standing approval covers additions and replacements up to
   * the signed grant quotas, regardless of the percentage of the baseline. */
  fullSizeCatchupNamespaces?: readonly string[];
  /** Override the undo policy for new jobs. By default an adapter declaring
   * `preparePreservedUndo` selects 'preserve-conflicts'; other adapters select
   * 'strict'. Existing jobs always keep the policy they were created with. */
  reversalPolicy?: D1ReversalPolicy;
  /** Native rows witnessed for this report page, for a seed's own read facts. */
  observeReportRows?(rows: TargetRow[]): void;
}
export type ImportDoorRawRuntimeOptions = Omit<ImportDoorRuntimeOptions, 'format' | 'parse' | 'intake'> & ImportDoorRawSource;
export type ImportDoorRuntime = ImportDoorRuntimeOptions | ImportDoorRawRuntimeOptions;
/** Structurally identical to owner-claim's server-owned trust configuration. */
export interface ImportDoorClaimConfig {
  issuer: string;
  installationId: string;
  appOrigin: string;
  expectedEmail: string;
  publicKeys: Record<string, JsonWebKey>;
}
interface ImportDoorMountOptions extends Omit<ImportDoorRuntimeOptions, 'parse' | 'mapping' | 'format'> {
  format: 'json' | 'ndjson' | 'raw';
  claim: ImportDoorClaimConfig;
  /** Permanent door key for settings, lineage and history. Defaults to
   * `claim.installationId`. Set it to the operator mount's `installationId`
   * when RER assigns a different claim installation id later. */
  installationId?: string;
  /** Server-owned predicate for a claimed installation. Checked at admission
   * and every write when the app has no Business link and no saved grant setting. */
  defaultEnabledWhen?: D1Sql;
  /** Current installation authority required even when the stored setting is enabled. */
  grantAllowedWhen?: D1Sql;
  /** RER_IMPORT_DOOR as deployed. `off` closes the mount. */
  setting?: string;
}
/** A grant mount takes one source's `parse`/`mapping`, or a `source` resolver
 * for a seed with several sources. */
export type ImportDoorOptions = ImportDoorMountOptions & (
  | (ImportDoorResolvedSource & { source?: undefined })
  | {
    /** The seed's server-owned allow-list, shared with its owner-session mount.
     * Called with the verified grant's namespace before any grant row is written;
     * null refuses the grant with 403 `unknown_import_source`. */
    source(namespace: string): ImportDoorResolvedSource | null | Promise<ImportDoorResolvedSource | null>;
    parse?: undefined; mapping?: undefined; readRaw?: undefined;
  });
export type DoorAccess = Pick<DoorGrant, 'action' | 'installationId' | 'email' | 'namespace'
  | 'maxBytes' | 'maxChunks' | 'maxRecords' | 'fingerprint' | 'approvalRecordId' | 'approvedAt' | 'catchup'>;
export interface ImportOperatorOptions extends ImportDoorRuntimeOptions {
  installationId: string;
  appOrigin: string;
  ownerEmail: string;
  namespace: string;
  /** Authenticate the owner and return a CURRENT same-database session predicate.
   * Check the seed's normal CSRF policy here as well. Null denies access. */
  authorize(request: Request, action: DoorAccess['action']): Promise<D1Sql | null>;
}
export type ImportRawOperatorOptions = Omit<ImportOperatorOptions, 'format' | 'parse' | 'intake'> & ImportDoorRawSource;
export interface DoorHistoryEntry {
  planId: string; jobId: string; namespace: string; fingerprint: string; state: string;
  owner: string; approvedAt: string; approvalRecordId: string; reviewer: string; caption: string;
  /** The job's allowlisted failure reason and the durable apply-failure fact, when an apply failed. */
  error: string | null; failureCode: string | null;
}
export interface DoorTarget { kind: string; id: string; ownerPlanId: string; sourceIdentity: string }
export interface DoorRecord {
  kind: string; sourceId: string; sourceHash: string; targets: DoorTarget[];
  explanation?: string;
}
export interface DoorDifferences {
  additions: string[]; replacements: string[]; unchanged: string[];
  gone: string[]; conflicts: string[];
}
export interface DoorSnapshot {
  id: string; namespace: string; bundleSha256: string; kitNamespace: string;
  previous: string | null; records: DoorRecord[]; sourceCount: number;
  plan: ImportPlan; differences: DoorDifferences;
  /** Indexed snapshots keep only this part's records and count prior absences. */
  indexed?: { records: number; gone: number };
  /** Records of this file left out because their person was erased here. */
  leftOut?: number;
  standingApproval: { id: string; at: string } | null;
}
export interface DoorPlanRow {
  id: string; installation_id: string; namespace: string; bundle_sha256: string;
  fingerprint: string; previous_id: string | null; job_id: string | null;
  complete: number; snapshot_hash: string;
  record_delta?: number; record_count?: number | null;
  record_source_count?: number | null; record_mapping?: string | null;
}
export interface DoorRequest {
  options: ImportDoorRuntime; access: Readonly<DoorAccess>;
  via: 'grant' | 'operator';
  authority: D1Sql;
  /** The destination's erasure journal rows when the request was admitted. */
  epoch: number;
  /** A grant request's accepted single-use nonce; owner-session requests have none. */
  nonce?: { jti: string; kid: string };
}
