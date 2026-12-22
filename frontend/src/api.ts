import type {
  AuthUser,
  BootstrapResponse,
  SessionSubmission,
  SessionSubmitResponse,
  AuthPairResponse,
  ElevateResponse,
  TokenKind,
} from './apps/contract';

const API_PREFIX = '/api/v1';
const AUTH_STORAGE_KEY = 'cp_auth';
const LEGACY_TOKEN_STORAGE_KEY = 'cp_token';

interface TokenStorageEntry {
  token: string;
  expiresAt?: string;
  scopes?: string[];
}

interface StoredAuth {
  full?: TokenStorageEntry;
  test?: TokenStorageEntry;
  guest?: TokenStorageEntry;
}

interface CachedAuth {
  user: AuthUser;
  auth?: {
    token_id: string;
    kind: TokenKind;
    scopes: string[];
    expires_at: string | null;
  };
}

let cachedAuth: CachedAuth | null = null;
let bootstrapPromise: Promise<BootstrapResponse> | null = null;

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = 'api_error') {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'ApiError';
  }
}

export function createClientSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function loadStoredAuth(): StoredAuth {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
    // Migrate legacy cp_token if present
    const legacy = localStorage.getItem(LEGACY_TOKEN_STORAGE_KEY);
    if (legacy) {
      const migrated: StoredAuth = { guest: { token: legacy } };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(migrated));
      localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
      return migrated;
    }
  } catch (err) {
    console.error('Failed to load stored auth', err);
  }
  return {};
}

function saveStoredAuth(auth: StoredAuth): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
}

const EXPIRY_SKEW_MS = 5_000;
function isAlive(expiresAt?: string | null): boolean {
  if (!expiresAt) return true;
  return Date.now() + EXPIRY_SKEW_MS < Date.parse(expiresAt);
}

export function hasLiveFullToken(): boolean {
  const auth = loadStoredAuth();
  return !!auth.full && isAlive(auth.full.expiresAt);
}

export function hasTestAccount(): boolean {
  const auth = loadStoredAuth();
  return (!!auth.full && isAlive(auth.full.expiresAt)) || (!!auth.test && isAlive(auth.test.expiresAt)) || !!auth.guest;
}

export function getStoredAuthKind(): TokenKind | 'none' {
  const auth = loadStoredAuth();
  if (auth.full && isAlive(auth.full.expiresAt)) return 'full';
  if (auth.test && isAlive(auth.test.expiresAt)) return 'test';
  if (auth.guest) return 'guest';
  return 'none';
}

function pickToken(required: 'any' | 'test' | 'full' | 'stats'): { token: string; kind: TokenKind } {
  const auth = loadStoredAuth();

  if (required === 'full') {
    if (auth.full && isAlive(auth.full.expiresAt)) {
      return { token: auth.full.token, kind: 'full' };
    }
    throw new ApiError('Full access token required. Please enter your password.', 403, 'full_required');
  }

  if (required === 'stats') {
    if (auth.full && isAlive(auth.full.expiresAt)) {
      return { token: auth.full.token, kind: 'full' };
    }
    if (auth.guest) {
      return { token: auth.guest.token, kind: 'guest' };
    }
    if (auth.test && isAlive(auth.test.expiresAt)) {
      throw new ApiError('Viewing stats requires full access or guest mode.', 403, 'full_required');
    }
    throw new ApiError('Authentication required.', 401, 'token_invalid');
  }

  // 'test' or 'any' (bootstrap, sessions submit)
  if (auth.test && isAlive(auth.test.expiresAt)) {
    return { token: auth.test.token, kind: 'test' };
  }
  if (auth.full && isAlive(auth.full.expiresAt)) {
    return { token: auth.full.token, kind: 'full' };
  }
  if (auth.guest) {
    return { token: auth.guest.token, kind: 'guest' };
  }
  throw new ApiError('No active authentication token found.', 401, 'token_invalid');
}

/**
 * 1 запрос при старте приложения: получает/создаёт пользователя, каталог и счетчик.
 */
