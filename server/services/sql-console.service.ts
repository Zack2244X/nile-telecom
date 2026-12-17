import { getDb, withTransaction } from '../db/sqlite.js';
import { translateMySQLToSQLite, splitStatements } from '../db/mysql2sqlite.js';
import { AppError } from '../utils/errors.js';

/**
 * SQL Console (admin) — full CRUD over the real database.
 *
 * Read statements : SELECT / WITH / PRAGMA / EXPLAIN
 * Write statements: INSERT / UPDATE / DELETE / REPLACE
 *
 * Every request runs inside a single transaction: either all statements
 * succeed or nothing is applied. DDL and dangerous statements (DROP / ALTER /
 * CREATE / ATTACH / VACUUM …) are rejected so the schema of the live site
 * stays protected. MySQL-dialect input is translated through the
 * MySQL->SQLite conversion layer before execution, and any conversion
 * warnings are reported back.
 */

const MAX_ROWS = 500;
const MAX_SQL_LENGTH = 20_000;
const TABLE_PAGE_SIZE = 10;

const READ_KEYWORDS = new Set(['SELECT', 'WITH', 'PRAGMA', 'EXPLAIN']);
const WRITE_KEYWORDS = new Set(['INSERT', 'UPDATE', 'DELETE', 'REPLACE']);

export type SqlStatementKind = 'read' | 'write';

export interface SqlStatementStat {
  kind: SqlStatementKind;
  rowCount?: number;
  changes?: number;
}

export interface SqlConsoleResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  mode: 'read' | 'write' | 'mixed';
  totalChanges: number;
  statementStats: SqlStatementStat[];
  warnings: string[];
  durationMs: number;
}

export interface SqlTableInfo {
  name: string;
  rows: number;
}

export interface SqlColumnMeta {
  name: string;
  type: string;
  pk: number;
}

export interface SqlTablePage {
  table: string;
  columns: string[];
  columnsMeta: SqlColumnMeta[];
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  totalPages: number;
  pageSize: number;
}

/** Strip line/block comments so a leading comment cannot hide the real keyword. */
function stripComments(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
}

