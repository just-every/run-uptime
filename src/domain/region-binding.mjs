// PROBE-001: an operator's binding of one runner to a region and the egress addresses its checks leave from, and what the
// installation makes of it. The binding is the operator's own statement (made through the owner's private door and sealed to this
// installation and this runner); the installation verifies it on every fresh signed contact by comparing the address the edge saw
// with the bound egress. A name, a runner's report and the edge's reading of the contact origin never select a region. What this
// proves is that the runner's authenticated, signed control connection arrives from an address its operator attested as that region's
// egress; that the checks themselves leave from that address is the operator's attestation.
import {REGION_IDS, regionLabel} from './region.mjs';
import {parseEgress} from './egress-address.mjs';

export const BINDING_LIMITS = Object.freeze({maxEgress: 8, defaultDays: 90, maxDays: 365, networkChars: 80});
const DAY = 86400000;

/** The operator's input, validated and normalised: {region, network, egress, until}. Throws a plain reason. */
export function validateBindingInput(input, now) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['region', 'network', 'egress', 'days'].includes(k))) throw Error('A region binding is region, network, egress addresses and optional days');
  if (!REGION_IDS.includes(input.region)) throw Error(`Region is one of ${REGION_IDS.join(', ')}`);
  const network = typeof input.network === 'string' ? input.network.trim() : '';
  if (!network || network.length > BINDING_LIMITS.networkChars || /[\x00-\x1f\x7f]/.test(network)) throw Error(`Name the network these checks leave from (${BINDING_LIMITS.networkChars} characters at most)`);
  if (!Array.isArray(input.egress) || !input.egress.length || input.egress.length > BINDING_LIMITS.maxEgress) throw Error(`Bind one to ${BINDING_LIMITS.maxEgress} egress addresses or ranges`);
  const egress = [...new Set(input.egress.map(entry => parseEgress(entry).text))];
  const days = input.days ?? BINDING_LIMITS.defaultDays;
  if (!Number.isInteger(days) || days < 1 || days > BINDING_LIMITS.maxDays) throw Error(`A binding lasts 1 to ${BINDING_LIMITS.maxDays} days; attest again before it ends`);
  return {region: input.region, network, egress, until: now + days * DAY};
}

/** The exact text a binding's seal covers: this installation, this runner (and when it was registered), and every bound fact. */
export const bindingPayload = (installation, runnerId, registeredAt, b) => JSON.stringify({v: 1, installation, runner: runnerId, registeredAt, region: b.region, network: b.network, egress: b.egress, by: b.by, at: b.at, until: b.until});

const REASONS = {
  removed: () => 'This location was removed.',
  unbound: () => 'No operator binding: nothing verifies where this location checks from.',
  invalid: () => 'Its binding does not verify for this installation and runner. Bind it again.',
  expired: (r, until) => `Its binding ended ${new Date(until).toISOString().slice(0, 10)}. Attest ${r} again to use it.`,
  silent: (r, _u, staleMs, signed) => signed ? `No signed contact in the last ${Math.round(staleMs / 1000)} seconds.` : `No signed contact yet. Update and restart the runner so it signs its contact.`,
  relocated: r => `Its latest signed contact came from an address outside the egress bound for ${r}.`,
  unseen: () => 'The edge gave no address for its latest signed contact, so its egress cannot be verified.',
  pending: () => 'Bound; waiting for its next signed contact to verify the address.',
  verified: r => `Verified: fresh signed contact from an address bound for ${r}.`,
};
/** What a runner row says about its region right now. `live` means verified by a fresh signed contact; `bound` means a valid binding
 * a paused monitor may still keep. Only `live` is ever selected for a running check. */
export function regionStatus(row, now, staleMs) {
  const region = regionLabel(row.bound_region) ?? row.bound_region;
  const out = state => ({state, live: state === 'verified', bound: ['verified', 'silent', 'pending'].includes(state), region: state === 'verified' ? row.bound_region : null,
    boundRegion: row.bound_region ?? null, reason: REASONS[state](region, row.bound_until, staleMs, row.signed_contact_at != null)});
  if (row.revoked_at != null) return out('removed');
  if (!row.bound_region) return out('unbound');
  if (row.region_state === 'invalid') return out('invalid');
  if (!(row.bound_until > now)) return out('expired');
  if (!(row.signed_contact_at != null && row.signed_contact_at <= now && now - row.signed_contact_at <= staleMs)) return out('silent');
  if (row.region_state === 'relocated' || row.region_state === 'unseen') return out(row.region_state);
  return out(row.region_state === 'verified' ? 'verified' : 'pending');
}
