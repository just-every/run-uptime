// Whether agents may bring records into an app paired with a Business. One rule, read by the owner-claim-status door
// (modules/demo/owner-claim-status.mjs), the signed import door (modules/import-kit/src/door/admission.ts) and the agent
// door (modules/agent-door/import-switch.ts). The signed link opens imports. The owner's saved "off", a pause, a link that
// ended and RER_IMPORT_DOOR=off close them. An app without a link is outside this rule and keeps its own.
//
// The owner's choice is kept where the agent door keeps the owner's lasting word: an active row of
// agent_door_standing_approvals. Its kind cannot be a tool's own, which start with the seed id and a dot. The row names no
// person and no Business, so an erasure or a later link leaves it. An import-kit door's saved 0 is "off" too: only the
// owner's settings action writes a 0 (writeImportDoorSettings). A saved 1 can be a default, and opens nothing by itself.
const OFF = 'imports-off';
/** The link ended and the owner turned imports on again for the app's own agents. The signed door stays closed. */
const OWN = 'imports-own';
const TABLES = ['bs_settings', 'agent_door_state', 'agent_door_standing_approvals', 'ik_door_settings'];

async function facts(db, key) {
  const row = await db.prepare(`SELECT json_group_array(name) AS names FROM sqlite_master WHERE type='table'
    AND name IN (${TABLES.map(() => '?').join(',')})`).bind(...TABLES).first();
  const has = new Set(JSON.parse(row?.names ?? '[]'));
  const active = kind => has.has('agent_door_standing_approvals')
    ? `EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE surface='${kind}' AND revoked_at IS NULL)` : '0';
  const door = has.has('ik_door_settings');
  return {
    has,
    // An app that keeps no Business settings is paired by the signed agent policy alone.
    paired: has.has('bs_settings') ? 'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND document IS NOT NULL)'
      : has.has('agent_door_state') ? 'EXISTS(SELECT 1 FROM agent_door_state WHERE id=1 AND envelope IS NOT NULL)' : '0',
    ended: has.has('bs_settings') ? 'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)' : '0',
    paused: has.has('agent_door_state') ? `EXISTS(SELECT 1 FROM agent_door_state WHERE id=1
      AND (local_paused=1 OR COALESCE(json_extract(envelope,'$.paused'),0)=1))` : '0',
    own: active(OWN),
    // Without an import-kit key every saved door counts.
    off: { sql: `(${active(OFF)}${door ? ` OR EXISTS(SELECT 1 FROM ik_door_settings WHERE enabled=0${key === undefined ? '' : ' AND installation_id=?'})` : ''})`,
      params: door && key !== undefined ? [key] : [] },
  };
}

/**
 * The switch as SQL, for a guard inside the caller's own statement. `open` admits import work. `undo` admits the undo of
 * an import and the read of its progress, which neither the owner's "off" nor a pause closes. `unpaired` is what the app does without
 * a link.
 */
export async function importSwitch(db, { key, setting, unpaired = { sql: '0' } } = {}) {
  if (setting === 'off') return { open: { sql: '0', params: [] }, undo: { sql: '0', params: [] } };
  const { paired, ended, paused, off } = await facts(db, key);
  const rule = (closed, params) => ({ sql: `CASE WHEN ${ended} THEN 0 WHEN ${paired} THEN NOT (${closed}) ELSE (${unpaired.sql}) END`,
    params: [...params, ...unpaired.params ?? []] });
  return { open: rule(`${paused} OR ${off.sql}`, off.params), undo: rule('0', []) };
}

/** The switch as one word: `open`, `off` (the owner), `paused`, `ended` (the link), `deployment` (RER_IMPORT_DOOR=off).
 * Null in an app without a link. */
export async function importState(db, { key, setting } = {}) {
  const { paired, ended, paused, own, off } = await facts(db, key);
  const row = await db.prepare(`SELECT ${paired} AS paired,${ended} AS ended,${paused} AS paused,${own} AS own,${off.sql} AS off`).bind(...off.params).first();
  if (row.paired !== 1) return null;
  if (setting === 'off') return 'deployment';
  if (row.ended === 1 && row.own !== 1) return 'ended';
  return row.off === 1 ? 'off' : row.paused === 1 ? 'paused' : 'open';
}

const lift = kind => `UPDATE agent_door_standing_approvals SET revoked_at=?,revoked_by='' WHERE surface='${kind}' AND revoked_at IS NULL`;
const save = (kind, when = '1') => `INSERT INTO agent_door_standing_approvals(id,business,installation,owner,native_owner,surface,rule,classes,granted_at,granted_by_approval)
  SELECT ?,'','','','','${kind}','${kind}','[]',?,'' WHERE ${when}
  AND NOT EXISTS(SELECT 1 FROM agent_door_standing_approvals WHERE surface='${kind}' AND revoked_at IS NULL)`;

/** The statement that ends the owner's "off", for a caller that saves "on" elsewhere. Null where none can be saved. */
export async function liftImportsOff(db) {
  return (await facts(db)).has.has('agent_door_standing_approvals') ? { sql: lift(OFF), params: [new Date().toISOString()] } : null;
}

/** Saves the owner's choice. The caller has checked that this person is the owner. */
export async function turnImports(db, on) {
  const { has, ended } = await facts(db), at = new Date().toISOString(), id = crypto.randomUUID();
  if (!has.has('agent_door_standing_approvals')) throw new Error('Apply the agent door migration for agent_door_standing_approvals first');
  await db.batch(on ? [
    db.prepare(lift(OFF)).bind(at),
    ...has.has('ik_door_settings') ? [db.prepare('UPDATE ik_door_settings SET enabled=1 WHERE enabled=0')] : [],
    db.prepare(save(OWN, ended)).bind(id, at),
  ] : [db.prepare(lift(OWN)).bind(at), db.prepare(save(OFF)).bind(id, at)]);
}

/** Why import work is refused, who can open it and where. */
export function importRefusal(state, { app = 'this app', origin }) {
  const page = `${origin}/agents`;
  const [message, next] = {
    off: [`The owner turned imports off in ${app}.`, `Only the owner can turn them on again, at ${page} under “Records coming in”.`],
    paused: [`Agents are paused in ${app}, so it takes no imports.`, `The owner can resume agents at ${page}, or in the Business if they were paused there.`],
    ended: [`The Business link of ${app} ended, so it takes no imports.`, `The owner can turn imports on again for this app’s own agents, at ${page} under “Records coming in”. The Business that was linked stays out.`],
    deployment: [`RER_IMPORT_DOOR=off is set where ${app} is deployed, so it takes no imports.`, 'Whoever deploys this app can remove that setting.'],
  }[state];
  return { code: 'imports_closed', message, next };
}

/** For an app's own import route: null when import work may go on, or the refusal to answer. An app without a link is
 * never refused here. */
export async function importsClosed(db, { key, setting, app, origin }) {
  const state = await importState(db, { key, setting });
  return state === null || state === 'open' ? null : importRefusal(state, { app, origin });
}