/** First meaningful keyword of a statement, uppercased. */
function leadingKeyword(sql: string): string {
  const bare = stripComments(sql);
  const match = bare.match(/^([A-Za-z]+)/);
  return match ? match[1].toUpperCase() : '';
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function runSqlAdmin(rawSql: string): SqlConsoleResult {
  const sql = rawSql.trim();
  if (!sql) {
    throw new AppError(422, 'VALIDATION_ERROR', 'SQL statement is required');
  }
  if (sql.length > MAX_SQL_LENGTH) {
    throw new AppError(422, 'VALIDATION_ERROR', `SQL too long (max ${MAX_SQL_LENGTH} characters)`);
  }

  const statements = splitStatements(sql).filter((s) => s.trim().length > 0);
  if (statements.length === 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'SQL statement is required');
  }
  if (statements.length > 5) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Maximum 5 statements per request');
  }

  const warnings: string[] = [];
  const translated = statements.map((s) => translateMySQLToSQLite(s, warnings).replace(/;+\s*$/, ''));

  // UPDATE / DELETE without a WHERE clause would rewrite or wipe a whole
  // table in one click — refuse them unless the WHERE keyword is present.
  function hasWhereClause(statement: string): boolean {
    return /\bWHERE\b/i.test(stripComments(statement));
  }

  const kinds = statements.map((statement, index): SqlStatementKind => {
    const keyword = leadingKeyword(statement);
    if (READ_KEYWORDS.has(keyword)) return 'read';
    if (WRITE_KEYWORDS.has(keyword)) {
      if ((keyword === 'UPDATE' || keyword === 'DELETE') && !hasWhereClause(statement)) {
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          `Statement #${index + 1}: UPDATE / DELETE require a WHERE clause (protection against wiping the whole table)`,
        );
      }
      return 'write';
    }
    throw new AppError(
      403,
      'FORBIDDEN',
      `"${keyword || '?'}" statements are not allowed. Allowed statements are SELECT, WITH, PRAGMA, EXPLAIN, INSERT, UPDATE and DELETE`,
    );
  });

  const db = getDb();
  const started = Date.now();

  const statementStats: SqlStatementStat[] = [];
  let lastReadRows: Record<string, unknown>[] = [];
  let lastReadRowCount = 0;
  let lastReadTruncated = false;
  let hasRead = false;
  let totalChanges = 0;

  withTransaction(() => {
    translated.forEach((stmtSql, index) => {
      const stmt = db.prepare(stmtSql);
      try {
        if (kinds[index] === 'read') {
          const allRows = stmt.all() as Record<string, unknown>[];
          const truncated = allRows.length > MAX_ROWS;
          hasRead = true;
          lastReadRows = truncated ? allRows.slice(0, MAX_ROWS) : allRows;
          lastReadRowCount = allRows.length;
          lastReadTruncated = truncated;
          statementStats.push({ kind: 'read', rowCount: allRows.length });
        } else {
          const info = stmt.run();
          totalChanges += info.changes;
          statementStats.push({ kind: 'write', changes: info.changes });
        }
      } catch (err) {
        // Surface SQLite errors (constraint violations, syntax, unknown columns…)
        // as a clear 422 instead of an opaque 500, with the statement number.
        const message = err instanceof Error ? err.message : String(err);
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          `SQL error in statement #${index + 1}: ${message}`,
        );
      }
    });
  });

  const durationMs = Date.now() - started;
  const readCount = kinds.filter((k) => k === 'read').length;
  const mode: SqlConsoleResult['mode'] = readCount === 0 ? 'write' : readCount === kinds.length ? 'read' : 'mixed';

  return {
    columns: hasRead && lastReadRows.length > 0 ? Object.keys(lastReadRows[0]) : [],
    rows: lastReadRows,
    rowCount: lastReadRowCount,
    truncated: lastReadTruncated,
    mode,
    totalChanges,
    statementStats,
    warnings,
    durationMs,
  };
}

/** All user tables of the live database with their row counts. */
export function listSqlTablesAdmin(): SqlTableInfo[] {
  const db = getDb();
  const tables = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
    .all() as Array<{ name: string }>;

  return tables.map((t) => {
    let rows = 0;
    try {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(t.name)}`).get() as { c: number } | undefined;
      rows = row?.c ?? 0;
    } catch {
      rows = 0;
    }
    return { name: t.name, rows };
  });
}

/** One page (10 rows) of a table, in insertion order — for the table browser. */
export function browseSqlTableAdmin(rawTable: string, page: number): SqlTablePage {
  const name = String(rawTable ?? '').trim();
  if (!name || name.length > 64) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Invalid table name');
  }
  const db = getDb();
  const exists = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(name) as { name: string } | undefined;
  if (!exists) {
    throw new AppError(404, 'NOT_FOUND', `Table "${name}" does not exist`);
  }

  const quoted = quoteIdent(name);
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM ${quoted}`).get() as { c: number }).c;
  const columnRows = db.prepare(`PRAGMA table_info(${quoted})`).all() as Array<SqlColumnMeta>;
  const columnsMeta: SqlColumnMeta[] = columnRows.map((c) => ({ name: c.name, type: c.type ?? '', pk: c.pk ?? 0 }));
  const columns = columnsMeta.map((c) => c.name);

  const totalPages = Math.max(1, Math.ceil(total / TABLE_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, Math.floor(page || 1)), totalPages);
  const rows = db
    .prepare(`SELECT * FROM ${quoted} ORDER BY rowid LIMIT ? OFFSET ?`)
    .all(TABLE_PAGE_SIZE, (safePage - 1) * TABLE_PAGE_SIZE) as Record<string, unknown>[];

  return { table: name, columns, columnsMeta, rows, total, page: safePage, totalPages, pageSize: TABLE_PAGE_SIZE };
}

