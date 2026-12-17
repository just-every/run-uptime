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
