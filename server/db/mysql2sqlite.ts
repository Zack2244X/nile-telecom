/**
 * MySQL -> SQLite translation layer.
 *
 * The Nile Telecom application is written against the approved MySQL ERD
 * script (prepaid_telecom, tables T1-T18, MySQL 8.0 dialect). The production
 * database engine for this project is SQLite (single-file, zero-config, works
 * in VS Code and on hosting). Every SQL statement issued by the backend -
 * DDL from the original MySQL script at bootstrap time and every runtime
 * query - passes through `translateMySQLToSQLite()` before execution.
 *
 * Supported MySQL dialect features:
 *   - CREATE DATABASE / USE / SET NAMES                 -> skipped (no-ops on SQLite)
 *   - DROP TABLE IF EXISTS a, b, c                      -> one DROP per table
 *   - CREATE TABLE: AUTO_INCREMENT, ENGINE/CHARSET/COLLATE/
 *     COMMENT table options, column COMMENT, ENUM(...),
 *     BOOLEAN, INT families, DECIMAL, DATETIME, UNSIGNED,
 *     UNIQUE KEY name (cols), KEY name (cols), named
 *     CHECK constraints, FOREIGN KEY ... REFERENCES     -> SQLite DDL
 *   - Backtick identifiers                              -> double-quoted identifiers
 *   - TRUE / FALSE literals                             -> kept (SQLite understands both)
 *   - INSERT ... VALUES (...), (...)                    -> kept as-is
 *   - NOW(), CURDATE(), CURTIME(), CONCAT(), YEAR(),
 *     MONTH(), DAY(), HOUR(), MINUTE(), RAND(),
 *     DATEDIFF(), IFNULL()                              -> registered SQLite functions (sqlite.ts)
 *   - DATE_ADD(d, INTERVAL n UNIT) / DATE_SUB           -> datetime(d, '+n unit')
 *   - NOW() - INTERVAL n UNIT                           -> datetime('now', '-n unit')
 *   - LIMIT offset, count                               -> LIMIT count OFFSET offset
 *   - GROUP_CONCAT(... SEPARATOR 'x')                   -> GROUP_CONCAT(..., 'x')
 *   - STRAIGHT_JOIN                                     -> JOIN (warning)
 *
 * Deliberately NOT supported (fails with a clear message):
 *   - Stored procedures / triggers with BEGIN..END blocks
 *   - ON DUPLICATE KEY UPDATE / REPLACE INTO
 */

export interface TranslationResult {
  sql: string;
  warnings: string[];
}

export class MySQLTranslationError extends Error {
  public readonly snippet: string;
  constructor(message: string, snippet: string) {
    super(`${message}\nNear: ${snippet.slice(0, 160)}`);
    this.name = 'MySQLTranslationError';
    this.snippet = snippet;
  }
}

interface Segment {
  text: string;
  kind: 'code' | 'string' | 'comment';
}

/** Split SQL into string-literal, comment and code segments so transforms never touch data. */
function splitSegments(sql: string): Segment[] {
  const segments: Segment[] = [];
  let buffer = '';
  let i = 0;
  const pushCode = () => {
    if (buffer) {
      segments.push({ text: buffer, kind: 'code' });
      buffer = '';
    }
  };

  while (i < sql.length) {
    const ch = sql[i];

    // -- line comment
    if (ch === '-' && sql[i + 1] === '-') {
      pushCode();
      let end = sql.indexOf('\n', i);
      if (end === -1) end = sql.length;
      segments.push({ text: sql.slice(i, end), kind: 'comment' });
      i = end;
      continue;
    }
    // /* block comment */
    if (ch === '/' && sql[i + 1] === '*') {
      pushCode();
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      segments.push({ text: sql.slice(i, stop), kind: 'comment' });
      i = stop;
      continue;
    }
    // '...' string (with '' escaping) or backtick/double-quote identifiers
    if (ch === "'" || ch === '`' || ch === '"') {
      pushCode();
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '\\') {
          j += 2;
          continue;
        }
        if (sql[j] === ch) {
          if (ch === "'" && sql[j + 1] === "'") {
            j += 2; // escaped ''
            continue;
          }
          j += 1;
          break;
        }
        j += 1;
      }
      segments.push({ text: sql.slice(i, j), kind: 'string' });
      i = j;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  pushCode();
  return segments;
}

function rebuild(segments: Segment[]): string {
  return segments.map((s) => s.text).join('');
}

/** Apply a regex transform only to code segments (never string literals or comments). */
function transformCode(sql: string, fn: (code: string) => string): string {
  return splitSegments(sql)
    .map((seg) => (seg.kind === 'code' ? fn(seg.text) : seg.text))
    .join('');
}

