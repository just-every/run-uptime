import { DatabaseSync } from 'node:sqlite';

const prepare = DatabaseSync.prototype.prepare;
function report(error) {
 if (error?.code === 'ERR_SQLITE_ERROR' && Number.isInteger(error.errcode)) {
  console.error(`Native owner ledger SQLite error ${error.errcode}`);
 }
}
DatabaseSync.prototype.prepare = function (sql) {
 if (!sql.includes('oa_owner_signins')) return prepare.call(this, sql);
 try {
  const statement = prepare.call(this, sql);
  for (const method of ['get', 'run']) {
   const call = statement[method];
   statement[method] = function (...args) {
    try { return call.apply(this, args); }
    catch (error) { report(error); throw error; }
   };
  }
  return statement;
 } catch (error) {
  report(error);
  throw error;
 }
};
