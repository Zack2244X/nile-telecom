import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import argon2 from 'argon2';
import { query, queryOne, execute, withTransaction, isoDateTime, dbDateToJs } from '../db/sqlite.js';
import { AppError } from '../utils/errors.js';
import { writeAuditLog } from './audit.service.js';

// JWT secrets: prefer env vars; otherwise generate once and persist next to the
// database so sessions survive server restarts (important for the preview host).
function persistedSecret(name: string): string {
  const envValue = process.env[name];
  if (envValue) return envValue;
  const secretFile = process.env.JWT_SECRETS_FILE
    ? path.resolve(process.env.JWT_SECRETS_FILE)
    : path.resolve(process.cwd(), 'server/db/.jwt-secrets.json');
  try {
    let store: Record<string, string> = {};
    if (fs.existsSync(secretFile)) store = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
    if (!store[name]) {
      store[name] = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, JSON.stringify(store, null, 2), { mode: 0o600 });
    }
    return store[name];
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const ACCESS_SECRET = persistedSecret('JWT_ACCESS_SECRET');
const REFRESH_SECRET = persistedSecret('JWT_REFRESH_SECRET');

export const ACCESS_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const MAX_ACTIVE_SESSIONS = 5;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 2 * 60 * 1000; // 2 minutes temporary lock to prevent third-party DoS

export type AuthUserType = 'CUSTOMER' | 'EMPLOYEE';
export type AuthRole = 'CUSTOMER' | 'AGENT' | 'ADMIN' | 'OWNER';

export interface AccessTokenPayload {
  sub: number;
  userType: AuthUserType;
  role: AuthRole;
  email: string;
  fullName: string;
  sid: string;
  type: 'access';
  iat: number;
  exp: number;
}

export interface RefreshTokenPayload {
  sub: number;
  userType: AuthUserType;
  role: AuthRole;
  sid: string;
  familyId: string;
  jti: string;
  type: 'refresh';
  iat: number;
  exp: number;
}

export interface StoredSession {
  id: string;
  familyId: string;
  tokenHash: string;
  prevTokenHashes: string[];
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string;
  revoked: boolean;
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function signJwt(payload: Record<string, unknown>, secret: string, ttlSeconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

function verifyJwt<T extends { exp: number }>(token: string, secret: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest(),
  );
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as T;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function verifyAccessToken(token: string): AccessTokenPayload | { expired: true } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', ACCESS_SECRET).update(`${header}.${body}`).digest(),
  );
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as AccessTokenPayload;
    if (parsed.type !== 'access') return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return { expired: true };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseSessions(raw: string): StoredSession[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function pruneAndCapSessions(sessions: StoredSession[], now: Date): {
  kept: StoredSession[];
  evictedIds: string[];
} {
  // Keep valid unexpired sessions; keep revoked chains for 7 days for reuse detection
  const sevenDaysAgo = now.getTime() - REFRESH_TTL_SECONDS * 1000;
  const cleaned = sessions.filter((s) => new Date(s.expiresAt).getTime() > sevenDaysAgo);
  const active = cleaned
    .filter((s) => !s.revoked && new Date(s.expiresAt).getTime() > now.getTime())
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const evictedIds: string[] = [];
  while (active.length > MAX_ACTIVE_SESSIONS) {
    const oldest = active.shift()!;
    oldest.revoked = true;
    evictedIds.push(oldest.id);
  }
  return { kept: cleaned, evictedIds };
}

export interface AuthAccountRow {
  Account_ID: number;
  Account_Type: 'CUSTOMER' | 'EMPLOYEE';
  Customer_ID: number | null;
  Employee_ID: number | null;
  Email: string;
  Password_Hash: string;
  Failed_Login_Attempts: number;
  Locked_Until: string | null;
  Sessions_Json: string;
  Person_Name: string;
  Person_Status: string;
  Job_Role: string | null;
}

const ACCOUNT_SELECT = `
  SELECT a.Account_ID, a.Account_Type, a.Customer_ID, a.Employee_ID, a.Email,
         a.Password_Hash, a.Failed_Login_Attempts, a.Locked_Until, a.Sessions_Json,
         COALESCE(c.Full_Name, e.Full_Name) AS Person_Name,
         COALESCE(c.Customer_Status, e.Employee_Status) AS Person_Status,
         e.Job_Role
  FROM APP_ACCOUNTS a
  LEFT JOIN CUSTOMERS c ON c.Customer_ID = a.Customer_ID
  LEFT JOIN EMPLOYEES e ON e.Employee_ID = a.Employee_ID
`;

function findAccountByEmail(email: string): AuthAccountRow | null {
  return queryOne<AuthAccountRow>(`${ACCOUNT_SELECT} WHERE LOWER(a.Email) = ?`, [email.toLowerCase()]);
}

function findAccountById(accountType: AuthUserType, id: number): AuthAccountRow | null {
  return queryOne<AuthAccountRow>(
    `${ACCOUNT_SELECT} WHERE a.Account_Type = ? AND ${accountType === 'EMPLOYEE' ? 'a.Employee_ID' : 'a.Customer_ID'} = ?`,
    [accountType, id],
  );
}

function roleOf(account: AuthAccountRow): AuthRole {
  if (account.Account_Type === 'CUSTOMER') return 'CUSTOMER';
  if (account.Job_Role === 'Owner') return 'OWNER';
  return account.Job_Role === 'Branch Manager' ? 'ADMIN' : 'AGENT';
}

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  user: {
    id: number;
    userType: AuthUserType;
    role: AuthRole;
    email: string;
    fullName: string;
  };
}

export async function loginWithPassword(
  email: string,
  password: string,
  ipAddress: string | null,
): Promise<LoginResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const now = new Date();

  const account = findAccountByEmail(normalizedEmail);
  if (!account) {
    throw new AppError(401, 'UNAUTHENTICATED', 'البريد الإلكتروني أو كلمة المرور غير صحيحة');
  }

  const userType: AuthUserType = account.Account_Type;
  const userId = (userType === 'EMPLOYEE' ? account.Employee_ID : account.Customer_ID)!;
  const role = roleOf(account);
  const fullName = account.Person_Name;

  if (account.Person_Status !== 'Active') {
    throw new AppError(403, 'FORBIDDEN', 'الحساب غير نشط حالياً');
  }

  const lockedUntil = account.Locked_Until ? dbDateToJs(account.Locked_Until) : null;
  if (lockedUntil && lockedUntil.getTime() > now.getTime()) {
    const retryAfter = Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000);
    writeAuditLog({
      actorType: userType,
      actorId: userId,
      action: 'LOGIN_LOCKED_REJECTED',
      entityType: userType,
      entityId: userId,
      ipAddress,
    });
    throw new AppError(429, 'RATE_LIMITED', 'تم تقييد محاولات الدخول مؤقتاً، يرجى المحاولة لاحقاً', undefined, retryAfter);
  }

  const valid = await argon2.verify(account.Password_Hash, password);
  if (!valid) {
    const nextFailed = account.Failed_Login_Attempts + 1;
    const shouldLock = nextFailed >= MAX_FAILED_ATTEMPTS;
    const lockUntilDate = shouldLock ? new Date(now.getTime() + LOCK_DURATION_MS) : null;

    execute(
      'UPDATE APP_ACCOUNTS SET Failed_Login_Attempts = ?, Locked_Until = ? WHERE Account_ID = ?',
      [shouldLock ? 0 : nextFailed, lockUntilDate ? toSql(lockUntilDate) : null, account.Account_ID],
    );

    writeAuditLog({
      actorType: userType,
      actorId: userId,
      action: shouldLock ? 'ACCOUNT_TEMP_LOCKED' : 'LOGIN_FAILED',
      entityType: userType,
      entityId: userId,
      afterSummary: { attempts: nextFailed, locked: shouldLock },
      ipAddress,
    });

    if (shouldLock) {
      throw new AppError(429, 'RATE_LIMITED', 'تم تقييد محاولات الدخول مؤقتاً، يرجى المحاولة لاحقاً', undefined, Math.ceil(LOCK_DURATION_MS / 1000));
    }
    throw new AppError(401, 'UNAUTHENTICATED', 'البريد الإلكتروني أو كلمة المرور غير صحيحة');
  }

  const sid = crypto.randomUUID();
  const familyId = crypto.randomUUID();
  const jti = crypto.randomUUID();

  const accessToken = signJwt(
    { sub: userId, userType, role, email: normalizedEmail, fullName, sid, type: 'access' },
    ACCESS_SECRET,
    ACCESS_TTL_SECONDS,
  );
  const refreshToken = signJwt(
    { sub: userId, userType, role, sid, familyId, jti, type: 'refresh' },
    REFRESH_SECRET,
    REFRESH_TTL_SECONDS,
  );

  const sessions = parseSessions(account.Sessions_Json);
  const newSession: StoredSession = {
    id: sid,
    familyId,
    tokenHash: hashToken(refreshToken),
    prevTokenHashes: [],
    expiresAt: new Date(now.getTime() + REFRESH_TTL_SECONDS * 1000).toISOString(),
    createdAt: now.toISOString(),
    lastUsedAt: now.toISOString(),
    revoked: false,
  };
  sessions.push(newSession);
  const { kept, evictedIds } = pruneAndCapSessions(sessions, now);

  withTransaction(() => {
    execute(
      'UPDATE APP_ACCOUNTS SET Failed_Login_Attempts = 0, Locked_Until = NULL, Sessions_Json = ? WHERE Account_ID = ?',
      [JSON.stringify(kept), account.Account_ID],
    );

    if (evictedIds.length > 0) {
      writeAuditLog({
        actorType: userType,
        actorId: userId,
        action: 'SESSION_LIMIT_EVICTED',
        entityType: userType,
        entityId: userId,
        afterSummary: { evictedSessions: evictedIds, maxSessions: MAX_ACTIVE_SESSIONS },
        ipAddress,
      });
    }

    writeAuditLog({
      actorType: userType,
      actorId: userId,
      action: 'LOGIN_SUCCESS',
      entityType: userType,
      entityId: userId,
      afterSummary: { sid },
      ipAddress,
    });
  });

  // A customer sign-in counts as an online visit to their home branch.
  if (userType === 'CUSTOMER') {
    recordCustomerVisit(userId);
  }

  return {
    accessToken,
    refreshToken,
    user: { id: userId, userType, role, email: normalizedEmail, fullName },
  };
}

