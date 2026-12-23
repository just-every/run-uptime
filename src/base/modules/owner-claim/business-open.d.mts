export const BUSINESS_OPEN_TYPE: 'rer-business-open+jwt';
export const BUSINESS_OPEN_SECONDS: 60;
/** The signed members: `sub` is the Business's id of the owner (bs_settings.owner_id), `jti` the one-time Open. */
export interface SignedBusinessOpen {
  v: 1; iss: string; aud: string; installationId: string; sub: string; jti: string; iat: number; exp: number;
}
export interface BusinessOpenProof {
  /** Whether a signed Open can prove the owner here now: a running Business, a linked owner and a key in use. */
  available(): Promise<boolean>;
  /** Null unless every member matches this installation, `openId` and its linked owner now, and `at` (epoch seconds) falls in its life. */
  verify(token: unknown, input: { openId: string; at: number }): Promise<Readonly<SignedBusinessOpen> | null>;
}
/** Reads bs_settings on `db`, and ik_door_revoked_keys when `doorKey` is given. */
export function businessOpenProof(options: {
  db: { prepare(sql: string): { bind(...values: string[]): { first<T = Record<string, unknown>>(): Promise<T | null> } } };
  /** The trust the agent door has. Deployment configuration, never a request's. */
  trust: Readonly<{ issuer: string; installationId: string; appOrigin: string; publicKeys: Readonly<Record<string, JsonWebKey>> }>;
  /** The installation_id under which the app keeps revoked signing keys in ik_door_revoked_keys. Required where that table exists. */
  doorKey?: string;
}): BusinessOpenProof;
