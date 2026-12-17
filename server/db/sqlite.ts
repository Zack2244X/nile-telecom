import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import { translateMySQLToSQLite, splitStatements } from './mysql2sqlite.js';

/**
 * SQLite database wrapper.
 *
 * Every statement passes through the MySQL->SQLite translation layer
 * (mysql2sqlite.ts) before execution, so the rest of the backend can be
 * written in plain MySQL 8.0 dialect - exactly like the approved ERD script.
 */

export type SqlParam = string | number | bigint | null | Uint8Array;

/** Coerce arbitrary JS values into SQLite-bindable params (booleans -> 0/1, undefined -> null). */
function toBindable(value: unknown): SqlParam {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'string') return value;
  if (value instanceof Uint8Array) return value;
  throw new Error(`Unsupported SQLite parameter type: ${typeof value}`);
}

function toBindableAll(params: readonly unknown[]): SqlParam[] {
  return params.map(toBindable);
}

function resolveDbPath(): string {
  const configured = process.env.DATABASE_PATH;
  const dbPath = configured
    ? path.resolve(process.cwd(), configured)
    : path.resolve(process.cwd(), 'server/db/nile.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  return dbPath;
}

function registerMysqlFunctions(db: Database.Database): void {
  // SQLite-native datetime format: 'YYYY-MM-DD HH:MM:SS' (UTC) - matches the
  // literals used by the approved MySQL seed script, so comparisons are consistent.
  const nowSql = (): string => new Date().toISOString().slice(0, 19).replace('T', ' ');

  db.function('NOW', () => nowSql());
  db.function('CURRENT_TIMESTAMP_MYSQL', () => nowSql());
  db.function('CURDATE', () => new Date().toISOString().slice(0, 10));
  db.function('CURTIME', () => new Date().toISOString().slice(11, 19));
  db.function('UTC_TIMESTAMP', () => nowSql());
  db.function('SYSDATE', () => nowSql());

  db.function('CONCAT', (...args: unknown[]) =>
    args.map((a) => (a === null || a === undefined ? '' : String(a))).join(''),
  );

  db.function('YEAR', (v: string | null) => (v == null ? null : String(v).slice(0, 4)));
  db.function('MONTH', (v: string | null) => (v == null ? null : Number(String(v).slice(5, 7))));
  db.function('DAY', (v: string | null) => (v == null ? null : Number(String(v).slice(8, 10))));
  db.function('HOUR', (v: string | null) => (v == null ? null : Number(String(v).slice(11, 13))));
  db.function('MINUTE', (v: string | null) => (v == null ? null : Number(String(v).slice(14, 16))));

  db.function('DATEDIFF', (a: string | null, b: string | null) => {
    if (a == null || b == null) return null;
    const ja = new Date(String(a).replace(' ', 'T')).getTime();
    const jb = new Date(String(b).replace(' ', 'T')).getTime();
    if (Number.isNaN(ja) || Number.isNaN(jb)) return null;
    return Math.floor((Date.UTC(new Date(ja).getUTCFullYear(), new Date(ja).getUTCMonth(), new Date(ja).getUTCDate()) -
      Date.UTC(new Date(jb).getUTCFullYear(), new Date(jb).getUTCMonth(), new Date(jb).getUTCDate())) / 86400000);
  });

  db.function('DATE_FORMAT', (v: string | null, fmt: string | null) => {
    if (v == null || fmt == null) return null;
    const d = new Date(String(v).replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return null;
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    return String(fmt)
      .replace(/%Y/g, String(d.getUTCFullYear()))
      .replace(/%m/g, pad(d.getUTCMonth() + 1))
      .replace(/%d/g, pad(d.getUTCDate()))
      .replace(/%H/g, pad(d.getUTCHours()))
      .replace(/%i/g, pad(d.getUTCMinutes()))
      .replace(/%s/g, pad(d.getUTCSeconds()))
      .replace(/%M/g, pad(d.getUTCMinutes()))
      .replace(/%S/g, pad(d.getUTCSeconds()));
  });

  db.function('RAND', () => Math.random());
}

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dbPath = resolveDbPath();
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  registerMysqlFunctions(db);

  dbInstance = db;
  return db;
}

/** Close and forget the cached instance (used by tests / re-init). */
export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

/* ------------------------------------------------------------------ */
/* Query helpers - all MySQL dialect in, translated under the hood     */
/* ------------------------------------------------------------------ */

export function query<T = Record<string, unknown>>(mysqlSql: string, params: readonly unknown[] = []): T[] {
  const translated = translateMySQLToSQLite(mysqlSql);
  return getDb().prepare(translated).all(...toBindableAll(params)) as T[];
}

export function queryOne<T = Record<string, unknown>>(mysqlSql: string, params: readonly unknown[] = []): T | null {
  const translated = translateMySQLToSQLite(mysqlSql);
  return (getDb().prepare(translated).get(...toBindableAll(params)) as T | undefined) ?? null;
}

export function execute(mysqlSql: string, params: readonly unknown[] = []): Database.RunResult {
  const translated = translateMySQLToSQLite(mysqlSql);
  return getDb().prepare(translated).run(...toBindableAll(params));
}

/** Execute many statements (DDL bootstrap). Returns warnings collected by the translator. */
export function execScript(mysqlScript: string): { executed: number; warnings: string[] } {
  const warnings: string[] = [];
  const translated = translateMySQLToSQLite(mysqlScript, warnings);
  const statements = splitStatements(translated);
  const db = getDb();
  let executed = 0;
  const runAll = db.transaction(() => {
    for (const stmt of statements) {
      db.exec(stmt);
      executed += 1;
    }
  });
  runAll();
  return { executed, warnings };
}

/**
 * Transaction helper. better-sqlite3 is synchronous; business logic that was
 * written against async Prisma transactions awaits these helpers transparently.
 * SQLite BUSY retries are handled by busy_timeout + the WAL mode.
 */
export function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  return db.transaction(fn)();
}