function toSql(d: Date): string {
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Every customer login counts as a visit to their home branch (online
 * visit). Never fails the login: analytics are best-effort.
 */
function recordCustomerVisit(customerId: number): void {
  try {
    const home = queryOne<{ Home_Branch_ID: number | null }>(
      'SELECT Home_Branch_ID FROM CUSTOMERS WHERE Customer_ID = ?',
      [customerId],
    );
    if (home?.Home_Branch_ID) {
      execute(
        "INSERT INTO BRANCH_VISITS (Branch_ID, Customer_ID, Visit_Type, Visited_At) VALUES (?, ?, 'Online', ?)",
        [home.Home_Branch_ID, customerId, toSql(new Date())],
      );
    }
  } catch {
    // analytics are best-effort
  }
}

export interface RegisterCustomerInput {
  fullName: string;
  email: string;
  password: string;
  nationalId?: string;
  dateOfBirth?: string;
  governorate?: string;
  city?: string;
  street?: string;
  phone?: string;
  homeBranchId?: number;
  ipAddress: string | null;
}

const EGYPT_MOBILE = /^01[0125]\d{8}$/;
const NATIONAL_ID = /^\d{14}$/;

/**
 * Customer self sign-up: the customer fills their own data exactly as the
 * CUSTOMERS table stores it. Only the name, the email and the password are
 * required so the experience stays easy; everything else is optional.
 * Employee/admin accounts are NEVER created here: admin emails are generated
 * by the owner only.
 */
export async function registerCustomer(input: RegisterCustomerInput): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();

  if (input.nationalId && !NATIONAL_ID.test(input.nationalId)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'الرقم القومي يجب أن يكون 14 رقم');
  }
  if (input.phone && !EGYPT_MOBILE.test(input.phone)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'رقم الموبايل يجب أن يبدأ بـ 010 أو 011 أو 012 أو 015 ويكون 11 رقم');
  }
  if (input.homeBranchId) {
    const branch = queryOne<{ Branch_ID: number }>('SELECT Branch_ID FROM BRANCHES WHERE Branch_ID = ?', [
      input.homeBranchId,
    ]);
    if (!branch) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');
  }

  const existing = queryOne<{ Account_ID: number }>(
    'SELECT Account_ID FROM APP_ACCOUNTS WHERE LOWER(Email) = ?',
    [email],
  );
  if (existing) {
    throw new AppError(409, 'CONFLICT', 'البريد الإلكتروني مستخدم بالفعل، جرّب تسجيل الدخول');
  }

  const now = new Date();
  const passwordHash = await argon2.hash(input.password);

  const created = withTransaction(() => {
    const res = execute(
      `INSERT INTO CUSTOMERS (National_ID, Full_Name, Date_Of_Birth, Email, Street, City, Governorate,
                             Customer_Status, Registration_Date, Home_Branch_ID)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`,
      [
        input.nationalId || null,
        input.fullName.trim(),
        input.dateOfBirth || null,
        email,
        input.street || null,
        input.city || null,
        input.governorate || null,
        now.toISOString().slice(0, 10),
        input.homeBranchId ?? null,
      ],
    );
    const customerId = Number(res.lastInsertRowid);

    execute(
      `INSERT INTO APP_ACCOUNTS (Account_Type, Customer_ID, Email, Password_Hash, Failed_Login_Attempts, Locked_Until, Sessions_Json)
       VALUES ('CUSTOMER', ?, ?, ?, 0, NULL, '[]')`,
      [customerId, email, passwordHash],
    );

    if (input.phone) {
      execute('INSERT INTO CUSTOMER_CONTACT_NUMBERS (Customer_ID, Contact_Number) VALUES (?, ?)', [
        customerId,
        input.phone,
      ]);
    }

    writeAuditLog({
      actorType: 'CUSTOMER',
      actorId: customerId,
      action: 'CUSTOMER_REGISTERED',
      entityType: 'CUSTOMER',
      entityId: customerId,
      afterSummary: { email, homeBranchId: input.homeBranchId ?? null },
      ipAddress: input.ipAddress,
    });

    return { customerId };
  });

  // Auto sign-in right after the account is created for a smooth first run.
  const result = await loginWithPassword(email, input.password, input.ipAddress);
  recordCustomerVisit(created.customerId);
  return result;
}

