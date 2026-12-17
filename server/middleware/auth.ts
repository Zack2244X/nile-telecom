import { Request, Response, NextFunction } from 'express';
import { AuthRole, AuthUserType, verifyAccessToken } from '../services/auth.service.js';
import { writeAuditLog } from '../services/audit.service.js';
import { AppError } from '../utils/errors.js';

export interface AuthContext {
  userId: number;
  userType: AuthUserType;
  role: AuthRole;
  email: string;
  fullName: string;
  sid: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
  }

  const token = header.slice('Bearer '.length).trim();
  const decoded = verifyAccessToken(token);
  if (!decoded) {
    return next(new AppError(401, 'UNAUTHENTICATED', 'Invalid authentication token'));
  }
  if ('expired' in decoded) {
    return next(new AppError(401, 'TOKEN_EXPIRED', 'Access token expired'));
  }

  req.auth = {
    userId: decoded.sub,
    userType: decoded.userType,
    role: decoded.role,
    email: decoded.email,
    fullName: decoded.fullName,
    sid: decoded.sid,
  };
  next();
}

export function requireRole(...allowedRoles: AuthRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    if (!req.auth) {
      return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    }
    if (!allowedRoles.includes(req.auth.role)) {
      try {
        writeAuditLog({
          actorType: req.auth.userType,
          actorId: req.auth.userId,
          action: 'UNAUTHORIZED_ACCESS_DENIED',
          entityType: 'ROUTE',
          entityId: req.originalUrl,
          afterSummary: { role: req.auth.role, required: allowedRoles },
          ipAddress: req.ip ?? null,
        });
      } catch {
        // audit best-effort
      }
      return next(new AppError(403, 'FORBIDDEN', 'Insufficient permissions'));
    }
    next();
  };
}
