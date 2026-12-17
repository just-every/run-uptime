// Egress addresses an operator binds to a runner (PROBE-001): public IPv4 or IPv6 addresses, or small public ranges. A fresh signed
// contact verifies only when the address the edge saw is one of them. Shared by the Worker and the console's validation.
const v4 = text => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.some(n => n > 255) ? null : BigInt(o[0]) << 24n | BigInt(o[1]) << 16n | BigInt(o[2]) << 8n | BigInt(o[3]);
};
const v6 = text => {
  if (!/^[0-9a-fA-F:.]+$/.test(text) || !text.includes(':')) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const list = part => part === '' ? [] : part.split(':');
  const head = list(halves[0]), tail = halves.length === 2 ? list(halves[1]) : null, end = tail ?? head;
  if (end.length && end.at(-1).includes('.')) {
    const n = v4(end.at(-1));
    if (n === null) return null;
    end.splice(-1, 1, (n >> 16n).toString(16), (n & 0xffffn).toString(16));
  }
  let groups;
  if (tail === null) groups = head;
  else { const missing = 8 - head.length - tail.length; if (missing < 1) return null; groups = [...head, ...Array(missing).fill('0'), ...tail]; }
  if (groups.length !== 8 || groups.some(g => !/^[0-9a-fA-F]{1,4}$/.test(g))) return null;
  return groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g, 16)), 0n);
};
/** One address as {family, value}; an IPv4-mapped IPv6 address reads as its IPv4 address. null when it is not an address. */
export function parseAddress(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  const a = v4(t);
  if (a !== null) return {family: 4, value: a};
  const b = v6(t);
  if (b === null) return null;
  return b >> 32n === 0xffffn ? {family: 4, value: b & 0xffffffffn} : {family: 6, value: b};
}
const range = (text, len) => { const a = parseAddress(text); return {family: a.family, value: a.value, len}; };
const contains = (r, a) => r.family === a.family && (r.len === 0 || r.value >> BigInt((r.family === 4 ? 32 : 128) - r.len) === a.value >> BigInt((r.family === 4 ? 32 : 128) - r.len));
// Never a public egress: private, loopback, link-local, unspecified, shared-address and multicast space.
const NOT_PUBLIC = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3], ['::', 8], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]].map(([a, n]) => range(a, n));
const MIN_PREFIX = {4: 24, 6: 48};

/** An address or CIDR range the operator bound, as the text kept: {text, family, value, len}. Throws a plain reason. */
export function parseEgress(entry) {
  if (typeof entry !== 'string' || entry.length > 60) throw Error('An egress entry is an IP address or a range such as 198.51.100.0/24');
  const [address, prefix, ...extra] = entry.trim().split('/');
  const a = parseAddress(address);
  if (!a || extra.length || (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || address.includes('.') && address.includes(':')))) throw Error(`“${entry.slice(0, 60)}” is not an IP address or range`);
  const bits = a.family === 4 ? 32 : 128, len = prefix === undefined ? bits : Number(prefix);
  if (len > bits || len < MIN_PREFIX[a.family]) throw Error(`“${entry}” is too wide: a range covers at most a /${MIN_PREFIX[a.family]}`);
  if (NOT_PUBLIC.some(r => contains(r, a))) throw Error(`“${entry}” is not a public address: bind the address your checks leave from`);
  return {text: prefix === undefined ? address.trim().toLowerCase() : `${address.trim().toLowerCase()}/${len}`, family: a.family, value: a.value, len};
}
/** Whether the address a request arrived from is one of the bound egress entries. */
export function addressInEgress(address, egress) {
  const a = parseAddress(address);
  return Boolean(a) && egress.some(entry => { try { return contains(parseEgress(entry), a); } catch { return false; } });
}