/* ------------------------------------------------------------------ */
/* Random CRUD template generator (SQL console side panel)             */
/* ------------------------------------------------------------------ */

export type CrudKind = 'insert' | 'update' | 'delete';

export interface CrudTemplate {
  table: string;
  kind: CrudKind;
  sql: string;
  targetPk: string | number | null;
}

const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

interface ParsedTable {
  name: string;
  columns: Array<{ name: string; type: string; pk: number; notNull: number; dflt: string | null }>;
  /** column -> parent table (foreign keys) */
  fks: Map<string, { table: string; column: string }>;
  /** column -> allowed enum values extracted from simple CHECK (col IN (...)) */
  enums: Map<string, string[]>;
  /** column -> literals seen in CHECK equality comparisons (col = 'v') */
  checkLiterals: Map<string, Set<string>>;
  /** CHECK constraint name -> columns referenced inside it */
  checkColumns: Map<string, string[]>;
  /** columns covered by a UNIQUE index */
  uniques: Set<string>;
  /** single INTEGER PRIMARY KEY column (rowid alias — never INSERT it) */
  rowidAlias: string | null;
}

const ARABIC_FIRST_NAMES = ['أحمد', 'محمد', 'مصطفى', 'خالد', 'عمر', 'يوسف', 'كريم', 'علي', 'حسن', 'طارق', 'سارة', 'منى', 'هدى', 'نورا', 'مريم', 'فاطمة', 'ليلى', 'أميرة'];
const ARABIC_LAST_NAMES = ['الشريف', 'عبد الله', 'منصور', 'الفاروق', 'السيد', 'حسنين', 'الجندي', 'شعبان', 'العضوي', 'بركات'];

function rndInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function rndDigits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += String(Math.floor(Math.random() * 10));
  return s;
}

function rndDate(daysBackMax: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - rndInt(1, daysBackMax));
  return d.toISOString().slice(0, 10);
}

function rndDateTime(daysBackMax: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - rndInt(1, daysBackMax));
  d.setUTCHours(rndInt(0, 23), rndInt(0, 59), rndInt(0, 59), 0);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** Shift a YYYY-MM-DD date by N days. */
function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Parse the real SQLite schema of a table: columns, PKs, defaults, foreign
 * keys, simple CHECK enum lists, named CHECK constraints and UNIQUE indexes.
 */
