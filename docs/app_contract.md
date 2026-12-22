# Контракт приложения Misli (минимальный интерфейс)

Спецификация описывает **единый минимальный контракт** между платформой (FastAPI + SQLite + React SPA) и любым новым когнитивным приложением. Главная цель — **минимум сетевых запросов в рантайме** и **минимум файлов/вызовов для ИИ-агентов (Hermes и др.)**.

---

## 1. Минимальный цикл данных (2 запроса на весь проход)

```text
[ React SPA / Новое приложение ]                   [ FastAPI Backend / SQLite ]
         │                                                      │
         │  1. GET /api/v1/bootstrap                            │
         │     (опц. Authorization: Bearer <token>)             │
         ├─────────────────────────────────────────────────────►│ (users + apps + count)
         │◄─────────────────────────────────────────────────────┤
         │  { user, apps, completed_sessions_count, token? }    │
         │                                                      │
         │  [ Активная сессия: 0 HTTP-запросов ]                │
         │  - Вся логика раундов и таймингов в памяти           │
         │  - Буфер events[] в useRef                           │
         │  - Локальный client_session_id (UUID)                │
         │                                                      │
         │  2. POST /api/v1/sessions/submit                     │
         │     Authorization: Bearer <token>                    │
         │     { app_id, mode_id, config, events, summary,      │
         │       client_session_id, started_at, finished_at }   │
         ├─────────────────────────────────────────────────────►│ (1 транзакция: sessions
         │◄─────────────────────────────────────────────────────┤  + executemany events)
         │  { status: "completed", session_id,                  │
         │    ingested_events, deduplicated }                   │
```

Старые 3-шаговые эндпоинты (`POST /sessions`, `POST /sessions/{id}/events:batch`, `POST /sessions/{id}/complete`) оставлены только для обратной совместимости и длинных стриминговых тестов.

---

## 2. Манифест приложения (`backend/apps_catalog.py`)

Единственное место регистрации метаданных на бэкенде. Проверяется тестом `tests/test_contract.py` через `backend/contracts.py:validate_app_manifest()`.

| Поле | Тип | Обяз. | Описание |
|---|---|---|---|
| `app_id` | `string` | да | Уникальный ID в `kebab-case` (например, `working-memory`) |
| `title` | `string` | да | Название для карточки в `Hub.tsx` |
| `version` | `string` | да | Версия (например, `"1.0.0"`) |
| `category` | `string` | да | Ключ фильтра категорий (`spatial-nav`, `language`, `visual-scene`, `memory`, `reaction`, `color-vision`, `logic`) |
| `category_title` | `string` | да | Человекочитаемое имя категории |
| `description` | `string` | да | Короткое описание задачи |
| `modes` | `Array<{mode_id, title}>` | да | Непустой список режимов |
| `default_config` | `object` | да | Конфигурация по умолчанию (хранится как JSON) |

---

## 3. Привязка к пользователю

1. При первом визите клиент вызывает `GET /api/v1/bootstrap` без заголовка `Authorization`.
2. Бэкенд атомарно создаёт гостевого пользователя, сохраняет `api_token` в таблице `users` и возвращает `{ user, token, apps, completed_sessions_count, token_created: true }`.
3. Клиент сохраняет `token` в `localStorage['cp_token']` и кэширует в памяти (`frontend/src/api.ts`). **Повторный `GET /auth/me` перед каждым запросом не выполняется.**
4. При повторном визите клиент передаёт `Authorization: Bearer <token>`; `bootstrap` возвращает `token_created: false` без поля `token`.
5. **Инвариант безопасности:** `user_id` всегда берётся на сервере из Bearer-токена. Клиент не передаёт `user_id` в payload. Поле `api_token` никогда не возвращается в `/api/v1/user/stats`, `/api/v1/auth/me` или повторном `/api/v1/bootstrap`.
6. При получении `401` клиент сбрасывает кэш токена, делает один `bootstrap()` и повторяет запрос ровно один раз.

---

## 4. Формат данных сессии (`SessionSubmission`)

Каноническая схема дублируется в:
- Python (stdlib): `backend/contracts.py` (`validate_session_submission`)
- TypeScript: `frontend/src/apps/contract.ts` (`SessionSubmission`, `SessionEvent`)