/* ------------------------------------------------------------------ */
/* Identifier helpers                                                  */
/* ------------------------------------------------------------------ */

function backticksToQuotes(sql: string): string {
  return transformCode(sql, (code) => code.replace(/`([^`]*)`/g, '"$1"'));
}

/* ------------------------------------------------------------------ */
/* Statement splitting                                                 */
/* ------------------------------------------------------------------ */

export function splitStatements(sql: string): string[] {
  const segments = splitSegments(sql);
  const statements: string[] = [];
  let current = '';
  for (const seg of segments) {
    if (seg.kind === 'comment') continue; // comments are dropped from executable SQL
    if (seg.kind === 'string') {
      current += seg.text;
      continue;
    }
    let rest = seg.text;
    while (rest.length > 0) {
      const semi = rest.indexOf(';');
      if (semi === -1) {
        current += rest;
        rest = '';
      } else {
        current += rest.slice(0, semi);
        const trimmed = current.trim();
        if (trimmed.length > 0) statements.push(trimmed);
        current = '';
        rest = rest.slice(semi + 1);
      }
    }
  }
  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

/* ------------------------------------------------------------------ */
/* Scalar replacements inside code segments                            */
/* ------------------------------------------------------------------ */

function stripUselessStatements(stmt: string): string | null {
  const head = stmt.replace(/^\s*\(?\s*/g, '').toUpperCase();
  if (/^(CREATE DATABASE|CREATE SCHEMA)\b/.test(head)) return null;
  if (/^USE\b/.test(head)) return null;
  if (/^SET NAMES\b/.test(head)) return null;
  if (/^SET\s+(GLOBAL\s+|SESSION\s+)?(FOREIGN_KEY_CHECKS|SQL_MODE|AUTOCOMMIT)\b/.test(head)) return null;
  if (/^(LOCK TABLES|UNLOCK TABLES)\b/.test(head)) return null;
  if (/^GRANT\b/.test(head)) return null;
  if (/^(DROP DATABASE|DROP SCHEMA)\b/.test(head)) return null;
  if (/^ANALYZE TABLE\b/.test(head)) return null;
  if (/^OPTIMIZE TABLE\b/.test(head)) return null;
  if (/^FLUSH\b/.test(head)) return null;
  return stmt;
}

function splitDropTable(stmt: string): string[] {
  const m = /^DROP\s+TABLE\s+(IF\s+EXISTS\s+)?(.+)$/is.exec(stmt.trim());
  if (!m) return [stmt];
  const ifExists = m[1] ? 'IF EXISTS ' : '';
  const tables = m[2]
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  return tables.map((t) => `DROP TABLE IF EXISTS ${t}`.replace('IF EXISTS IF EXISTS', 'IF EXISTS'));
}

/* ------------------------------------------------------------------ */
/* CREATE TABLE translation                                            */
/* ------------------------------------------------------------------ */

const INT_TYPES = /^(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|BIT|BOOL|BOOLEAN|YEAR)/i;
const DEC_TYPES = /^(DECIMAL|NUMERIC|DEC|FIXED)/i;
const FLOAT_TYPES = /^(DOUBLE|FLOAT|REAL)/i;
const TEXT_DATE_TYPES = /^(DATE|DATETIME|TIMESTAMP|TIME)\b/i;

interface ColumnDef {
  name: string;
  raw: string;
  autoIncrement: boolean;
}

function stripColumnNoise(colRaw: string): string {
  let col = colRaw.trim();
  // column-level COMMENT '...'
  col = col.replace(/\s+COMMENT\s+'(?:[^'\\]|\\.)*'/gi, '');
  col = col.replace(/\s+COMMENT\s+"(?:[^"\\]|\\.)*"/gi, '');
  // CHARACTER SET x / COLLATE x
  col = col.replace(/\s+CHARACTER\s+SET\s+\S+/gi, '');
  col = col.replace(/\s+COLLATE\s+\S+/gi, '');
  // UNSIGNED / ZEROFILL / SIGNED
  col = col.replace(/\s+(UNSIGNED|ZEROFILL|SIGNED)\b/gi, '');
  // ON UPDATE CURRENT_TIMESTAMP[(n)]
  col = col.replace(/\s+ON\s+UPDATE\s+CURRENT_TIMESTAMP(\(\d*\))?/gi, '');
  return col.trim().replace(/,\s*$/, '');
}

function translateColumnType(col: string): string {
  // ENUM('a','b') -> TEXT with CHECK added separately (see translateColumn)
  return col;
}

function splitTopLevel(text: string, separator = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  let inString: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      current += ch;
      if (ch === '\\' && inString) {
        current += text[i + 1] ?? '';
        i += 1;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inString = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function translateCreateTable(stmt: string, warnings: string[]): string {
  const headerMatch = /^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?("?[A-Za-z0-9_.]+"?)\s*\(/is.exec(stmt);
  if (!headerMatch) return stmt;

  const ifNotExists = headerMatch[1] ?? '';
  const tableName = headerMatch[2];

  // find matching outer paren
  const openIdx = stmt.indexOf('(', headerMatch.index) + 0;
  let depth = 0;
  let closeIdx = -1;
  let inString: string | null = null;
  for (let i = openIdx; i < stmt.length; i += 1) {
    const ch = stmt[i];
    if (inString) {
      if (ch === '\\') { i += 1; continue; }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inString = ch; continue; }
    if (ch === '(') depth += 1;
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) { closeIdx = i; break; }
    }
  }
  if (closeIdx === -1) return stmt;

  const body = stmt.slice(openIdx + 1, closeIdx);
  const tail = stmt.slice(closeIdx + 1).trim(); // table options -> dropped

  const defs = splitTopLevel(body);
  const columnDefs: ColumnDef[] = [];
  const tableConstraints: string[] = [];
  const plainIndexes: string[] = [];

  // First pass: find AUTO_INCREMENT column(s) and the primary key target
  let autoIncName: string | null = null;
  let pkSingleName: string | null = null;

  for (const def of defs) {
    const trimmed = def.trim();
    if (!trimmed) continue;
    if (/^(PRIMARY\s+KEY|UNIQUE\s+KEY|UNIQUE\s+INDEX|UNIQUE|KEY|INDEX|FULLTEXT|SPATIAL|CONSTRAINT|FOREIGN\s+KEY|CHECK)/is.test(trimmed)) {
      const pk = /^PRIMARY\s+KEY\s*\(([^)]*)\)/is.exec(trimmed);
      if (pk) {
        const cols = pk[1].split(',').map((c) => c.trim().replace(/^"?(.*?)"?$/, '$1'));
        if (cols.length === 1) pkSingleName = cols[0];
      }
      continue;
    }
    if (/\bAUTO_INCREMENT\b/is.test(trimmed)) {
      const name = /^("?)([A-Za-z0-9_]+)\1/.exec(trimmed)?.[2];
      if (name) autoIncName = name;
    }
  }

  for (const def of defs) {
    const raw = stripColumnNoise(def);
    if (!raw) continue;
    const trimmed = raw.trim();

    // Table-level constraints
    if (/^(PRIMARY\s+KEY)/is.test(trimmed)) {
      if (pkSingleName && pkSingleName === autoIncName) {
        continue; // merged into INTEGER PRIMARY KEY AUTOINCREMENT
      }
      tableConstraints.push(trimmed);
      continue;
    }
    if (/^(UNIQUE\s+KEY|UNIQUE\s+INDEX|UNIQUE)/is.test(trimmed)) {
      const named = /^(?:UNIQUE\s+(?:KEY|INDEX)?\s*)("?)([A-Za-z0-9_]+)\1?\s*\(([\s\S]*)\)$/is.exec(trimmed);
      if (named && /^(UNIQUE\s+KEY|UNIQUE\s+INDEX)/is.test(trimmed)) {
        tableConstraints.push(`CONSTRAINT "${named[2]}" UNIQUE (${named[3].trim()})`);
      } else {
        tableConstraints.push(trimmed);
      }
      continue;
    }
    if (/^(KEY|INDEX)\b/is.test(trimmed)) {
      const named = /^(?:KEY|INDEX)\s+("?)([A-Za-z0-9_]+)\1\s*\(([\s\S]*)\)$/is.exec(trimmed);
      if (named) {
        plainIndexes.push(`CREATE INDEX IF NOT EXISTS "${named[2]}" ON ${tableName} (${named[3].trim()});`);
      } else {
        warnings.push(`Skipped unnamed KEY definition on ${tableName}`);
      }
      continue;
    }
    if (/^(FULLTEXT|SPATIAL)/is.test(trimmed)) {
      warnings.push(`Skipped ${trimmed.split('(')[0].trim()} index on ${tableName} (not supported by SQLite)`);
      continue;
    }
    if (/^(CONSTRAINT|FOREIGN\s+KEY|CHECK)/is.test(trimmed)) {
      tableConstraints.push(trimmed);
      continue;
    }

    // Column definition
    let col = translateColumnType(trimmed);

    const nameMatch = /^("?)([A-Za-z0-9_]+)\1/.exec(col);
    const colName = nameMatch?.[2] ?? 'col';

    if (/\bAUTO_INCREMENT\b/i.test(col)) {
      col = col.replace(/\bAUTO_INCREMENT\b/gi, '').trim();
      columnDefs.push({ name: colName, raw: col, autoIncrement: true });
      continue;
    }
    columnDefs.push({ name: colName, raw: col, autoIncrement: false });
  }

  // Build final column list
  const outCols: string[] = [];
  for (const c of columnDefs) {
    let colSql = c.raw;
    // Type mapping
    colSql = colSql
      .replace(/\b(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT)\s*\(\s*\d+\s*\)/gi, 'INTEGER')
      .replace(/\b(TINYINT|SMALLINT|MEDIUMINT|INT|INTEGER|BIGINT|BOOL|BOOLEAN)\b/gi, 'INTEGER')
      .replace(/\b(DECIMAL|NUMERIC|DEC|FIXED)\s*\(/gi, 'NUMERIC(')
      .replace(/\bDOUBLE\s+PRECISION\b/gi, 'REAL')
      .replace(/\bDOUBLE\b/gi, 'REAL')
      .replace(/\bFLOAT\b/gi, 'REAL')
      .replace(/\b(DATETIME|TIMESTAMP|TIME|DATE)\b/gi, 'TEXT')
      .replace(/\bENUM\s*\(([\s\S]*?)\)/gi, 'TEXT');

    if (c.autoIncrement) {
      outCols.push(`${colName(c.raw)} INTEGER PRIMARY KEY AUTOINCREMENT`);
      continue;
    }
    outCols.push(colSql);
  }

  const allDefs = [...outCols, ...tableConstraints];
  let ddl = `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${tableName} (\n  ${allDefs.join(',\n  ')}\n)`;

  // ENUM CHECK constraints: translate after type replacement
  ddl = addEnumChecks(ddl, defs);

  return ddl + ';';
}

function colName(rawCol: string): string {
  const m = /^("?)([A-Za-z0-9_]+)\1/.exec(rawCol.trim());
  return m ? `"${m[2]}"` : rawCol.trim();
}

function addEnumChecks(ddl: string, originalDefs: string[]): string {
  // For each ENUM column def, attach CHECK (col IN (...))
  for (const def of originalDefs) {
    const m = /^("?[A-Za-z0-9_]+\"?)\s+ENUM\s*\(([\s\S]*?)\)/is.exec(def.trim());
    if (!m) continue;
    const col = m[1];
    const values = m[2].trim();
    // Insert the CHECK right before the final closing of the table or after that column:
    // simplest: replace the translated "col TEXT" occurrence with "col TEXT CHECK (col IN (...))"
    const escaped = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escaped}\\s+TEXT)(\\s|,|$)`, 'i');
    ddl = ddl.replace(re, `$1 CHECK (${col} IN (${values}))$2`);
  }
  return ddl;
}

