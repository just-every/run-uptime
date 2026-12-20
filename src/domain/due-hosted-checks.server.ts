import type {Bindings} from './control.server.ts'
import {HOSTED_RUNNER_ID,HOSTED_TYPES} from './hosted-runner.ts'

export type DueMonitor={id:string;revision:number;next_due:number};
export type DueRow=DueMonitor&{definition:string;snapshot_version:number|null;retention_days:number|null;
 masks:string|null;safe_values:string|null;screenshot:number|null};

export function dueHostedChecks(env:Bindings,through:number,now:number,limit:number,keysOnly:boolean,monitor?:{id:string;revision:number}){
 const columns='m.id,m.revision,m.next_due'+(keysOnly?'':',m.definition,p.version AS snapshot_version,p.retention_days,p.masks,p.safe_values,p.screenshot');
 const settings=keysOnly?'':'LEFT JOIN failure_snapshot_settings p ON p.monitor_id=m.id';
 const target=monitor?'m.id=?5 AND m.revision=?6 AND ':'';
 // Start the pending-assignment lookup at live leases. Unary + excludes the
 // retained monitor-history index; CROSS JOIN keeps the assignment lookup second.
 return env.DB.prepare(`SELECT ${columns}
  FROM checking_monitors m ${settings}
  WHERE ${target}json_extract(definition,'$.enabled')=1 AND json_extract(definition,'$.network')='public'
  AND COALESCE(json_extract(definition,'$.type'),'http') IN (${HOSTED_TYPES.map(type=>`'${type}'`).join(',')})
  AND COALESCE(json_type(definition,'$.request'),'null')='null'
  AND COALESCE(json_type(definition,'$.tlsTrust'),'null')='null'
  AND EXISTS(SELECT 1 FROM json_each(m.definition,'$.assignments') a WHERE json_extract(a.value,'$.runnerId')=?3)
  AND (next_due<=?1 OR EXISTS(SELECT 1 FROM slots WHERE monitor_id=m.id AND manual=1 AND status='queued') OR
   EXISTS(SELECT 1 FROM slots s CROSS JOIN runner_assignments a ON a.slot_id=s.id WHERE +s.monitor_id=m.id AND s.status='running' AND s.hosted IS NULL AND s.lease_until>?2 AND a.runner_id=?3 AND a.delivered_at IS NULL)) ORDER BY next_due,m.id LIMIT ?4`).bind(through,now,HOSTED_RUNNER_ID,limit,...(monitor?[monitor.id,monitor.revision]:[]));
}

export function publicCheck({id,revision,next_due,definition,snapshot_version,...policy}:DueRow){
 return {id,revision,next_due,definition,snapshotPolicy:snapshot_version===null?null:{...policy,version:snapshot_version}};
}
