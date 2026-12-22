export type HousekeepingFailure={part:string;errorClass:string};

// The record of a failing clean-up, kept only while it fails. The Worker's row on Locations and GET /api/runners shows it.
const ID='housekeeping';
export const housekeepingStatus=`(SELECT json_object('failingSince',at,'failed',json(outcome)) FROM monitoring_watch WHERE id='${ID}')`;
export const clearHousekeepingStatus=(db:D1Database)=>db.prepare('DELETE FROM monitoring_watch WHERE id=?').bind(ID);
// `at` stays the first failed run, and an unchanged failure writes nothing.
export const recordHousekeepingFailures=(db:D1Database,now:number,failures:HousekeepingFailure[])=>db.prepare(`INSERT INTO monitoring_watch(id,at,outcome) VALUES(?,?,?)
 ON CONFLICT(id) DO UPDATE SET outcome=excluded.outcome WHERE outcome<>excluded.outcome`).bind(ID,now,JSON.stringify(failures));
