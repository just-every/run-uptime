import type {D1Database,D1Sql} from '../../../base/modules/import-kit/src/d1/types.ts'
import {canonicalJson} from '../../../base/modules/import-kit/src/provenance/identity.ts'
import {grants,type Bindings} from '../../control.server.ts'
import {assignRunners,staleMs,type Runner} from '../../runner-registration.server.ts'
import {hostedRegions} from '../../hosted-runner.ts'
import {actingExternalCheck} from '../../external-check.server.ts'
// @ts-ignore Shared edition policy is JavaScript.
import {validateDefinition} from '../../policy.mjs'
import {sql} from './snapshots.ts'

// A region (PROBE-001) is resolved from a runner's binding and signed contact exactly as an editor save resolves it, so the guard
// reads those columns too; the fence below still compares only the stable identity columns.
type AssignmentRunner=Pick<Runner,'runner_id'|'registered_at'|'network_label'|'legacy_key'|'revoked_at'|'capabilities'|'signed_contact_at'|'bound_region'|'bound_until'|'region_state'>&{joined:number}
export async function assignmentPolicy(database:D1Database){
 const [{results},external]=await Promise.all([
  database.prepare('SELECT runner_id,registered_at,network_label,legacy_key,revoked_at,capabilities,signed_contact_at,bound_region,bound_until,region_state,last_contact_at IS NOT NULL AS joined FROM runners ORDER BY registered_at,runner_id').all<AssignmentRunner>(),
  database.prepare('SELECT url,legacy_url FROM external_check WHERE id=1').first<{url:string;legacy_url:string|null}>(),
 ])
 return {rows:results,external:{url:external?.url??null,legacyUrl:external?.legacy_url??null}}
}
/** Validate retained values against current real runners. No lifecycle writes or
 * implicit creation is permitted while an import is being reviewed/applied. */
export function assignmentGuard(env:Bindings,definition:any,{rows,external}:Awaited<ReturnType<typeof assignmentPolicy>>,previous?:any):D1Sql{
 if(!definition||typeof definition!=='object')throw Error('BUSINESS_IMPORT_UNSUPPORTED_DEFINITION')
 if(!rows.length)throw Error('BUSINESS_IMPORT_RUNNER_NOT_CONFIGURED')
 // Whether a runner has ever used a location decides if it can be chosen; when it last did so stays out.
 const runners:Runner[]=rows.map(({joined,...row})=>({...row,key_ciphertext:null,last_contact_at:joined?0:null}))
 const first=rows.find(row=>row.legacy_key)?.runner_id??rows[0].runner_id
 const normalized=validateDefinition(definition,grants(env))
 const assigned=assignRunners(runners,first,normalized,{assignments:definition.assignments},external,env.RER_DEMO!=='1',env.UPTIME_ORIGIN,{now:Date.now(),staleMs:staleMs(env),hosted:hostedRegions(env)},previous)
 // A follower's copies, and the mode an older revision does not state, are not assignment changes: an undo restores such a
 // revision as it was, and its checks follow Settings or keep their own URL as before.
 if(canonicalJson(actingExternalCheck(assigned,external.legacyUrl))!==canonicalJson(actingExternalCheck(definition,external.legacyUrl)))throw Error('BUSINESS_IMPORT_ASSIGNMENTS_CHANGED_REVIEW_AGAIN')
 // Assignment authority is installation-local. Fence the set without selecting
 // runner secrets or noisy contact clocks into the retained import definition.
 return sql(`(SELECT COUNT(*) FROM runners)=? AND NOT EXISTS(
  SELECT 1 FROM json_each(?) expected WHERE NOT EXISTS(SELECT 1 FROM runners r
   WHERE r.runner_id=json_extract(expected.value,'$.runner_id')
   AND r.registered_at=json_extract(expected.value,'$.registered_at')
   AND r.network_label=json_extract(expected.value,'$.network_label')
   AND r.legacy_key=json_extract(expected.value,'$.legacy_key')
   AND r.revoked_at IS json_extract(expected.value,'$.revoked_at')
   AND r.capabilities IS json_extract(expected.value,'$.capabilities')))
  AND (SELECT url FROM external_check WHERE id=1) IS ?`,rows.length,JSON.stringify(rows),external.url)
}
