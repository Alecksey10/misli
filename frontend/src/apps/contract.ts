export interface AppMode {
  mode_id: string;
  title: string;
}

export interface AppManifest {
  app_id: string;
  title: string;
  version: string;
  category: string;
  category_title: string;
  description: string;
  modes: AppMode[];
  default_config: Record<string, unknown>;
}

export interface AuthUser {
  user_id: string;
  username: string;
  display_name: string;
  is_guest?: boolean;
  created_at?: string;
}

export type TokenKind = 'full' | 'test' | 'guest';

export interface AuthTokenInfo {
  token_id: string;
  kind: TokenKind;
  scopes: string[];
  expires_at: string | null;
}

export interface IssuedToken {
  token: string;
  token_id: string;
  expires_at: string;
  scopes: string[];
}

export interface AuthPairResponse {
  user: AuthUser;
  tokens: {
    full: IssuedToken;
    test: IssuedToken;
  };
  upgraded_from_guest?: boolean;
  completed_sessions_count: number;
}

export interface ElevateResponse {
  user: AuthUser;
  tokens: {
    full: IssuedToken;
    test?: IssuedToken;
  };
}

export interface BootstrapResponse {
  user: AuthUser;
  apps: AppManifest[];
  completed_sessions_count: number;
  auth?: AuthTokenInfo;
  token_created: boolean;
  token?: string;
}

/** Единичное событие телеметрии внутри сессии. */
export interface SessionEvent {
  event_type: string;
  t_ms: number;
  payload?: Record<string, unknown>;
}

/** Стандартный базовый контракт итогов сессии с версионированием. */
export interface BaseSessionSummary {
  schema_version: string;
  hitRate: number;
  meanTrialTimeMs: number;
  totalErrors: number;
  totalTrials: number;
  [key: string]: unknown;
}

/**
 * Локальный сборщик телеметрии (0 сетевых запросов в рантайме).
 * Накапливает события в памяти с монотонными таймингами performance.now().
 */
export class SessionEventCollector {
  private events: SessionEvent[] = [];
  private startPerf: number = 0;

  start(): void {
    this.events = [];
    this.startPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  record(eventType: string, payload: Record<string, unknown> = {}, tMsOverride?: number): void {
    const tMs =
      tMsOverride !== undefined
        ? tMsOverride
        : Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - this.startPerf));
    this.events.push({
      event_type: eventType,
      t_ms: tMs,
      payload,
    });
  }

  getEvents(): SessionEvent[] {
    return [...this.events];
  }

  flush(): SessionEvent[] {
    const copy = [...this.events];
    this.events = [];
    return copy;
  }

  count(): number {
    return this.events.length;
  }
}

/** Минимальный контракт отправки завершённой сессии (1 запрос на сессию). */
export interface SessionSubmission {
  app_id: string;
  mode_id: string;
  config: Record<string, unknown>;
  events: SessionEvent[];
  summary: Record<string, unknown>;
  client_session_id?: string;
  started_at?: string;
  finished_at?: string;
}

export interface SessionSubmitResponse {
  status: 'completed';
  session_id: string;
  ingested_events: number;
  deduplicated: boolean;
}

/** Пропсы, которые обязан принимать любой Runner приложения. */
export interface AppRunnerProps {
  appManifest: AppManifest;
  onBack: () => void;
}
