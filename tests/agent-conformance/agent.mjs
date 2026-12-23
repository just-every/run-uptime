import {freshFactor} from './http.mjs';

// The owner reaches Uptime with a signed Open from the Business. That is a new session, so it owes the second factor
// this owner enrolled, as every new sign-in does. The person verifies it before their agent's first call.
// The verifier's request carries that session's cookie itself.
export default async function initializeAgent({request, origin}) {
 await freshFactor({request, origin, cookie: ''});
}
