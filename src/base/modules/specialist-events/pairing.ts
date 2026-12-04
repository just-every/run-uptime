import { configureClaim, type OwnerClaimConfig } from '../owner-claim/verify.mjs'

export interface Pairing {
  db: D1Database
  claim: Readonly<OwnerClaimConfig>
  doorKey: string
  sessionSecret: string
}

export const identifier = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/

export function specialistPairing(db: D1Database, claim: OwnerClaimConfig, doorKey: string, sessionSecret: string): Pairing {
  const trusted = configureClaim(claim)
  if (!trusted.issuer.startsWith('https://') || !trusted.appOrigin.startsWith('https://') ||
      !identifier.test(trusted.installationId) || !sessionSecret || sessionSecret.length < 32) {
    throw Error('Invalid specialist pairing configuration')
  }
  return { db, claim: trusted, doorKey, sessionSecret }
}

// Read only the Business identifier from applied, signed settings. A trust ring on its
// own is insufficient. The import switch does not govern events, but revoked kids do.
export const livePairing = `SELECT json_extract(document,'$.business') AS business FROM bs_settings
  WHERE singleton=1 AND stopped=0 AND json_extract(document,'$.iss')=?
    AND json_extract(document,'$.aud')=? AND json_extract(document,'$.sub')=?
    AND json_extract(document,'$.email')=?
    AND EXISTS(SELECT 1 FROM oa_operators WHERE email=? COLLATE NOCASE AND role='owner' AND status='active')
    AND EXISTS(SELECT 1 FROM oa_bootstrap WHERE singleton=1)
    AND EXISTS(SELECT 1 FROM json_each(?) ring WHERE NOT EXISTS(
      SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid=ring.value))`

export function pairingArgs({ claim, doorKey }: Pairing, kids = Object.keys(claim.publicKeys)) {
  return [claim.issuer, claim.appOrigin, claim.installationId, claim.expectedEmail, claim.expectedEmail, JSON.stringify(kids), doorKey]
}
