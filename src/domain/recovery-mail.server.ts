import type {Bindings} from './control.server.ts'
import {incidentOpen} from './incidents.server.ts'
import {mayHaveHeard,OUTAGE_OVER} from './alert-route-delivery.server.ts'

/** What a mail about the end of an outage must know beside its event, because it can leave long after it.
 * `unheard`: no notice of the outage got through to this contact while it lasted. `downAgainAt`: a later outage of the monitor is open. */
export type LateRecovery={unheard:boolean;downAgainAt:number|null}
export async function lateRecovery(env:Pick<Bindings,'DB'>,jobId:string):Promise<LateRecovery>{
 const row=await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM alert_recovery_matches rm JOIN notification_jobs t ON t.id=rm.trigger_job_id
   WHERE rm.recovery_job_id=j.id AND t.code='${OUTAGE_OVER}' AND NOT ${mayHaveHeard('t')}) AS unheard,
  (SELECT MAX(json_extract(o.event,'$.observedAt')) FROM outbox o JOIN outbox ended ON ended.id=j.event_id
   WHERE o.monitor_id=ended.monitor_id AND o.kind='trigger' AND o.rowid>ended.rowid AND ${incidentOpen('o')}) AS downAgainAt
  FROM notification_jobs j WHERE j.id=?`).bind(jobId).first<{unheard:number;downAgainAt:number|null}>()
 return {unheard:Boolean(row?.unheard),downAgainAt:row?.downAgainAt??null}
}
