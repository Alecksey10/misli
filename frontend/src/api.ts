import type {
  AuthUser,
  BootstrapResponse,
  SessionSubmission,
  SessionSubmitResponse,
} from './apps/contract';

const API_PREFIX = '/api/v1';
const TOKEN_STORAGE_KEY = 'cp_token';

interface CachedAuth extends AuthUser {
  token: string;
}

let cachedAuth: CachedAuth | null = null;
let bootstrapPromise: Promise<BootstrapResponse> | null = null;

export function createClientSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 1 запрос при старте приложения: получает/создаёт гостевого пользователя,
 * каталог приложений и счётчик завершённых сессий.
 */
export async function bootstrap(forceRefresh = false): Promise<BootstrapResponse> {
  if (bootstrapPromise && !forceRefresh) {
    return bootstrapPromise;
  }

  bootstrapPromise = (async () => {
    const storedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    const headers: Record<string, string> = {};
    if (storedToken) {
      headers['Authorization'] = `Bearer ${storedToken}`;
    }

    const res = await fetch(`${API_PREFIX}/bootstrap`, { headers });
    if (!res.ok) {
      throw new Error(`Bootstrap failed: ${res.status} ${res.statusText}`);
    }

    const data: BootstrapResponse = await res.json();
    const token = data.token ?? storedToken;
    if (!token) {
      throw new Error('Bootstrap response missing auth token');
    }
    if (data.token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    }
    cachedAuth = { ...data.user, token };
    return data;
  })().finally(() => {
    bootstrapPromise = null;
  });

  return bootstrapPromise;
}

/** Возвращает закэшированный токен без лишнего GET /auth/me на каждый запрос. */
export async function getAuthToken(): Promise<CachedAuth> {
  if (cachedAuth) {
    return cachedAuth;
  }
  const data = await bootstrap();
  const token = data.token ?? localStorage.getItem(TOKEN_STORAGE_KEY);
  if (!token) {
    throw new Error('Missing auth token after bootstrap');
  }
  cachedAuth = { ...data.user, token };
  return cachedAuth;
}

async function requestWithAuth<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  retried = false
): Promise<T> {
  const auth = await getAuthToken();
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${auth.token}`,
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
    cachedAuth = null;
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    return requestWithAuth<T>(method, path, body, true);
  }

  if (!res.ok) {
    throw new Error(`API ${method} ${path} error: ${res.status} ${res.statusText}`);
  }
  return res.json();
}

export function apiGet<T = any>(path: string): Promise<T> {
  return requestWithAuth<T>('GET', path);
}

export function apiPost<T = any>(path: string, body: unknown): Promise<T> {
  return requestWithAuth<T>('POST', path, body);
}

/** Основной контракт записи: 1 HTTP-запрос и 1 транзакция БД на всю сессию. */
export function submitSession(payload: SessionSubmission): Promise<SessionSubmitResponse> {
  return apiPost<SessionSubmitResponse>('/sessions/submit', payload);
}
