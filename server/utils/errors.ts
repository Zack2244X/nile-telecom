import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export type ErrorCode =
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'ASSIGNMENT_CONFLICT'
  | 'MAX_LINES_REACHED'
  | 'IDEMPOTENCY_KEY_MISMATCH'
  | 'REQUEST_IN_PROGRESS'
  | 'PRICE_VERSION_CONFLICT'
  | 'PAYMENT_WINDOW_EXPIRED'
  | 'VALIDATION_ERROR'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly details?: unknown;
  public readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    details?: unknown,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function ok<T>(res: Response, data: T, meta?: Record<string, unknown>, statusCode = 200): Response {
  return res.status(statusCode).json({
    success: true,
    data,
    ...(meta ? { meta } : {}),
  });
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): Response {
  if (err instanceof AppError) {
    if (err.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
  }

  if (err instanceof ZodError) {
    return res.status(422).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    });
  }

  // Map SQLite unique constraint / trigger errors cleanly
  const msg = err instanceof Error ? err.message : '';
  const code = (err as { code?: string } | null)?.code;
  if (code === 'P2002') {
    const target = String((err as { meta?: { target?: unknown } })?.meta?.target ?? '');
    if (target.includes('assignment') || msg.includes('idx_number_assignments') || msg.includes('idx_sim_assignments')) {
      return res.status(409).json({
        success: false,
        error: {
          code: 'ASSIGNMENT_CONFLICT',
          message: 'Active assignment conflict detected',
        },
      });
    }
    return res.status(409).json({
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'Resource already exists',
      },
    });
  }

  if (msg.includes('B1_VIOLATION') || msg.includes('B2_VIOLATION') || msg.includes('B4_VIOLATION')) {
    return res.status(409).json({
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'Business rule invariant violation',
      },
    });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error(`[ERROR] ${req.method} ${req.originalUrl}:`, err);
  }

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL',
      message: 'An unexpected internal error occurred',
    },
  });
}
