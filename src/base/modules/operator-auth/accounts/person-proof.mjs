// Whether a session shows that its person is there. The installation claim, `rer signin` and the owner key show
// only that somebody holds the deployment, and an agent can. What the person showed is in their own browser: in the
// session token for a mailed link, an identity provider or a password, in the Business's signed statement for an Open.
// The store alone can end the answer and never give it. Asked again on every call, it ends with the session, the
// owner, the Business link and the key that signed.
import { openFrom } from './open-cookie.mjs';

export function personProof({ store, sessions, businessOpenProof }) {
  return async function provesPerson(request) {
    const session = await sessions.authenticate(request);
    if (!session) return false;
    if (await sessions.showedPerson(request, session)) return true;
    const open = businessOpenProof && session.operator.role === 'owner' && await openFrom(sessions, request, session);
    return !!open && !!await store.first('SELECT 1 FROM oa_bootstrap WHERE singleton=1 AND claim_id=?', [session.operatorId])
      && await businessOpenProof.verify(open.signed, { openId: open.openId, at: Math.floor(session.createdAt / 1000) }) !== null;
  };
}
