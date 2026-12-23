import type { PeopleAdapter, Person } from './types.ts'
import { runningPair } from './pairing.ts'
import { isActiveOperator, type Operator as NativeOperator } from '../operator-auth/index.mjs'

interface Operator { id: string; email: string; displayName: string; role: string; status: string }
/** Business subjects bind through settings; native ids survive changes of address. */
export function operatorAuthPeople(options: { db: D1Database; allowList?: string[]; session(request: Request): Promise<{ operator: Operator } | null>; /** operator-auth's own `provesPerson`. */ provesPerson?: PeopleAdapter['provesPerson']; /** operator-auth's own `provenWhereMailReaches`. */ provenNow?: PeopleAdapter['provenNow'] }): PeopleAdapter {
  const person = (operator: Operator): Person => ({ id: operator.id, email: operator.email, name: operator.displayName, role: operator.role, active: isActiveOperator(operator as NativeOperator, options.allowList) })
  const read = async (id: string) => {
    const operator = await options.db.prepare('SELECT id,email,display_name AS displayName,role,status FROM oa_operators WHERE id=?').bind(id).first<Operator>()
    return operator ? person(operator) : null
  }
  // The operator who claimed the installation is found by key. Only without one does this look through the operators.
  const owner = () => options.db.prepare(`SELECT id FROM oa_operators WHERE id=coalesce(
    (SELECT o.id FROM oa_bootstrap b JOIN oa_operators o ON o.id=b.claim_id WHERE o.role='owner'),
    (SELECT id FROM oa_operators WHERE role='owner' ORDER BY created_at,id LIMIT 1))`).first<{ id: string }>()
  const ownerId = async () => (await options.db.prepare('SELECT owner_id FROM bs_settings WHERE singleton=1').first<{ owner_id: string | null }>())?.owner_id ?? null
  const stopped = async () => await options.db.prepare(`SELECT ${runningPair} AS running`).first('running') !== 1
  return {
    person: read,
    // oa_operators raises its version with every change of role or status.
    async accessVersion(id) {
      const version = await options.db.prepare('SELECT version FROM oa_operators WHERE id=?').bind(id).first<number>('version')
      return version === null ? null : String(version)
    },
    businessStopped: stopped,
    businessRunningSql: runningPair,
    // The subject mapping outlives a stop, so signed policy naming Business people is still adopted and Pause applies.
    // The door, not this mapping, ends Business admission and Business refs (businessStopped).
    async sponsor({ sub }) {
      if (await ownerId() === sub) {
        const installationOwner = await owner()
        return installationOwner ? read(installationOwner.id) : null
      }
      // The Business removed an inactive member. An account switched on again in the tool is not its member until it lists them.
      const row = await options.db.prepare("SELECT operator_id FROM bs_team WHERE business_id=? AND state NOT IN ('conflict','inactive')").bind(sub).first<{ operator_id: string | null }>()
      return row?.operator_id ? read(row.operator_id) : null
    },
    async businessMember(person) {
      if (await stopped()) return null
      const id = await ownerId()
      if (id && (await owner())?.id === person.id) return { id, role: 'owner' }
      const row = await options.db.prepare("SELECT business_id,business_role FROM bs_team WHERE operator_id=? AND state NOT IN ('conflict','inactive') AND business_id IS NOT NULL").bind(person.id).first<{ business_id: string; business_role: string }>()
      // The smaller role counts: a Business admin who is a member in the tool does not approve as an editor.
      return row ? { id: row.business_id, role: row.business_role === 'admin' && person.role !== 'member' ? 'editor' : null } : null
    },
    async session(request) {
      const session = await options.session(request)
      if (!session) return null
      const current = await read(session.operator.id)
      return current?.active ? current : null
    },
    ...(options.provesPerson ? { provesPerson: options.provesPerson } : {}),
    ...(options.provenNow ? { provenNow: options.provenNow } : {}),
  }
}

/** Native operator subjects only. The installation/Business owner follows the owner role. */
export async function operatorPolicyRefs(db: D1Database, operatorId: string): Promise<string[]> {
  const rows = (await db.prepare('SELECT business_id FROM bs_team WHERE operator_id=? AND business_id IS NOT NULL AND business_id NOT IN (SELECT owner_id FROM bs_settings WHERE singleton=1 AND owner_id IS NOT NULL)').bind(operatorId).all<{ business_id: string }>()).results
  return [...new Set(['person:' + operatorId, ...rows.map(row => 'person:' + row.business_id)])]
}
