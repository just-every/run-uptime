// The Business's signed statement that the linked owner, signed in there just now, opened this installation.
// Portable: a seed on operator-auth passes it to createOperatorAuth, a seed with its own sign-in calls it directly.
import { signedBy } from './verify.mjs';

export const BUSINESS_OPEN_TYPE = 'rer-business-open+jwt';
export const BUSINESS_OPEN_SECONDS = 60;
const members = ['aud', 'exp', 'iat', 'installationId', 'iss', 'jti', 'sub', 'v'].join();

/** `trust` is what the agent door trusts: the deployment's own issuer, installation, origin and key ring. `doorKey`
 * is the installation_id under which the app keeps its revoked signing keys in ik_door_revoked_keys. An app without
 * that table leaves it out, and revokes a key by taking it from its ring. */
export function businessOpenProof({ db, trust, doorKey }) {
  const revoked = doorKey === undefined ? '' : ' WHERE NOT EXISTS(SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid=ring.value)';
  // The owner the running Business links to this exact installation, while at least one of these keys still counts.
  const linkedOwner = async kids => (await db.prepare(`SELECT owner_id FROM bs_settings
    WHERE singleton=1 AND stopped=0 AND json_extract(document,'$.iss')=? AND json_extract(document,'$.aud')=? AND json_extract(document,'$.sub')=?
    AND EXISTS(SELECT 1 FROM json_each(?) ring${revoked})`)
    .bind(trust.issuer, trust.appOrigin, trust.installationId, JSON.stringify(kids), ...(doorKey === undefined ? [] : [doorKey])).first())?.owner_id ?? null;
  return Object.freeze({
    /** Whether a signed Open can prove the owner here now, so the Business knows to send one. */
    available: async () => await linkedOwner(Object.keys(trust.publicKeys)) !== null,
    /** The signed members, or null. `openId` is the one-time Open it belongs to; `at` is when that Open was used, in
     * epoch seconds. Call it at the Open and again at every decision: key, link and owner are read each time. */
    async verify(token, { openId, at }) {
      const signed = await signedBy(token, BUSINESS_OPEN_TYPE, trust.publicKeys);
      if (!signed) return null;
      const { payload: open, kid } = signed;
      if (Object.keys(open).sort().join() !== members || open.v !== 1 || open.iss !== trust.issuer
        || open.aud !== trust.appOrigin || open.installationId !== trust.installationId || open.jti !== openId
        || !Number.isSafeInteger(open.iat) || !Number.isSafeInteger(open.exp) || open.iat < 0
        || open.iat - at > 30 || open.exp <= at || open.exp <= open.iat || open.exp - open.iat > BUSINESS_OPEN_SECONDS
        || typeof open.sub !== 'string' || !open.sub || open.sub !== await linkedOwner([kid])) return null;
      return Object.freeze(open);
    },
  });
}