function parseTableSchema(db: ReturnType<typeof getDb>, table: string): ParsedTable {
  const quoted = quoteIdent(table);
  const columns = (
    db.prepare(`PRAGMA table_info(${quoted})`).all() as Array<{
      name: string;
      type: string;
      pk: number;
      notnull: number;
      dflt_value: string | null;
    }>
  ).map((c) => ({ name: c.name, type: (c.type || '').toUpperCase(), pk: c.pk ?? 0, notNull: c.notnull ?? 0, dflt: c.dflt_value }));

  const fks = new Map<string, { table: string; column: string }>();
  const fkRows = db.prepare(`PRAGMA foreign_key_list(${quoted})`).all() as Array<{
    from: string;
    table: string;
    to: string;
  }>;
  for (const fk of fkRows) fks.set(fk.from, { table: fk.table, column: fk.to || 'rowid' });

  const ddlRow = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { sql: string } | undefined;
  const ddl = ddlRow?.sql ?? '';

  // Simple enum CHECKs: CHECK (col IN ('a','b')) possibly behind
  // "CONSTRAINT name" and possibly written as "col IS NULL OR col IN (...)".
  const enums = new Map<string, string[]>();
  const checkLiterals = new Map<string, Set<string>>();
  const checkColumns = new Map<string, string[]>();
  const checkRe = /(?:CONSTRAINT\s+(\w+)\s+)?CHECK\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/gi;
  for (const m of ddl.matchAll(checkRe)) {
    const cname = m[1] ?? null;
    const body = m[2] ?? '';
    const inMatch = /([A-Za-z_][A-Za-z0-9_]*)\s+IS\s+NOT\s+NULL\s+OR\s+\1\s+IN\s*\(([^)]+)\)/i.exec(body) ||
      /([A-Za-z_][A-Za-z0-9_]*)\s+IN\s*\(([^)]+)\)/i.exec(body.replace(/^[^A-Za-z_]+/, ''));
    if (inMatch) {
      const col = inMatch[1];
      const values = [...inMatch[2].matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1].replace(/''/g, "'"));
      if (values.length > 0) {
        if (!enums.has(col) || values.length > (enums.get(col)?.length ?? 0)) enums.set(col, values);
        if (cname) checkColumns.set(cname, [col]);
        continue;
      }
    }
    // Equality literals inside composite CHECKs (col = 'v') — candidates for
    // the column even when the CHECK is not a plain IN list.
    for (const eq of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*=\s*('(?:[^']|'')*'|\d+(?:\.\d+)?)/g)) {
      const col = columns.some((c) => c.name.toLowerCase() === eq[1].toLowerCase()) ? eq[1] : null;
      if (!col) continue;
      const raw = eq[2];
      const value = raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw;
      if (!checkLiterals.has(col)) checkLiterals.set(col, new Set());
      checkLiterals.get(col)!.add(value);
    }
    // Not an enum: record which columns the constraint mentions (for retry logic).
    const cols = [...body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)/g)]
      .map((c) => c[1])
      .filter((w) => columns.some((c2) => c2.name.toLowerCase() === w.toLowerCase()));
    const uniqueCols = [...new Set(cols)];
    if (cname && uniqueCols.length > 0) checkColumns.set(cname, uniqueCols);
  }

  const uniques = new Set<string>();
  const indexRows = db.prepare(`PRAGMA index_list(${quoted})`).all() as Array<{ name: string; unique: number }>;
  for (const idx of indexRows) {
    if (!idx.unique) continue;
    const cols = db.prepare(`PRAGMA index_info(${quoteIdent(idx.name)})`).all() as Array<{ name: string }>;
    for (const c of cols) if (c.name) uniques.add(c.name);
  }

  // A single-column INTEGER PRIMARY KEY is a rowid alias (auto-assigned).
  let rowidAlias: string | null = null;
  const pkCols = columns.filter((c) => c.pk > 0);
  if (pkCols.length === 1 && /INT/i.test(pkCols[0].type)) {
    rowidAlias = pkCols[0].name; // auto-assigned on INSERT (with or without AUTOINCREMENT)
  }

  return { name: table, columns, fks, enums, checkLiterals, checkColumns, uniques, rowidAlias };
}

