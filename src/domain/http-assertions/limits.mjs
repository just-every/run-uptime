export const MAX_BODY = 65536;
// A check that asserts only the HTTP status (a company homepage, by default) reads at most MAX_BODY and stops there: most
// real homepages are longer than 64 KiB, and their length is not a failure. Body assertions still fail past the limit.
export const statusAssertionsOnly = def => Object.keys(def.assertions ?? {}).every(key => key === 'status');
