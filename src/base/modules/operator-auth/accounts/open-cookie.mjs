// The Business's signed statement of an Open, kept by the owner's browser and by nothing else: this store never holds
// it, not even a hash. The seal ties it to one Open and to the session that Open began, so beside any other session
// in the same browser it says nothing. `__Host-` keeps it from other tools on the same parent domain.
import { constantEqual } from '../crypto.mjs';

const NAME = '__Host-business-open-proof';
const value = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\.([0-9a-f]{64})$/;
/** A browser drops a cookie over 4096 bytes. This leaves room for the name, the Open's id and the seal. */
export const MAX_STATEMENT = 3800;

const setCookie = (text, maxAge) => `${NAME}=${text}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const clearedOpenCookie = setCookie('', 0);

const seal = (hash, session, id, signed) => hash('business-open-proof', JSON.stringify([session.hash, id, signed]));

/** `session` is the one this Open just began; the cookie lasts as long as that session's own can. */
export async function openCookie({ config, hash }, session, openId, signed) {
  const id = openId.slice('business_open:'.length);
  return setCookie(`${id}.${signed}.${await seal(hash, session, id, signed)}`, config.sessionMaxSeconds);
}

/** The Open that began this session, from this browser's own cookie, or null. */
export async function openFrom({ hash }, request, session) {
  const kept = (request.headers.get('cookie') || '').split(';').map(part => part.trim()).filter(part => part.startsWith(NAME + '='));
  const [, id, signed, sealed] = kept.length === 1 && value.exec(kept[0].slice(NAME.length + 1)) || [];
  return sealed && constantEqual(sealed, await seal(hash, session, id, signed)) ? { openId: 'business_open:' + id, signed } : null;
}
