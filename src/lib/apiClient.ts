import { clearUserOfflineCache } from './offlineCache';

export interface AuthUser {
  id: number;
  userType: 'CUSTOMER' | 'EMPLOYEE';
  role: 'CUSTOMER' | 'AGENT' | 'ADMIN' | 'OWNER';
  email: string;
  fullName: string;
}

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Strict in-memory token store ONLY (never localStorage or sessionStorage)
let inMemoryAccessToken: string | null = null;
let currentUserRef: AuthUser | null = null;
let inFlightRefresh: Promise<{ accessToken: string; user: AuthUser } | null> | null = null;
let authListeners: Array<(user: AuthUser | null) => void> = [];

const CHANNEL_NAME = 'nile_auth_sync';
const tabId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
const authChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

let pendingCrossTabWaiters: Array<(res: { accessToken: string; user: AuthUser } | null) => void> = [];
let remoteRefreshInFlight = false;

if (authChannel) {
  authChannel.onmessage = (event) => {
    const msg = event.data as
      | { type: 'REFRESH_START'; sender: string }
      | { type: 'REFRESH_DONE'; sender: string; accessToken: string | null; user: AuthUser | null }
      | { type: 'LOGOUT'; sender: string };

    if (!msg || msg.sender === tabId) return;

    if (msg.type === 'REFRESH_START') {
      remoteRefreshInFlight = true;
    } else if (msg.type === 'REFRESH_DONE') {
      remoteRefreshInFlight = false;
      inMemoryAccessToken = msg.accessToken;
      currentUserRef = msg.user;
      notifyListeners();
      const waiters = pendingCrossTabWaiters;
      pendingCrossTabWaiters = [];
      for (const resolve of waiters) {
        resolve(msg.accessToken && msg.user ? { accessToken: msg.accessToken, user: msg.user } : null);
      }
    } else if (msg.type === 'LOGOUT') {
      inMemoryAccessToken = null;
      currentUserRef = null;
      clearUserOfflineCache();
      notifyListeners();
    }
  };
}

function notifyListeners(): void {
  for (const fn of authListeners) fn(currentUserRef);
}

export function subscribeAuthChange(fn: (user: AuthUser | null) => void): () => void {
  authListeners.push(fn);
  return () => {
    authListeners = authListeners.filter((l) => l !== fn);
  };
}

export function getInMemoryUser(): AuthUser | null {
  return currentUserRef;
}

export function getInMemoryAccessToken(): string | null {
  return inMemoryAccessToken;
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function ensureCsrfToken(): Promise<string> {
  const existing = readCookie('nile_csrf');
  if (existing && existing.length >= 32) return existing;
  const res = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
  const json = await res.json();
  return json?.data?.csrfToken || readCookie('nile_csrf') || '';
}

/**
 * Single-flight refresh coordinated within the tab AND across browser tabs via BroadcastChannel.
 */
export async function performSingleFlightRefresh(): Promise<{ accessToken: string; user: AuthUser } | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  if (remoteRefreshInFlight && authChannel) {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(null), 5000);
      pendingCrossTabWaiters.push((result) => {
        clearTimeout(timeout);
        resolve(result);
      });
    });
  }

  inFlightRefresh = (async () => {
    try {
      authChannel?.postMessage({ type: 'REFRESH_START', sender: tabId });
      const csrf = await ensureCsrfToken();
      const res = await fetch('/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrf,
        },
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        currentUserRef = null;
        notifyListeners();
        authChannel?.postMessage({ type: 'REFRESH_DONE', sender: tabId, accessToken: null, user: null });
        return null;
      }
      const json = await res.json();
      const data = json.data as { accessToken: string; user: AuthUser };
      inMemoryAccessToken = data.accessToken;
      currentUserRef = data.user;
      notifyListeners();
      authChannel?.postMessage({
        type: 'REFRESH_DONE',
        sender: tabId,
        accessToken: data.accessToken,
        user: data.user,
      });
      return data;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function loginRequest(email: string, password: string): Promise<AuthUser> {
  const res = await fetch('/api/v1/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new ApiClientError(
      res.status,
      json?.error?.code ?? 'INTERNAL',
      json?.error?.message ?? 'Login failed',
      json?.error?.details,
    );
  }
  inMemoryAccessToken = json.data.accessToken;
  currentUserRef = json.data.user;
  notifyListeners();
  return json.data.user as AuthUser;
}

export interface RegisterPayload {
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
}

/** Customer self sign-up. Signs the new customer in right away. */
export async function registerRequest(payload: RegisterPayload): Promise<AuthUser> {
  const res = await fetch('/api/v1/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new ApiClientError(
      res.status,
      json?.error?.code ?? 'INTERNAL',
      json?.error?.message ?? 'Registration failed',
      json?.error?.details,
    );
  }
  inMemoryAccessToken = json.data.accessToken;
  currentUserRef = json.data.user;
  notifyListeners();
  return json.data.user as AuthUser;
}

export async function logoutRequest(): Promise<void> {
  const userIdToClear = currentUserRef?.id;
  try {
    const csrf = await ensureCsrfToken();
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
    });
  } finally {
    inMemoryAccessToken = null;
    currentUserRef = null;
    clearUserOfflineCache(userIdToClear);
    clearUserOfflineCache(); // ensure complete zero-key wipe
    notifyListeners();
    authChannel?.postMessage({ type: 'LOGOUT', sender: tabId });
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  isFinancialMutation?: boolean;
}

export async function apiRequest<T>(path: string, opts: RequestOptions = {}): Promise<{ data: T; meta?: Record<string, unknown> }> {
  const method = opts.method ?? 'GET';

  if (opts.isFinancialMutation && typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new ApiClientError(
      0,
      'OFFLINE_BLOCKED',
      'Financial operations are disabled while offline.',
    );
  }

  const runFetch = async (token: string | null) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    return fetch(path, {
      method,
      credentials: 'include',
      headers,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
  };

  let res = await runFetch(inMemoryAccessToken);
  let json = await res.json().catch(() => null);

  // Single-flight silent token refresh on TOKEN_EXPIRED
  if (res.status === 401 && json?.error?.code === 'TOKEN_EXPIRED') {
    const refreshed = await performSingleFlightRefresh();
    if (refreshed) {
      res = await runFetch(refreshed.accessToken);
      json = await res.json().catch(() => null);
    }
  }

  if (!res.ok || !json?.success) {
    throw new ApiClientError(
      res.status,
      json?.error?.code ?? 'INTERNAL',
      json?.error?.message ?? 'Request failed',
      json?.error?.details,
    );
  }

  return { data: json.data as T, meta: json.meta };
}
