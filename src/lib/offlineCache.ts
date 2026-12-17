export const OFFLINE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes max TTL
const PREFIX = 'nile_cache_u:';

export interface CachedEnvelope<T> {
  data: T;
  updatedAt: number;
}

export interface CacheReadResult<T> {
  data: T;
  updatedAt: number;
  expired: false;
}

export interface CacheExpiredResult {
  data: null;
  updatedAt: number;
  expired: true;
}

export function buildUserCacheKey(userId: number, key: string): string {
  return `${PREFIX}${userId}:${key}`;
}

export function writeUserOfflineCache<T>(userId: number, key: string, data: T): void {
  try {
    const payload: CachedEnvelope<T> = { data, updatedAt: Date.now() };
    localStorage.setItem(buildUserCacheKey(userId, key), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function readUserOfflineCache<T>(
  userId: number,
  key: string,
  nowMs = Date.now(),
): CacheReadResult<T> | CacheExpiredResult | null {
  try {
    const raw = localStorage.getItem(buildUserCacheKey(userId, key));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedEnvelope<T>;
    if (!parsed || typeof parsed.updatedAt !== 'number') return null;

    if (nowMs - parsed.updatedAt > OFFLINE_CACHE_TTL_MS) {
      // Drop expired value honestly while exposing last updated timestamp
      localStorage.removeItem(buildUserCacheKey(userId, key));
      return { data: null, updatedAt: parsed.updatedAt, expired: true };
    }
    return { data: parsed.data, updatedAt: parsed.updatedAt, expired: false };
  } catch {
    return null;
  }
}

/**
 * Wipe ALL per-user cached keys on logout (or specific user). Zero keys remain.
 */
export function clearUserOfflineCache(userId?: number): void {
  try {
    const matchPrefix = userId !== undefined ? `${PREFIX}${userId}:` : PREFIX;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(matchPrefix)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage access errors
  }
}