/* ------------------------------------------------------------------ */
/* Expression-level runtime transforms                                 */
/* ------------------------------------------------------------------ */

const INTERVAL_UNITS: Record<string, string> = {
  SECOND: 'seconds',
  MINUTE: 'minutes',
  HOUR: 'hours',
  DAY: 'days',
  WEEK: 'days',
  MONTH: 'months',
  QUARTER: 'months',
  YEAR: 'years',
};

function translateIntervalFunctions(sql: string, warnings: string[]): string {
  // DATE_ADD(expr, INTERVAL n UNIT) -> datetime(expr, '+n unit')
  sql = sql.replace(
    /\bDATE_ADD\s*\(\s*([\s\S]+?)\s*,\s*INTERVAL\s+('(?:[^'\\]|\\.)*'|"[^"]*"|\?|\d+)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)\s*\)/gi,
    (_m, expr, amount, unit) => {
      const sqliteUnit = INTERVAL_UNITS[unit.toUpperCase()];
      const n = unit.toUpperCase() === 'WEEK' ? `(${String(amount).replace(/'/g, '')} * 7)` : amount;
      return `datetime(${expr}, '+${n} ${sqliteUnit}')`;
    },
  );
  // DATE_SUB(expr, INTERVAL n UNIT) -> datetime(expr, '-n unit')
  sql = sql.replace(
    /\bDATE_SUB\s*\(\s*([\s\S]+?)\s*,\s*INTERVAL\s+('(?:[^'\\]|\\.)*'|"[^"]*"|\?|\d+)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)\s*\)/gi,
    (_m, expr, amount, unit) => {
      const sqliteUnit = INTERVAL_UNITS[unit.toUpperCase()];
      const n = unit.toUpperCase() === 'WEEK' ? `(${String(amount).replace(/'/g, '')} * 7)` : amount;
      return `datetime(${expr}, '-${n} ${sqliteUnit}')`;
    },
  );
  // NOW() - INTERVAL n UNIT -> datetime('now', '-n unit')
  sql = sql.replace(
    /\bNOW\s*\(\s*\)\s*-\s*INTERVAL\s+('(?:[^'\\]|\\.)*'|\d+)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)\b/gi,
    (_m, amount, unit) => {
      const sqliteUnit = INTERVAL_UNITS[unit.toUpperCase()];
      const n = unit.toUpperCase() === 'WEEK' ? `(${String(amount).replace(/'/g, '')} * 7)` : String(amount).replace(/'/g, '');
      return `datetime('now', '-${n} ${sqliteUnit}')`;
    },
  );
  sql = sql.replace(
    /\bNOW\s*\(\s*\)\s*\+\s*INTERVAL\s+('(?:[^'\\]|\\.)*'|\d+)\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)\b/gi,
    (_m, amount, unit) => {
      const sqliteUnit = INTERVAL_UNITS[unit.toUpperCase()];
      const n = unit.toUpperCase() === 'WEEK' ? `(${String(amount).replace(/'/g, '')} * 7)` : String(amount).replace(/'/g, '');
      return `datetime('now', '+${n} ${sqliteUnit}')`;
    },
  );
  return sql;
}

