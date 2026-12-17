import { Request, Response, NextFunction } from 'express';
import { writeAuditLog } from '../services/audit.service.js';
import { AppError } from '../utils/errors.js';

interface BucketEntry {
  timestamps: number[];
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  name: string;
}) {
  const buckets = new Map<string, BucketEntry>();

  const limiter = async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const key = `${options.name}:${req.ip || 'unknown'}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const entry = buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((t) => t > cutoff);

    if (entry.timestamps.length >= options.maxRequests) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      try {
        writeAuditLog({
          actorType: 'SYSTEM',
          action: 'RATE_LIMIT_EXCEEDED',
          entityType: 'AUTH',
          afterSummary: { limiter: options.name, path: req.originalUrl },
          ipAddress: req.ip ?? null,
        });
      } catch {
        // audit best-effort
      }
      return next(
        new AppError(
          429,
          'RATE_LIMITED',
          'Too many requests, please try again later',
          undefined,
          retryAfterSeconds,
        ),
      );
    }

    entry.timestamps.push(now);
    buckets.set(key, entry);
    next();
  };

  (limiter as typeof limiter & { reset: () => void }).reset = () => buckets.clear();
  return limiter as typeof limiter & { reset: () => void };
}

export const loginRateLimiter = createRateLimiter({
  name: 'login',
  windowMs: 5 * 60 * 1000,
  maxRequests: 25,
});

export const apiRateLimiter = createRateLimiter({
  name: 'api',
  windowMs: 60 * 1000,
  maxRequests: 300,
});