export async function bootstrap(forceRefresh = false): Promise<BootstrapResponse> {
  if (bootstrapPromise && !forceRefresh) {
    return bootstrapPromise;
  }

  bootstrapPromise = (async () => {
    const authStore = loadStoredAuth();
    // Try picking any available token
    let token: string | undefined;
    if (authStore.test && isAlive(authStore.test.expiresAt)) {
      token = authStore.test.token;
    } else if (authStore.full && isAlive(authStore.full.expiresAt)) {
      token = authStore.full.token;
    } else if (authStore.guest) {
      token = authStore.guest.token;
    }

    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_PREFIX}/bootstrap`, { headers });
    if (!res.ok) {
      throw new Error(`Bootstrap failed: ${res.status} ${res.statusText}`);
    }

    const data: BootstrapResponse = await res.json();
    if (data.token_created && data.token) {
      saveStoredAuth({ guest: { token: data.token } });
    }
    cachedAuth = { user: data.user, auth: data.auth };
    return data;
  })().finally(() => {
    bootstrapPromise = null;
  });

  return bootstrapPromise;
}

async function requestWithAuth<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  requiredAuth: 'any' | 'test' | 'full' | 'stats' = 'any',
  retried = false
): Promise<T> {
  let picked: { token: string; kind: TokenKind };
  try {
    picked = pickToken(requiredAuth);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'full_required' && !retried) {
      // If full token is required but missing/expired, throw so UI can prompt elevate
      throw err;
    }
    // If no token at all, bootstrap and retry once
    await bootstrap(true);
    picked = pickToken(requiredAuth);
  }

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${picked.token}`,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${API_PREFIX}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401 && !retried) {
    const errData = await res.json().catch(() => ({}));
    const code = errData?.detail?.code || 'token_invalid';
    const kind = errData?.detail?.kind;

    if (kind === 'full' || picked.kind === 'full') {
      const store = loadStoredAuth();
      delete store.full;
      saveStoredAuth(store);
      throw new ApiError('Full session expired. Please enter your password.', 401, 'full_expired');
    }

    // Clear invalid auth and re-bootstrap
    localStorage.removeItem(AUTH_STORAGE_KEY);
    cachedAuth = null;
    await bootstrap(true);
    return requestWithAuth<T>(method, path, body, requiredAuth, true);
  }

  if (res.status === 403) {
    const errData = await res.json().catch(() => ({}));
    const code = errData?.detail?.code || 'forbidden';
    throw new ApiError(errData?.detail?.message || 'Access denied', 403, code);
  }

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    const msg = typeof errData?.detail === 'string' ? errData.detail : errData?.detail?.message || `API error ${res.status}`;
    throw new ApiError(msg, res.status, errData?.detail?.code || 'api_error');
  }

  return res.json();
}

export function apiGet<T = any>(path: string, required: 'any' | 'test' | 'full' | 'stats' = 'any'): Promise<T> {
  return requestWithAuth<T>('GET', path, undefined, required);
}

export function apiPost<T = any>(path: string, body: unknown, required: 'any' | 'test' | 'full' | 'stats' = 'any'): Promise<T> {
  return requestWithAuth<T>('POST', path, body, required);
}

export function apiPatch<T = any>(path: string, body: unknown, required: 'full' = 'full'): Promise<T> {
  return requestWithAuth<T>('PATCH', path, body, required);
}

export function apiDelete<T = any>(path: string, required: 'full' = 'full'): Promise<T> {
  return requestWithAuth<T>('DELETE', path, undefined, required);
}

export async function registerAccount(username: string, password: string, displayName?: string, label?: string): Promise<AuthPairResponse> {
  const authStore = loadStoredAuth();
  const token = authStore.guest?.token;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_PREFIX}/auth/register`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ username, password, display_name: displayName, label }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(data?.detail?.message || 'Registration failed', res.status, data?.detail?.code || 'reg_error');
  }

  const pair: AuthPairResponse = data;
  saveStoredAuth({
    full: { token: pair.tokens.full.token, expiresAt: pair.tokens.full.expires_at, scopes: pair.tokens.full.scopes },
    test: { token: pair.tokens.test.token, expiresAt: pair.tokens.test.expires_at, scopes: pair.tokens.test.scopes },
  });
  cachedAuth = { user: pair.user };
  return pair;
}

export async function loginAccount(username: string, password: string, label?: string): Promise<AuthPairResponse> {
  const res = await fetch(`${API_PREFIX}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, label }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(data?.detail?.message || 'Login failed', res.status, data?.detail?.code || 'login_error');
  }

  const pair: AuthPairResponse = data;
  saveStoredAuth({
    full: { token: pair.tokens.full.token, expiresAt: pair.tokens.full.expires_at, scopes: pair.tokens.full.scopes },
    test: { token: pair.tokens.test.token, expiresAt: pair.tokens.test.expires_at, scopes: pair.tokens.test.scopes },
  });
  cachedAuth = { user: pair.user };
  return pair;
}

export async function elevateSession(password: string, renewTest = false, label?: string): Promise<ElevateResponse> {
  const picked = pickToken('test');
  const res = await fetch(`${API_PREFIX}/auth/elevate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${picked.token}`,
    },
    body: JSON.stringify({ password, renew_test: renewTest, label }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(data?.detail?.message || 'Elevation failed', res.status, data?.detail?.code || 'elevate_error');
  }

  const result: ElevateResponse = data;
  const store = loadStoredAuth();
  store.full = {
    token: result.tokens.full.token,
    expiresAt: result.tokens.full.expires_at,
    scopes: result.tokens.full.scopes,
  };
  if (result.tokens.test) {
    store.test = {
      token: result.tokens.test.token,
      expiresAt: result.tokens.test.expires_at,
      scopes: result.tokens.test.scopes,
    };
  }
  saveStoredAuth(store);
  cachedAuth = { user: result.user };
  return result;
}

export async function logoutAccount(scope: 'current' | 'pair' | 'all' = 'pair'): Promise<void> {
  try {
    await requestWithAuth('POST', '/auth/logout', { scope }, 'any');
  } catch (err) {
    // ignore network errors on logout
  }
  localStorage.removeItem(AUTH_STORAGE_KEY);
  cachedAuth = null;
  await bootstrap(true);
}

export function submitSession(payload: SessionSubmission): Promise<SessionSubmitResponse> {
  return apiPost<SessionSubmitResponse>('/sessions/submit', payload, 'test');
}
