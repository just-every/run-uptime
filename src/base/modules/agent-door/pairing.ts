// The two signed documents have independent revision and expiry rules. Only
// their installation identity is shared. Stop retains the last settings. After
// a move to another address either can arrive first, and each receiver checks
// the audience against the tool's own address, so it is not compared here.
const fields = ['iss', 'sub', 'business'] as const
const settings = (field: string) => `json_extract(b.document,'$.${field}')`

export const runningPair = `EXISTS(SELECT 1 FROM bs_settings b JOIN agent_door_state d ON d.id=1
  WHERE b.singleton=1 AND b.stopped=0 AND ${fields.map(field =>
    `${settings(field)}=json_extract(d.envelope,'$.${field}')`).join(' AND ')})`

/** A custom people store may have no Business settings module. When installed,
 * compare the configured identity in the policy write, even for the first head.
 * Keep accepting matching signed control changes after Stop. */
export async function pairingGuard(db: D1Database, head: Record<typeof fields[number], string>) {
  const installed = await db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='bs_settings'").first()
  if (!installed) return { sql: '', bindings: [] }
  return {
    sql: `AND EXISTS(SELECT 1 FROM bs_settings b WHERE b.singleton=1 AND ${fields.map(field =>
      `${settings(field)}=?`).join(' AND ')})`,
    bindings: fields.map(field => head[field]),
  }
}