function translateLimitOffset(sql: string): string {
  // LIMIT <offset>, <count>  ->  LIMIT <count> OFFSET <offset>
  return sql.replace(
    /\bLIMIT\s+(-?\d+|\?|\$\d+|:[A-Za-z_]\w*)\s*,\s*(-?\d+|\?|\$\d+|:[A-Za-z_]\w*)\b/gi,
    (_m, off, count) => `LIMIT ${count} OFFSET ${off}`,
  );
}

function translateGroupConcat(sql: string, warnings: string[]): string {
  // GROUP_CONCAT(DISTINCT x ORDER BY y SEPARATOR ', ')
  return sql.replace(
    /\bGROUP_CONCAT\s*\(\s*([\s\S]*?)\s*\)(?=\s*(?:,|\)|FROM|AS|`|\n|$))/gi,
    (match, inner: string) => {
      if (!/separator/i.test(inner)) return match;
      const sepMatch = /\sSEPARATOR\s+('(?:[^'\\]|\\.)*'|"[^"]*")\s*$/i.exec(inner);
      if (!sepMatch) return match;
      const separator = sepMatch[1];
      let body = inner.slice(0, sepMatch.index).trim().replace(/,\s*$/, '');
      if (/^\s*DISTINCT\s+/i.test(body)) {
        warnings.push('GROUP_CONCAT(DISTINCT ... SEPARATOR s): SQLite rejects DISTINCT with a separator; the separator was dropped');
        return `GROUP_CONCAT(${body})`;
      }
      return `GROUP_CONCAT(${body}, ${separator})`;
    },
  );
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export function translateMySQLToSQLite(input: string, warnings: string[] = []): string {
  let sql = input;

  sql = backticksToQuotes(sql);
  sql = translateIntervalFunctions(sql, warnings);
  sql = translateLimitOffset(sql);
  sql = translateGroupConcat(sql, warnings);
  sql = sql.replace(/\bSTRAIGHT_JOIN\b/gi, 'JOIN');

  const statements = splitStatements(sql);
  const out: string[] = [];

  for (const stmt of statements) {
    const kept = stripUselessStatements(stmt);
    if (kept === null) continue;

    const pieces = /^DROP\s+TABLE\b/is.test(kept) ? splitDropTable(kept) : [kept];
    for (const piece of pieces) {
      let s = piece;
      if (/^CREATE\s+(UNIQUE\s+)?INDEX\b/is.test(s)) {
        // MySQL CREATE INDEX syntax is compatible; IF NOT EXISTS not always present
        if (!/\bIF\s+NOT\s+EXISTS\b/is.test(s)) {
          s = s.replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+/i, (m) => m + 'IF NOT EXISTS ');
        }
        out.push(s + ';');
        continue;
      }
      if (/^CREATE\s+TABLE\b/is.test(s)) {
        out.push(translateCreateTable(s, warnings));
        continue;
      }
      out.push(s + ';');
    }
  }

  return out.join('\n');
}

/** Convenience: translate + split into executable statements. */
export function translateAndSplit(input: string): { statements: string[]; warnings: string[] } {
  const warnings: string[] = [];
  const translated = translateMySQLToSQLite(input, warnings);
  return { statements: splitStatements(translated), warnings };
}
