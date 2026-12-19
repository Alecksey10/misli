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

export interface BootstrapResponse {
  user: AuthUser;
  apps: AppManifest[];
  completed_sessions_count: number;
  token_created: boolean;
  token?: string;
}

/** Единичное событие телеметрии внутри сессии. */
export interface SessionEvent {
  event_type: string;
  t_ms: number;
  payload?: Record<string, unknown>;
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
