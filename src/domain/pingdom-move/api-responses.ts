import { DefinitionFileError } from '../definitions/format.ts';

type RoutingFields = {userids?: string; teamids?: string; severity?: string};

function recipientIds(value: unknown, field: string, id: number): string {
 if (typeof value === 'string' && /^(?:[1-9]\d*(?:,[1-9]\d*)*)?$/.test(value)) {
  value = value ? value.split(',').map(Number) : [];
 }
 if (!Array.isArray(value) || value.some(item => !Number.isSafeInteger(item) || item <= 0)) {
  throw new DefinitionFileError(`Invalid ${field} on check ${id}`);
 }
 return [...new Set<number>(value)].sort((first, second) => first - second).join(',');
}

function severity(value: unknown, field: string, id: number): string {
 const level = typeof value === 'string' ? value.toUpperCase() : '';
 if (level !== 'HIGH' && level !== 'LOW') throw new DefinitionFileError(`Invalid ${field} on check ${id}`);
 return level;
}

// The detail GET with include_teams returns team references. Existing captures
// can also record the write API's CSV fields. An omitted selection stays unknown.
export function readCheckRoutingFields(row: Record<string, unknown>, id: number): RoutingFields {
 const fields: RoutingFields = {};
 if (Object.hasOwn(row, 'userids')) fields.userids = recipientIds(row.userids, 'userids', id);
 if (Object.hasOwn(row, 'teamids')) fields.teamids = recipientIds(row.teamids, 'teamids', id);
 if (Object.hasOwn(row, 'teams')) {
  if (!Array.isArray(row.teams)) throw new DefinitionFileError(`Invalid teams on check ${id}`);
  const teams = recipientIds(row.teams.map(team => team?.id), 'teams', id);
  if (fields.teamids !== undefined && fields.teamids !== teams) {
   throw new DefinitionFileError(`Check ${id} has conflicting teamids and teams settings`);
  }
  fields.teamids = teams;
 }
 if (Object.hasOwn(row, 'severity')) fields.severity = severity(row.severity, 'severity', id);
 if (Object.hasOwn(row, 'severity_level')) {
  const level = severity(row.severity_level, 'severity_level', id);
  if (fields.severity !== undefined && fields.severity !== level) {
   throw new DefinitionFileError(`Check ${id} has conflicting severity and severity_level settings`);
  }
  fields.severity = level;
 }
 return fields;
}

// Pingdom answers a GET its read key may not make with {"error":{"statuscode":403,...}}. A saved
// refusal is evidence that the data exists but was not read; it is never read as an empty list.
export function refusedRead(page: unknown): boolean {
 if (!page || typeof page !== 'object' || Array.isArray(page) || Object.keys(page).join() !== 'error') return false;
 const error = (page as {error: unknown}).error;
 return Boolean(error && typeof error === 'object' && (error as {statuscode?: unknown}).statuscode === 403);
}
