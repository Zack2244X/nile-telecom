import crypto from 'node:crypto';
import { Request, Response, NextFunction } from 'express';
import { writeAuditLog } from '../services/audit.service.js';
import { AppError } from '../utils/errors.js';

export const CSRF_COOKIE_NAME = 'nile_csrf';

export function issueCsrfCookie(req: Request, res: Response): string {
  const existing = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const token = existing && existing.length >= 32 ? existing : crypto.randomBytes(24).toString('hex');
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const isCrossSiteIframe = req.headers['sec-fetch-site'] === 'cross-site';
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false, // readable by JS for Double Submit header
    secure: isHttps,
    sameSite: isCrossSiteIframe && isHttps ? 'none' : 'strict',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export async function requireCsrf(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const cookieToken = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const headerToken = req.headers['x-csrf-token'] as string | undefined;

  // Verify Origin/Referer matches Host when Origin header is present
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost !== host) {
        try {
          writeAuditLog({
            actorType: 'SYSTEM',
            action: 'CSRF_VALIDATION_FAILED',
            entityType: 'AUTH',
            afterSummary: { reason: 'origin_mismatch', path: req.originalUrl },
            ipAddress: req.ip ?? null,
          });
        } catch {
          // audit best-effort
        }
        return next(new AppError(403, 'FORBIDDEN', 'CSRF origin check failed'));
      }
    } catch {
      return next(new AppError(403, 'FORBIDDEN', 'Invalid origin header'));
    }
  }

  if (!cookieToken || !headerToken || cookieToken.length !== headerToken.length) {
    try {
      writeAuditLog({
        actorType: 'SYSTEM',
        action: 'CSRF_VALIDATION_FAILED',
        entityType: 'AUTH',
        afterSummary: { reason: 'missing_or_length_mismatch', path: req.originalUrl },
        ipAddress: req.ip ?? null,
      });
    } catch {
      // audit best-effort
    }
    return next(new AppError(403, 'FORBIDDEN', 'CSRF token missing or invalid'));
  }

  const a = Buffer.from(cookieToken);
  const b = Buffer.from(headerToken);
  if (!crypto.timingSafeEqual(a, b)) {
    try {
      writeAuditLog({
        actorType: 'SYSTEM',
        action: 'CSRF_VALIDATION_FAILED',
        entityType: 'AUTH',
        afterSummary: { reason: 'token_mismatch', path: req.originalUrl },
        ipAddress: req.ip ?? null,
      });
    } catch {
      // audit best-effort
    }
    return next(new AppError(403, 'FORBIDDEN', 'CSRF token mismatch'));
  }

  next();
}