/** Normalize datetime literals written by MySQL seeds: 'YYYY-MM-DD HH:MM:SS' -> ISO 8601 */
const DATETIME_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'TRANSACTIONS', column: 'Transaction_Datetime' },
  { table: 'USAGE_RECORDS', column: 'Usage_Datetime' },
  { table: 'SUPPORT_TICKETS', column: 'Created_Datetime' },
  { table: 'SUPPORT_TICKETS', column: 'Closed_Datetime' },
  { table: 'TICKET_UPDATES', column: 'Update_Datetime' },
];

/* ------------------------------------------------------------------ */
/* Date helpers - DB stores MySQL-style 'YYYY-MM-DD[ HH:MM:SS]' (UTC)  */
/* ------------------------------------------------------------------ */

export function nowSqlDateTime(): string {
  // Millisecond precision keeps same-second inserts (e.g. a customer reply and an
  // admin update) lexically sortable: 'YYYY-MM-DD HH:MM:SS.mmm'.
  return new Date().toISOString().slice(0, 23).replace('T', ' ');
}

export function toSqlDateTime(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function addDaysSql(baseIso: string, days: number): string {
  const d = new Date(baseIso.includes('T') ? baseIso : baseIso.replace(' ', 'T') + 'Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** DB datetime 'YYYY-MM-DD HH:MM:SS' -> ISO 8601 string for JSON responses. */
export function isoDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value);
  if (s.includes('T')) return s.endsWith('Z') ? s : s + 'Z';
  return s.replace(' ', 'T') + (s.length === 19 ? '.000Z' : 'Z');
}

/** DB DATE 'YYYY-MM-DD' or datetime -> ISO for JSON responses. */
export function isoDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value);
  return s.slice(0, 10) === s ? s : isoDateTime(s);
}

export function dbDateToJs(value: string | null | undefined): Date | null {
  if (!value) return null;
  const s = String(value);
  const iso = s.length === 10 ? s + 'T00:00:00.000Z' : isoDateTime(s)!;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function databaseFileExists(): boolean {
  return fs.existsSync(resolveDbPath());
}

export function resetDatabaseFile(): void {
  closeDb();
  const dbPath = resolveDbPath();
  for (const suffix of ['', '-wal', '-shm']) {
    const p = dbPath + suffix;
    if (fs.existsSync(p)) fs.rmSync(p);
  }
}
