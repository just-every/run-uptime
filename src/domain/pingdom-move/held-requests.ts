import {unstartedRunnerSql} from '../check-setup.server.ts'

// Moves made before a check could arrive without a location gave one with withheld request values the private location that no
// runner had used, and did not store which file those values belong in. The move's record still names those checks (`c`).
const withheld=`pingdom_move_receipts move CROSS JOIN json_each(move.receipt,'$.checks') c JOIN monitors m ON m.id=json_extract(c.value,'$.target')
  AND json_extract(m.definition,'$.type') IN('http','keyword') AND json_type(m.definition,'$.request') IS NULL
  AND EXISTS(SELECT 1 FROM json_each(move.receipt,'$.losses') l WHERE json_extract(l.value,'$.kind')='check'
   AND json_extract(l.value,'$.field')='request' AND json_extract(l.value,'$.id')=json_extract(c.value,'$.source'))`
const file=`'pingdom-'||json_extract(c.value,'$.source')`

/** The name of the file one such check's values belong in, until the run below has stored it. */
export const heldRequestFile=(db:D1Database,id:string)=>
 db.prepare(`SELECT ${file} AS file FROM ${withheld} WHERE m.id=?`).bind(id).first<string>('file')

// The scheduled run of each full hour looks for them (as closeLeftOpen does): each gets the revision the move makes now, paused,
// without a location and naming its file. One an owner has given a real location is left alone. The move's record follows, so its
// undo still knows the check as imported. The values themselves were never stored.
export function releaseHeldRequests(db:D1Database,scheduledAt:number,now:number){
 if(new Date(scheduledAt).getUTCMinutes())return []
 const left=`SELECT m.id,m.revision+1 AS revision,json_set(m.definition,'$.enabled',json('false'),'$.assignments',json('{}'),
   '$.request',json_object('credentialRef',${file})) AS definition
  FROM ${withheld} WHERE EXISTS(SELECT 1 FROM json_each(m.definition,'$.assignments'))
   AND NOT EXISTS(SELECT 1 FROM json_each(m.definition,'$.assignments') a WHERE NOT EXISTS(SELECT 1 FROM runners r
    WHERE r.runner_id=json_extract(a.value,'$.runnerId') AND ${unstartedRunnerSql}))`
 return [
  db.prepare(`INSERT INTO revisions(monitor_id,revision,definition,created_at) SELECT id,revision,definition,?1 FROM (${left})`).bind(now),
  db.prepare(`UPDATE pingdom_move_receipts SET undo_state=json_set(undo_state,'$.revisions',(SELECT json_group_array(json(
    CASE WHEN held.id IS NULL THEN was.value ELSE json_set(was.value,'$.revision',held.revision) END))
   FROM json_each(undo_state,'$.revisions') was LEFT JOIN (${left}) held
    ON held.id=json_extract(was.value,'$.id') AND held.revision=json_extract(was.value,'$.revision')+1))
   WHERE EXISTS(${left})`),
  // Last, because the two above find the checks by what this changes.
  db.prepare(`UPDATE monitors SET (revision,definition)=(SELECT held.revision,held.definition FROM (${left}) held WHERE held.id=monitors.id)
   WHERE id IN(SELECT id FROM (${left}))`),
 ]
}
