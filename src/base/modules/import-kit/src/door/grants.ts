import { boundGrant, OwnerClaimError, signedGrant, verifyRerGrant as verifyRerRead } from '../../../owner-claim/verify.mjs';
import type { OwnerClaimConfig } from '../../../owner-claim/verify.mjs';

import { DoorError } from './protocol.ts';
export { DoorError } from './protocol.ts';
export type { DoorAction, DoorGrant } from './protocol.ts';
import type { DoorGrant } from './protocol.ts';

function fail(): never { throw new DoorError('invalid_grant'); }
const requiredKeys = ['v', 'iss', 'aud', 'installationId', 'email', 'jti', 'iat', 'exp', 'action', 'namespace', 'maxBytes', 'maxChunks', 'maxRecords'];
const optionalKeys = ['fingerprint', 'approvalRecordId', 'approvedAt', 'catchup'];
const actions: readonly string[] = ['uploads', 'plan', 'apply', 'status', 'reconcile', 'undo', 'cancel', 'archive', 'restore-check'];
/** The owner-claim verifier refuses with OwnerClaimError; the door answers with the same code and status as DoorError. */
const doorFailure = (error: unknown) => error instanceof OwnerClaimError ? new DoorError(error.code, error.status) : error;

function quota(value: unknown, max: number): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= max;
}

function approved(value: Record<string, unknown>): boolean {
  if (typeof value.approvalRecordId !== 'string' || !value.approvalRecordId.trim() || value.approvalRecordId.length > 256
    || typeof value.approvedAt !== 'string') return false;
  const date = new Date(value.approvedAt);
  return Number.isFinite(date.getTime()) && date.toISOString() === value.approvedAt;
}

function validateGrant(value: Record<string, unknown>, config: Readonly<OwnerClaimConfig>, now: number): Readonly<DoorGrant> {
  if (requiredKeys.some(key => !Object.hasOwn(value, key))
    || Object.keys(value).some(key => !requiredKeys.includes(key) && !optionalKeys.includes(key))
    || !boundGrant(value, config, now)
    || typeof value.action !== 'string' || !actions.includes(value.action)
    || typeof value.namespace !== 'string' || !value.namespace || value.namespace !== value.namespace.trim()
    || value.namespace.length > 256 || /[\x00-\x1f\x7f-\x9f]/.test(value.namespace)
    || !quota(value.maxBytes, 300_000_000) || !quota(value.maxChunks, 1024) || !quota(value.maxRecords, 1_000_000)) fail();

  const catchup = Object.hasOwn(value, 'catchup');
  if (catchup && (value.catchup !== 'bounded' || (value.action !== 'plan' && value.action !== 'apply'))) fail();
  if (catchup && !approved(value)) fail();
  if (value.action === 'apply') {
    if (typeof value.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(value.fingerprint) || !approved(value)) fail();
  } else {
    if (Object.hasOwn(value, 'fingerprint')) fail();
    const hasApproval = Object.hasOwn(value, 'approvalRecordId') || Object.hasOwn(value, 'approvedAt');
    if (hasApproval && (value.action !== 'plan' || !catchup || !approved(value))) fail();
  }
  return Object.freeze(value) as unknown as Readonly<DoorGrant>;
}

export async function verifyImportGrant(
  token: string,
  input: OwnerClaimConfig & { now?: number },
): Promise<{ grant: Readonly<DoorGrant>; kid: string }> {
  let signed: Awaited<ReturnType<typeof signedGrant>>;
  try { signed = await signedGrant(token, input); } catch (error) { throw doorFailure(error); }
  return { grant: validateGrant(signed.payload, signed.config, signed.now), kid: signed.kid };
}

/** A verified RER-signed read outside the import door. */
export interface RerGrant {
  v: 1; iss: string; aud: string; installationId: string; email: string;
  jti: string; iat: number; exp: number; action: string;
}

/** Accept an RER-signed request on a seed route outside `/api/rer/import/`
 * (for example Uptime's `POST /api/rer/runner-status`). The request carries
 * `Authorization: Bearer <grant>`: the door's ES256 `rer-import-grant+jwt`
 * under the same owner-claim key ring, whose payload is exactly `{v, iss, aud,
 * installationId, email, jti, iat, exp, action}` with `action` equal to the
 * route's own action (owner-claim/verify.mjs). Door actions are reserved for the door, and a door grant
 * (namespace and quotas) is refused here. The request must be addressed to the
 * claim's app origin. Nonces are not recorded: use it for reads whose repeat
 * within the grant's 300 seconds discloses nothing more. Revocation lives in
 * the seed's database; check `kid` against it where the route needs that.
 * Throws `DoorError`: 401 `grant_required`, 403 `invalid_grant` or
 * `grant_binding_mismatch`, 503 `invalid_configuration`. */
export async function verifyRerGrant(
  request: Request,
  claimConfig: OwnerClaimConfig & { now?: number },
  action: string,
): Promise<{ grant: Readonly<RerGrant>; kid: string }> {
  if (typeof action !== 'string' || actions.includes(action)) throw new DoorError('invalid_configuration', 503);
  try { return await verifyRerRead(request, claimConfig, action); }
  catch (error) { throw doorFailure(error); }
}
