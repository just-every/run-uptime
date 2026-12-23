/** One D1 fragment, bound in order. */
export interface SwitchSql { sql: string; params?: unknown[] }
interface Statement { bind(...values: unknown[]): Statement; first(): Promise<unknown> }
interface Database { prepare(sql: string): Statement }
interface BatchDatabase { prepare(sql: string): Statement; batch(statements: never[]): Promise<unknown> }
export interface SwitchOptions {
  /** The import-kit installation key. Without it every saved door counts. */
  key?: string;
  /** RER_IMPORT_DOOR as deployed. */
  setting?: string;
}
export type ImportState = 'open' | 'off' | 'paused' | 'ended' | 'deployment';
export interface ImportRefusal { code: 'imports_closed'; message: string; next: string }
export function importSwitch(db: Database, options?: SwitchOptions & {
  /** What the app does without a Business link. Closed by default. */
  unpaired?: SwitchSql;
}): Promise<{ open: SwitchSql; undo: SwitchSql }>;
export function importState(db: Database, options?: SwitchOptions): Promise<ImportState | null>;
export function liftImportsOff(db: Database): Promise<{ sql: string; params: unknown[] } | null>;
export function turnImports(db: BatchDatabase, on: boolean): Promise<void>;
export function importRefusal(state: Exclude<ImportState, 'open'>, where: { app?: string; origin: string }): ImportRefusal;
export function importsClosed(db: Database, options: SwitchOptions & { app?: string; origin: string }): Promise<ImportRefusal | null>;