```json
{
  "app_id": "spatial-kbd-nav",
  "mode_id": "iterative-quadtree-penalized",
  "config": { "preset_name": "qwas-4", "trial_count": 10 },
  "events": [
    { "event_type": "trial_shown", "t_ms": 0, "payload": { "trial_index": 0 } },
    { "event_type": "key_select_correct", "t_ms": 412, "payload": { "code": "KeyQ" } }
  ],
  "summary": {
    "hitRate": 0.9,
    "meanTrialTimeMs": 1240,
    "totalErrors": 1
  },
  "client_session_id": "550e8400-e29b-41d4-a716-446655440000",
  "started_at": "2026-12-19T08:00:00.000Z",
  "finished_at": "2026-12-19T08:00:25.000Z"
}
```

Правила:
- `events`: массив до `50_000` элементов; каждый обязан иметь строковый `event_type` и числовой `t_ms` (относительно старта раунда или сессии). `payload` — любой JSON-объект.
- `summary`: свободный JSON-объект итогов. Для корректного отображения карточек в `StatsView.tsx` рекомендуется включать: `hitRate` (`0..1`), `meanTrialTimeMs` (число, мс), `totalErrors` (целое).
- `client_session_id`: опциональный UUID для идемпотентности. Повторная отправка тем же пользователем возвращает `deduplicated: true` без дублей. Попытка занять чужой `client_session_id` возвращает `409 Conflict`.
- Неизвестный `app_id` возвращает `404 Not Found`.

---

## 5. Хранение данных (гибридная модель в SQLite)

Схема разделена на **структурированные реляционные поля** (индексируемые ключи привязки и статуса) и **произвольные JSON-полезные нагрузки** (`config_json`, `summary_json`, `payload_json`), поэтому **новые приложения не требуют DDL-миграций**.

| Таблица | Колонки | Индексы |
|---|---|---|
| `users` | `id PK`, `username UNIQUE`, `display_name`, `api_token`, `is_guest`, `created_at` | `idx_users_api_token(api_token)` |
| `sessions` | `id PK`, `user_id`, `app_id`, `mode_id`, `config_json`, `status`, `summary_json`, `started_at`, `finished_at` | `idx_sessions_user_status_finished(user_id, status, finished_at DESC)` |
| `session_events` | `id PK AUTOINCREMENT`, `session_id`, `event_type`, `payload_json`, `t_ms`, `created_at` | `idx_session_events_session(session_id)` |

Путь к БД задаётся через `MISLI_DB_PATH` (по умолчанию `backend/data.db`).

### Миграция на PostgreSQL (когда понадобится)
Контракт не меняется: `config_json`, `summary_json`, `payload_json` переводятся в `JSONB` с GIN-индексами, а `api/v1` и все React-приложения остаются без изменений.

---

## 6. Фронтенд-контракт нового приложения

Каждый модуль живёт в `frontend/src/apps/<app_id>/Runner.tsx` и реализует:

```tsx
import type { AppRunnerProps } from '../contract';
export const MyAppRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => { ... };
```

Подключение нового приложения (3 файла, 0 правок в `backend/main.py` и `App.tsx`):
1. Добавить запись в `APPS_REGISTRY` (`backend/apps_catalog.py`).
2. Скопировать `frontend/src/apps/_template/Runner.tsx` → `frontend/src/apps/<app_id>/Runner.tsx`, реализовать логику раундов локально, в конце вызвать `submitSession(...)` из `../../api`.
3. Добавить 1 строку в `APP_RUNNERS` (`frontend/src/apps/registry.ts`).

---

## 7. Протокол работы агента Hermes (минимум вызовов)

1. **Старт:** прочитать `docs/hermes_map.md` (1 чтение). Не вызывать `find`/`ls` по всему репо.
2. **Добавление приложения:** прочитать `frontend/src/apps/_template/Runner.tsx` + `backend/apps_catalog.py` + `frontend/src/apps/registry.ts` (в 1 параллельном батче).
3. **Правки:** записать новый `Runner.tsx`, пропатчить `apps_catalog.py` и `registry.ts` (и при желании `PROJECT_MAP.json`).
4. **Проверка:** выполнить `python3 -m unittest discover -s tests -v` и `cd frontend && npm run build`.

---

## 8. Система пользователей и авторизации (Dual Tokens)

- **Эндпоинты аутентификации:**
  - `POST /api/v1/auth/register` (создание аккаунта или апгрейд гостя → пара `full` + `test`)
  - `POST /api/v1/auth/login` (вход по логину и паролю → пара `full` + `test`)
  - `POST /api/v1/auth/elevate` (продление `full`-токена по паролю без ввода логина)
  - `POST /api/v1/auth/logout` (отзыв сессий по скоупу `current`, `pair`, `all`)
- **Безопасность хранения:** пароли хэшируются через `scrypt`, токены хранятся в `auth_tokens` в виде SHA-256 хэшей.