function columnRandomValue(db: ReturnType<typeof getDb>, parsed: ParsedTable, col: ParsedTable['columns'][number]): string | 'NULL' {
  const n = col.name.toUpperCase();

  // Foreign keys: sample a real existing value from the parent table — but a
  // nullable FK is sometimes left empty (needed for composite CHECKs like
  // "Account_Type='CUSTOMER' AND Employee_ID IS NULL").
  const fk = parsed.fks.get(col.name);
  if (fk && SAFE_IDENT.test(fk.table) && SAFE_IDENT.test(fk.column)) {
    if (!col.notNull && Math.random() < 0.35) return 'NULL';
    try {
      const row = db
        .prepare(`SELECT ${quoteIdent(fk.column)} AS v FROM ${quoteIdent(fk.table)} ORDER BY RANDOM() LIMIT 1`)
        .get() as { v: unknown } | undefined;
      if (row && row.v !== null && row.v !== undefined) return sqlLiteral(row.v, col.type);
    } catch {
      /* fall through to heuristics */
    }
  }

  // Enum CHECKs: pick a random allowed value.
  const enumValues = parsed.enums.get(col.name);
  if (enumValues && enumValues.length > 0) {
    return `'${pick(enumValues).replace(/'/g, "''")}'`;
  }

  // Literals from composite CHECK equality branches. A single candidate acts
  // as a fixed value (e.g. CHECK (ID = 1)); several candidates are picked
  // randomly (e.g. Account_Type = 'CUSTOMER' OR Account_Type = 'EMPLOYEE').
  const literals = parsed.checkLiterals.get(col.name);
  if (literals && literals.size > 0) {
    const list = [...literals];
    const value = list.length === 1 ? list[0] : pick(list);
    return /^\d+(\.\d+)?$/.test(value) ? value : `'${value.replace(/'/g, "''")}'`;
  }

  // Nullable column — sometimes leave it empty.
  if (!col.notNull && Math.random() < 0.35) return 'NULL';

  // End/Expiry dates — always safely AFTER any plausible Start_Date.
  if (/^(END_|EXPIRY)/.test(n) && /DATE/.test(n)) {
    return `'${shiftDate(rndDate(1), rndInt(30, 365))}'`;
  }
  if (/DATETIME/.test(n) || /DATETIME/.test(col.type)) return `'${rndDateTime(180)}'`;
  if (/DATE/.test(n) || /DATE/.test(col.type)) return `'${rndDate(180)}'`;

  if (/PHONE|MSISDN|CONTACT_NUM/.test(n)) return `'01${pick(['0', '1', '2', '5'])}${rndDigits(8)}'`;
  if (/ICCID/.test(n)) return `'892001${rndDigits(12)}'`;
  if (/IMSI/.test(n)) return `'852001${rndDigits(10)}'`;
  if (/NATIONAL_ID/.test(n)) return `'2${rndDigits(13)}'`;
  if (/EMAIL/.test(n)) return `'${pick(['user', 'demo', 'test', 'client'])}${rndDigits(5)}@example.com'`;
  if (/FULL_NAME|NAME/.test(n)) return `'${pick(ARABIC_FIRST_NAMES)} ${pick(ARABIC_LAST_NAMES)}'`;
  if (/PASSWORD|HASH|TOKEN|SECRET/.test(n)) return `'demo-${rndDigits(10)}'`;
  if (/SUBJECT|DESCRIPTION|ADDRESS|STREET|NOTE|REASON|TEXT|MESSAGE/.test(n)) {
    return `'قيمة تجريبية ${rndDigits(3)}'`;
  }
  if (/SERIAL|REF|CODE/.test(n)) return `'${rndDigits(10)}'`;

  if (/IS_|HAS_|FLAG/.test(n)) return String(rndInt(0, 1));
  if (/INT|BIGINT|SMALLINT|TINYINT/.test(col.type) || col.type === 'INTEGER') {
    return String(rndInt(0, 100));
  }
  if (/DEC|REAL|FLOA|DOUB|NUM/.test(col.type)) return (rndInt(1000, 50000) / 100).toFixed(2);

  // Fallback: short safe string.
  return `'قيمة ${rndDigits(4)}'`;
}

function sqlLiteral(v: unknown, type: string): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (/INT|DEC|REAL|FLOA|DOUB|NUM/i.test(type) && /^-?\d+(\.\d+)?$/.test(String(v))) return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

/**
 * Build a runnable INSERT / UPDATE / DELETE with fresh random values that
 * respect foreign keys, CHECK enums and unique indexes. Every call generates
 * DIFFERENT values (the whole point), and each candidate is trial-executed
 * inside a SAVEPOINT that is rolled back, so the returned SQL never fails on
 * constraint violations.
 */
