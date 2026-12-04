import { verifyJws } from '../agent-door/credentials.ts'
import { livePairing, pairingArgs, identifier, type Pairing } from './pairing.ts'
import { eventKey } from './key.ts'
import { smallJson } from './json.ts'

export const specialistKeyPath = '/api/rer/specialist-event-key'
const reply = (body: unknown, status: number) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const refused = () => reply({ error: 'invalid_challenge' }, 403)

export async function specialistKeyResponse(request: Request, pairing: Pairing | null) {
  if (request.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405)
  if (!pairing) return reply({ error: 'not_found' }, 404)
  const { claim, db } = pairing
  const audience = claim.appOrigin + specialistKeyPath
  if (request.url !== audience) return refused()
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return reply({ error: 'challenge_required' }, 401)
  if (token.length > 8192) return refused()
  try {
    const claims = await verifyJws(token, 'rer-specialist-event-key+jwt', claim.publicKeys)
    const now = Math.floor(Date.now() / 1000)
    if (!claims || claims.iss !== claim.issuer || claims.aud !== audience || claims.sub !== claim.installationId ||
        typeof claims.business !== 'string' || !identifier.test(claims.business) ||
        typeof claims.jti !== 'string' || !identifier.test(claims.jti) ||
        typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) || claims.iat > now ||
        typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
        claims.exp <= claims.iat || claims.exp - claims.iat > 120) return refused()
    // verifyJws authenticated this exact protected header.
    const { kid } = JSON.parse(atob(token.split('.')[0]!.replaceAll('-', '+').replaceAll('_', '/')))
    const business = await db.prepare(livePairing).bind(...pairingArgs(pairing, [kid])).first<string>('business')
    if (business !== claims.business) return refused()
    const body = await smallJson(request, 64)
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) return reply({ error: 'invalid_input' }, 400)
    const { kty, crv, x, y } = await eventKey(pairing)
    return reply({ challenge: claims.jti, key: { kty, crv, x, y } }, 200)
  } catch { return reply({ error: 'key_unavailable' }, 503) }
}
