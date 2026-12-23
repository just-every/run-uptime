const encoder = new TextEncoder();
export function opaqueToken() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}
export function validToken(value) { return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value); }
export async function hashToken(secret, purpose, token) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(`${purpose}\0${token}`));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
// A token that itself says what it was made for: 22 random characters, then 84 bits only this Worker's keyed `hash` can
// give them. It looks like any other token, so nothing beside it has to be stored, or can be changed, to answer that.
const mark = async (hash, purpose, head) => (await hash('mark:' + purpose, head)).slice(0, 21);
export async function markedToken(hash, purpose) {
  const head = opaqueToken().slice(0, 22);
  return head + await mark(hash, purpose, head);
}
export async function markedFor(hash, purpose, token) {
  return validToken(token) && constantEqual(token.slice(22), await mark(hash, purpose, token.slice(0, 22)));
}
export function constantEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}
