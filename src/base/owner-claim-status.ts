import { deploymentHealth } from './deployment-health'

/** The one path Run Edit Run's signed owner-claim-status grant is answered on. Base's door (modules/demo/owner-claim-status.mjs,
 * mounted by withDemo) answers it on every seed. This handler is for a seed that carries its own door with its own owner
 * or import-door rules: it routes the path before any same-origin or session guard (the grant is its authentication),
 * and every answer is marked `rer-owner-claim-door: seed`, so Base's door leaves the path to it. */
export const OWNER_CLAIM_STATUS_PATH = '/api/rer/owner-claim-status'

/** The server-owned trust a paired deploy carries (RER_OWNER_CLAIM_* and OWNER_EMAIL), as import-kit reads it. */
export interface OwnerClaimStatusTrust {
  issuer: string; installationId: string; appOrigin: string; expectedEmail: string; publicKeys: Record<string, JsonWebKey>
}
/** One D1 fragment, bound in order. */
export interface OwnerClaimStatusSql { sql: string; params?: unknown[] }
interface Statement { bind(...values: unknown[]): { first<T>(): Promise<T | null> } }
export interface OwnerClaimStatusOptions {
  /** The deploy's trust, or null when it is not paired (no RER_OWNER_CLAIM_* set): the route then does not exist.
   * Read inside the route's refusal boundary, so a malformed trust answers 503 without its inputs. */
  trust: () => OwnerClaimStatusTrust | null
  /** import-kit's `verifyRerGrant`, from the seed's own copy: ES256 under the trust's key ring, exact issuer,
   * installation, owner email and app origin, at most 300 seconds, action `owner-claim-status`. */
  verify: (request: Request, trust: OwnerClaimStatusTrust, action: 'owner-claim-status') => Promise<{ grant: { jti: string }, kid: string }>
  db: { prepare(sql: string): Statement }
  /** The seed's import door installation key: its revoked key ids and its Business import switch. */
  doorKey: string
  /** Whether the Business import door is open; defaults to the door's stored switch. */
  importDoor?: OwnerClaimStatusSql
  deployment: Parameters<typeof deploymentHealth>[0]
}

const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'rer-owner-claim-door': 'seed' }
const answer = (body: unknown, status: number, extra: Record<string, string> = {}) => Response.json(body, { status, headers: { ...headers, ...extra } })
const doorError = (error: unknown): error is { code: string, status: number } => error instanceof Error && error.name === 'DoorError'
  && typeof (error as { code?: unknown }).code === 'string' && typeof (error as { status?: unknown }).status === 'number'

/**
 * POST /api/rer/owner-claim-status: Run Edit Run's app.verify_owner reads this installation's native owner. A grant
 * signed for this exact installation, owner and origin is answered with
 * `{v:1, installationId, appOrigin, email, challenge, owner:{id, role:'owner', status:'active'}, importDoor:{enabled}, deployment}`,
 * where `challenge` is the grant's `jti` and `owner.id` the active owner operator whose email is the configured owner.
 * A repeatable read: nothing is written. Refusals carry no owner data: 405 not POST, 404 not paired, 401 unsigned,
 * 403 any other grant or a key the owner revoked, 400 a body other than `{}`, 409 no native owner yet.
 */
export async function ownerClaimStatusResponse(request: Request, options: OwnerClaimStatusOptions): Promise<Response> {
  if (request.method !== 'POST') return answer({ error: 'method_not_allowed' }, 405, { allow: 'POST' })
  try {
    const trust = options.trust()
    if (!trust) return answer({ error: 'not_found' }, 404)
    const { grant, kid } = await options.verify(request, trust, 'owner-claim-status')
    const body = await request.text()
    let input: unknown = null
    try { input = body.length <= 64 ? JSON.parse(body) : null } catch { /* refused below */ }
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) return answer({ error: 'invalid_input' }, 400)
    const door = options.importDoor ?? { sql: 'COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?),0)', params: [options.doorKey] }
    // One snapshot: an active owner operator with the configured mailbox, on an installation whose owner is admitted.
    const state = await options.db.prepare(`SELECT
      EXISTS(SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid=?) AS revoked,
      (SELECT o.id FROM oa_operators o WHERE o.role='owner' AND o.status='active' AND o.email=? COLLATE NOCASE
        AND EXISTS(SELECT 1 FROM oa_bootstrap WHERE singleton=1) ORDER BY o.created_at, o.id LIMIT 1) AS owner_id,
      (${door.sql}) AS enabled`)
      .bind(options.doorKey, kid, trust.expectedEmail, ...door.params ?? [])
      .first<{ revoked: number, owner_id: string | null, enabled: number }>()
    if (!state || state.revoked) return answer({ error: 'invalid_grant' }, 403)
    if (!state.owner_id) return answer({ error: 'native_owner_unavailable' }, 409)
    return answer({ v: 1, installationId: trust.installationId, appOrigin: trust.appOrigin, email: trust.expectedEmail,
      challenge: grant.jti, owner: { id: state.owner_id, role: 'owner', status: 'active' },
      importDoor: { enabled: state.enabled === 1 }, deployment: deploymentHealth(options.deployment).deployment }, 200)
  } catch (error) {
    if (doorError(error)) return answer({ error: error.code }, error.status)
    // A malformed trust or an unavailable store never exposes its inputs.
    return answer({ error: 'owner_verification_unavailable' }, 503)
  }
}