export function generateCrudTemplateAdmin(rawTable: string, kind: CrudKind): CrudTemplate {
  const table = String(rawTable ?? '').trim();
  if (!SAFE_IDENT.test(table) || table.length > 64) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Invalid table name');
  }
  const db = getDb();
  const exists = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(table) as { name: string } | undefined;
  if (!exists) throw new AppError(404, 'NOT_FOUND', `Table "${table}" does not exist`);

  const parsed = parseTableSchema(db, table);
  const quoted = quoteIdent(table);
  const pkCol = parsed.columns.find((c) => c.pk > 0);
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM ${quoted}`).get() as { c: number }).c;

  if (kind !== 'insert' && total === 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Table is empty so there is nothing to update or delete');
  }
  if (kind === 'update' && parsed.columns.filter((c) => c.pk === 0).length === 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Table has no editable columns');
  }

  db.exec('SAVEPOINT crud_trial');
  try {
    if (kind === 'insert') {
      // Columns to fill: everything except a single INTEGER (AUTOINCREMENT) PK.
      const insertCols = parsed.columns.filter((c) => c.name !== parsed.rowidAlias);
      if (insertCols.length === 0) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Table has no insertable columns');
      }
      let lastError: Error | null = null;
      for (let attempt = 0; attempt < 40; attempt++) {
        const literals = insertCols.map((c) => columnRandomValue(db, parsed, c));
        const sql =
          `INSERT INTO ${table}\n  (${insertCols.map((c) => c.name).join(', ')})\nVALUES\n  (${literals.join(', ')});`;
        try {
          db.prepare(sql.replace(/;$/, '')).run();
          db.exec('ROLLBACK TO crud_trial');
          db.exec('RELEASE crud_trial');
          return { table, kind, sql, targetPk: null };
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          // Every attempt re-randomizes ALL columns, which also retries the
          // offending constraint with fresh values.
        }
      }
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        `Could not generate a valid random INSERT for ${table}: ${lastError?.message ?? 'unknown error'}`,
      );
    }

    if (kind === 'update') {
      const setCols = parsed.columns.filter((c) => c.pk === 0);
      const pkValues = (
        db.prepare(`SELECT ${quoteIdent(pkCol!.name)} AS v FROM ${quoted} ORDER BY RANDOM() LIMIT 30`).all() as Array<{
          v: unknown;
        }>
      ).map((r) => r.v);
      let lastError: Error | null = null;
      for (const pkValue of pkValues) {
        for (let attempt = 0; attempt < 6; attempt++) {
          const literals = setCols.map((c) => columnRandomValue(db, parsed, c));
          const assignments = setCols.map((c, i) => `${c.name} = ${literals[i]}`);
          const sql =
            `UPDATE ${table}\nSET ${assignments.join(',\n    ')}\nWHERE ${pkCol!.name} = ${sqlLiteral(pkValue, pkCol!.type)};`;
          try {
            db.prepare(sql.replace(/;$/, '')).run();
            db.exec('ROLLBACK TO crud_trial');
            db.exec('RELEASE crud_trial');
            return { table, kind, sql, targetPk: String(pkValue) };
          } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
          }
        }
      }
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        `Could not generate a valid random UPDATE for ${table}: ${lastError?.message ?? 'unknown error'}`,
      );
    }

    // kind === 'delete': try random rows until one has no blocking children.
    const pkValues = (
      db.prepare(`SELECT ${quoteIdent(pkCol!.name)} AS v FROM ${quoted} ORDER BY RANDOM() LIMIT 40`).all() as Array<{
        v: unknown;
      }>
    ).map((r) => r.v);
    let lastError: Error | null = null;
    for (const pkValue of pkValues) {
      const sql = `DELETE FROM ${table}\nWHERE ${pkCol!.name} = ${sqlLiteral(pkValue, pkCol!.type)};`;
      try {
        db.prepare(sql.replace(/;$/, '')).run();
        db.exec('ROLLBACK TO crud_trial');
        db.exec('RELEASE crud_trial');
        return { table, kind, sql, targetPk: String(pkValue) };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw new AppError(
      422,
      'VALIDATION_ERROR',
      `No deletable row found in ${table} because every row is referenced by other data`,
    );
  } finally {
    // Guarantee the savepoint is always released even on early returns above.
    try {
      db.exec('RELEASE crud_trial');
    } catch {
      /* already released */
    }
  }
}

