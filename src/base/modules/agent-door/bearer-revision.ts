import type { AgentDoorOptions } from './types.ts'

/** A Business bearer longer than this carries no policy claim, so the door itself ends it when a newer policy is adopted. */
export const SHORT_BEARER_SECONDS = 900

/** How far ahead of the door's clock a bearer's issue time may be: the issuer's clock may run fast by this much. */
export const IAT_SKEW_SECONDS = 30

/**
 * True when a long bearer may have been issued before the policy now in force was adopted.
 * The issuer's clock and the door's clock can differ by the skew a bearer's issue time is allowed, so a bearer is
 * refused unless it was issued more than that skew after the adoption; one issued inside that window is refused for its whole life and the issuer mints a new one.
 * `adopted_at` (whole seconds) is written into the stored envelope only when the sequence increases,
 * so a same-sequence re-push keeps it. A row stored before the field existed has none: every long bearer
 * was issued after the lift, hence after that adoption, and is not ended.
 */
export async function issuedBeforeCurrentPolicy(options: AgentDoorOptions, issuedAt: number): Promise<boolean> {
  const row = await options.db.prepare("SELECT json_extract(envelope,'$.adopted_at') AS adopted FROM agent_door_state WHERE id=1")
    .first<{ adopted: number | null }>()
  if (!row || row.adopted === null) return false
  return typeof row.adopted !== 'number' || row.adopted + IAT_SKEW_SECONDS >= Math.floor(issuedAt)
}
