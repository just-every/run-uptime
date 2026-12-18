// PROBE-001: the managed regions a monitor can ask to be checked from. A region is what an operator has bound to a runner and what
// the installation verified from that runner's fresh signed contact (src/domain/region-binding.mjs); it is never read from a
// location's editable name, from anything a runner reports, or from the edge's reading of where a connection arrives (`contactPlace`
// below is shown beside a location and decides nothing). Three regions match the ones an ordinary multi-location monitor service names.
export const REGIONS = Object.freeze({
  na: 'North America',
  eu: 'Europe',
  apac: 'Asia-Pacific',
});
export const REGION_IDS = Object.freeze(Object.keys(REGIONS));
export const MAX_REGIONS = 3;

// A hosted installation also checks from these regions itself, with no machine to run: each regional check runs in a Cloudflare
// Durable Object created with the region's location hint, and its result is accepted only when the data center the object measures
// in that same invocation (Cloudflare's trace `colo`) is one of the region's own. The sets are the Durable Object data centers
// Cloudflare lists on each continent (where.durableobjects.live, December 2026); a hint is best effort, so the measured data center,
// never the hint, places a result. Cloudflare places no Durable Object in South America, Africa or the Middle East, and Oceania's
// data centers are not Asia-Pacific's here: none of those is a region (an operator cannot bind one either), so checking from there
// means choosing a location directly.
export const HOSTED_REGIONS = Object.freeze({
  na: Object.freeze({hint: 'enam', colos: Object.freeze(['ATL', 'DEN', 'DFW', 'EWR', 'IAD', 'LAX', 'MIA', 'ORD', 'SEA', 'SJC'])}),
  eu: Object.freeze({hint: 'weur', colos: Object.freeze(['AMS', 'ARN', 'CDG', 'FRA', 'LHR', 'MAD', 'MRS', 'MXP', 'OTP', 'PRG', 'VIE'])}),
  apac: Object.freeze({hint: 'apac', colos: Object.freeze(['HKG', 'ICN', 'KIX', 'NRT', 'SIN'])}),
});
/** The region whose data centers include this Cloudflare colo, or null. */
export const regionOfColo = colo => REGION_IDS.find(region => HOSTED_REGIONS[region].colos.includes(colo)) ?? null;
/** The colo from Cloudflare's `/cdn-cgi/trace` text (`colo=LHR`), or null when it names none. Never its `loc`: that is the caller's country. */
export const traceColo = text => /^colo=([A-Z]{3})$/m.exec(typeof text === 'string' ? text : '')?.[1] ?? null;

// Miniflare (local development and tests) answers with a fixed Austin, Texas placeholder when it cannot read the real place.
const placeholder = cf => cf.city === 'Austin' && cf.colo === 'DFW' && cf.asn === 395747 && cf.botManagement?.ja3Hash === '25b4882c2bcb50cd6b469ff28c596742';
const code = (value, pattern) => typeof value === 'string' && pattern.test(value) ? value : null;

/** Where the edge says a signed request arrived from: country and continent only. This is the contact origin, not the egress of the
 * checks a runner sends, and no selection reads it. null when the edge gave no usable place. */
export function contactPlace(cf) {
  if (!cf || typeof cf !== 'object' || placeholder(cf)) return null;
  const country = code(cf.country, /^[A-Z]{2}$/), continent = code(cf.continent, /^[A-Z]{2}$/);
  if (!country || country === 'XX') return null;
  return {country, ...(continent ? {continent} : {})};
}

export const regionLabel = region => REGIONS[region] ?? null;

/** The regions a monitor asks for: one to three distinct managed regions. */
export function validateRegions(value) {
  if (!Array.isArray(value) || !value.length || value.length > MAX_REGIONS || new Set(value).size !== value.length || value.some(region => !REGION_IDS.includes(region))) {
    throw Error(`Regions are one to ${MAX_REGIONS} of ${REGION_IDS.join(', ')}, each once`);
  }
  return [...value];
}
