import crypto from 'node:crypto';
import { execute, getDb, nowSqlDateTime, withTransaction } from '../db/sqlite.js';
import { AppError } from '../utils/errors.js';

const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days retention

export function canonicalizeAndHash(payload: unknown): string {
  const canonical = JSON.stringify(payload, (_k, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.keys(v)
        .sort()
        .reduce<Record<string, unknown>>((acc, key) => {
          acc[key] = (v as Record<string, unknown>)[key];
          return acc;
        }, {});
    }
    return v;
  });
  return crypto.createHash('sha256').update(canonical ?? '').digest('hex');
}

export interface IdempotentResult<T> {
  statusCode: number;
  body: { success: true; data: T };
  replayed: boolean;
}

interface IdempotencyRow {
  ID: number;
  Idempotency_Key: string;
  User_Scope: string;
  Endpoint: string;
  Request_Hash: string;
  Status: 'Pending' | 'Completed' | 'Failed';
  Response_Code: number | null;
  Response_Body: string | null;
  Expires_At: string;
}

function findKey(key: string, userScope: string, endpoint: string): IdempotencyRow | null {
  return (
    getDb()
      .prepare(
        'SELECT * FROM Idempotency_Keys WHERE Idempotency_Key = ? AND User_Scope = ? AND Endpoint = ?',
      )
      .get(key, userScope, endpoint) as IdempotencyRow | undefined
  ) ?? null;
}

function sqlDateTimeToMs(value: string): number {
  return new Date(value.replace(' ', 'T') + 'Z').getTime();
}

/**
 * Idempotency wrapper executing inside the SAME SQLite transaction as the
 * financial operation (single-writer serializes concurrent duplicates).
 */
export function executeIdempotent<T>(params: {
  key: string;
  userScope: string;
  endpoint: string;
  requestPayload: unknown;
  statusCode?: number;
  isStoredResponseExpired?: (storedBody: unknown) => boolean;
  handler: () => T;
}): IdempotentResult<T> {
  const requestHash = canonicalizeAndHash(params.requestPayload);
  const now = Date.now();
  const expiresAt = new Date(now + IDEMPOTENCY_TTL_MS);
  const expiresAtSql = expiresAt.toISOString().slice(0, 19).replace('T', ' ');

  const existing = findKey(params.key, params.userScope, params.endpoint);
  if (existing) {
    const isExpired = sqlDateTimeToMs(existing.Expires_At) <= now;
    let treatAsFresh = isExpired;

    if (!isExpired && existing.Status === 'Completed' && existing.Response_Body && params.isStoredResponseExpired) {
      try {
        const parsedBody = JSON.parse(existing.Response_Body);
        treatAsFresh = params.isStoredResponseExpired(parsedBody);
      } catch {
        treatAsFresh = false;
      }
    }

    if (treatAsFresh) {
      execute('DELETE FROM Idempotency_Keys WHERE ID = ?', [existing.ID]);
    } else {
      if (existing.Request_Hash !== requestHash) {
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_MISMATCH',
          'Idempotency key reused with a different request payload',
        );
      }
      if (existing.Status === 'Pending') {
        throw new AppError(
          409,
          'REQUEST_IN_PROGRESS',
          'A request with this idempotency key is currently being processed',
        );
      }
      if (existing.Response_Body && existing.Response_Code) {
        return {
          statusCode: existing.Response_Code,
          body: JSON.parse(existing.Response_Body),
          replayed: true,
        };
      }
    }
  }

  return withTransaction(() => {
    const insideExisting = findKey(params.key, params.userScope, params.endpoint);
    if (insideExisting) {
      if (sqlDateTimeToMs(insideExisting.Expires_At) <= now) {
        execute('DELETE FROM Idempotency_Keys WHERE ID = ?', [insideExisting.ID]);
      } else {
        if (insideExisting.Request_Hash !== requestHash) {
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_MISMATCH',
            'Idempotency key reused with a different request payload',
          );
        }
        if (insideExisting.Status === 'Pending') {
          throw new AppError(
            409,
            'REQUEST_IN_PROGRESS',
            'A request with this idempotency key is currently being processed',
          );
        }
        if (insideExisting.Response_Body && insideExisting.Response_Code) {
          return {
            statusCode: insideExisting.Response_Code,
            body: JSON.parse(insideExisting.Response_Body),
            replayed: true,
          };
        }
      }
    }

    const result = execute(
      `INSERT INTO Idempotency_Keys
         (Idempotency_Key, User_Scope, Endpoint, Request_Hash, Status, Created_At, Expires_At)
       VALUES (?, ?, ?, ?, 'Pending', ?, ?)`,
      [params.key, params.userScope, params.endpoint, requestHash, nowSqlDateTime(), expiresAtSql],
    );
    const recordId = Number(result.lastInsertRowid);

    const data = params.handler();
    const statusCode = params.statusCode ?? 200;
    const responseBodyObj = { success: true as const, data };

    execute(
      'UPDATE Idempotency_Keys SET Status = ?, Response_Code = ?, Response_Body = ? WHERE ID = ?',
      ['Completed', statusCode, JSON.stringify(responseBodyObj), recordId],
    );

    return { statusCode, body: responseBodyObj, replayed: false };
  });
}

export function purgeExpiredIdempotencyKeys(): number {
  const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS).toISOString().slice(0, 19).replace('T', ' ');
  const res = execute('DELETE FROM Idempotency_Keys WHERE Expires_At <= ?', [cutoff]);
  return res.changes;
}