export function rotateRefreshToken(
  incomingRefreshToken: string,
  ipAddress: string | null,
): LoginResult {
  const payload = verifyJwt<RefreshTokenPayload>(incomingRefreshToken, REFRESH_SECRET);
  if (!payload || payload.type !== 'refresh') {
    throw new AppError(401, 'UNAUTHENTICATED', 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول');
  }

  const incomingHash = hashToken(incomingRefreshToken);
  const now = new Date();

  const result = withTransaction<{ kind: 'ok'; data: LoginResult } | { kind: 'reuse'; message: string }>(() => {
    const account = findAccountById(payload.userType, payload.sub);
    if (!account || account.Person_Status !== 'Active') {
      throw new AppError(401, 'UNAUTHENTICATED', 'الجلسة غير صالحة');
    }

    const sessions = parseSessions(account.Sessions_Json);
    const session = sessions.find((s) => s.id === payload.sid);

    if (!session) {
      throw new AppError(401, 'UNAUTHENTICATED', 'الجلسة غير موجودة');
    }

    // Reuse detection: previously rotated token or revoked session
    const isReused = session.prevTokenHashes.includes(incomingHash);
    if (session.revoked || isReused || session.tokenHash !== incomingHash) {
      for (const s of sessions) {
        if (s.familyId === session.familyId || s.id === session.id) {
          s.revoked = true;
        }
      }
      execute('UPDATE APP_ACCOUNTS SET Sessions_Json = ? WHERE Account_ID = ?', [
        JSON.stringify(sessions),
        account.Account_ID,
      ]);

      writeAuditLog({
        actorType: payload.userType,
        actorId: payload.sub,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        entityType: payload.userType,
        entityId: payload.sub,
        afterSummary: { sid: session.id, familyId: session.familyId, revokedChain: true },
        ipAddress,
      });

      return { kind: 'reuse', message: 'تم اكتشاف محاولة استخدام رمز جلسة مستهلك، تم إبطال الجلسة' };
    }

    if (new Date(session.expiresAt).getTime() <= now.getTime()) {
      session.revoked = true;
      execute('UPDATE APP_ACCOUNTS SET Sessions_Json = ? WHERE Account_ID = ?', [
        JSON.stringify(sessions),
        account.Account_ID,
      ]);
      return { kind: 'reuse', message: 'انتهت صلاحية الجلسة' };
    }

    const role: AuthRole = payload.userType === 'EMPLOYEE' ? roleOf(account) : 'CUSTOMER';
    const email = account.Email;
    const fullName = account.Person_Name;

    const nextAccessToken = signJwt(
      { sub: payload.sub, userType: payload.userType, role, email, fullName, sid: session.id, type: 'access' },
      ACCESS_SECRET,
      ACCESS_TTL_SECONDS,
    );
    const nextRefreshToken = signJwt(
      {
        sub: payload.sub,
        userType: payload.userType,
        role,
        sid: session.id,
        familyId: session.familyId,
        jti: crypto.randomUUID(),
        type: 'refresh',
      },
      REFRESH_SECRET,
      Math.max(60, Math.floor((new Date(session.expiresAt).getTime() - now.getTime()) / 1000)),
    );

    session.prevTokenHashes.push(incomingHash);
    if (session.prevTokenHashes.length > 20) {
      session.prevTokenHashes = session.prevTokenHashes.slice(-20);
    }
    session.tokenHash = hashToken(nextRefreshToken);
    session.lastUsedAt = now.toISOString();

    execute('UPDATE APP_ACCOUNTS SET Sessions_Json = ? WHERE Account_ID = ?', [
      JSON.stringify(sessions),
      account.Account_ID,
    ]);

    return {
      kind: 'ok',
      data: {
        accessToken: nextAccessToken,
        refreshToken: nextRefreshToken,
        user: { id: payload.sub, userType: payload.userType, role, email, fullName },
      },
    };
  });

  if (result.kind === 'reuse') {
    throw new AppError(401, 'UNAUTHENTICATED', result.message);
  }
  return result.data;
}

export function revokeSessionByRefreshToken(
  incomingRefreshToken: string | undefined,
  ipAddress: string | null,
): void {
  if (!incomingRefreshToken) return;
  const payload = verifyJwt<RefreshTokenPayload>(incomingRefreshToken, REFRESH_SECRET);
  if (!payload) return;

  withTransaction(() => {
    const account = findAccountById(payload.userType, payload.sub);
    if (!account) return;
    const sessions = parseSessions(account.Sessions_Json);
    let changed = false;
    for (const s of sessions) {
      if (s.id === payload.sid && !s.revoked) {
        s.revoked = true;
        changed = true;
      }
    }
    if (changed) {
      execute('UPDATE APP_ACCOUNTS SET Sessions_Json = ? WHERE Account_ID = ?', [
        JSON.stringify(sessions),
        account.Account_ID,
      ]);
      writeAuditLog({
        actorType: payload.userType,
        actorId: payload.sub,
        action: 'LOGOUT',
        entityType: payload.userType,
        entityId: payload.sub,
        afterSummary: { sid: payload.sid },
        ipAddress,
      });
    }
  });
}

// isoDateTime imported for future use by route-level serializers
void isoDateTime;
