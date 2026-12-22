# Спецификация реализации системы пользователей Misli (Dual Opaque Tokens)

Самодостаточное ТЗ для модели-исполнителя. Цель — внедрить аккаунты с двумя типами токенов (`full` на `N` минут и `test` на `D` дней) **при минимуме HTTP-запросов в рантайме и минимуме вызовов инструментов при реализации**.

---

## 0. Протокол работы агента (минимум вызовов)

1. **Не сканируй репозиторий** (`find`/`ls`/`grep`) и не читай `node_modules/`, `backend/.venv/`, `frontend/dist/`, `backend/data.db` и `frontend/src/apps/*/Runner.tsx`.
2. **Батч чтения (1 ход):** прочитай параллельно только те файлы, которые будешь менять:
   - `backend/main.py`
   - `backend/test_api.py`
   - `frontend/src/apps/contract.ts`
   - `frontend/src/api.ts`
   - `frontend/src/App.tsx`
   - `frontend/src/components/Navbar.tsx`
   - `frontend/src/components/StatsView.tsx`
3. **Зависимости не добавлять:** использовать только Python stdlib (`hashlib`, `hmac`, `secrets`, `json`, `sqlite3`, `datetime`, `uuid`, `os`) и существующие пакеты фронтенда (`react`, `lucide-react`, Tailwind).
4. **Не трогать:** `backend/apps_catalog.py`, `backend/contracts.py`, `frontend-server/server.js`, `frontend/src/apps/registry.ts`, `frontend/src/apps/*/Runner.tsx` (в `Runner.tsx` по правилам `tests/test_contract.py` запрещены `/auth/me`, `events:batch` и кросс-импорты).
5. **После правок обновить карты:** `PROJECT_MAP.json`, `docs/hermes_map.md`, `docs/app_contract.md` (только разделы с таблицами, индексами и auth-эндпоинтами).

---

## 1. Архитектурные решения и ограничения

- **Концепция:** два раздельных opaque-токена в SQLite (без JWT, без Redis, без OAuth/refresh, без HttpOnly cookies).
- **HTTPS сейчас нет:** Bearer-токен в заголовке `Authorization: Bearer <token>` + `localStorage`. Логин/пароль и токены хранятся в БД только в хешированном виде (`scrypt` и `sha256` — нулевая сложность, stdlib).
- **Жёсткое правило разделения прав:** `test`-токен **никогда** не выпускает `full`-токен без ввода пароля. Это не `refresh_token`, а ограниченный токен прямого действия.
- **Сроки жизни (абсолютные, не sliding), задаются через env:**
  - `MISLI_FULL_TOKEN_TTL_MIN` (по умолчанию `30`, мин `1`, макс `1440`)
  - `MISLI_TEST_TOKEN_TTL_HOURS` (по умолчанию `72`, мин `1`, макс `720`)
  - `MISLI_GUEST_TOKEN_TTL_DAYS` (опционально; по умолчанию `None` = бессрочный, как сейчас)

### Матрица скоупов

| `kind` | TTL | `scopes` | Разрешено | Запрещено |
|---|---|---|---|---|
| `full` | 30 мин | `["*"]` | Всё: `bootstrap`, `sessions:submit`, `stats:read`, профиль, пароль, отзыв токенов, удаление сессий | — |
| `test` | 72 ч | `["bootstrap:read", "sessions:submit"]` | `GET /bootstrap`, `POST /sessions/submit`, `POST /auth/elevate`, `POST /auth/logout` | `GET /user/stats`, `PATCH /user/me`, `GET/DELETE /auth/tokens`, выпуск `full` без пароля |
| `guest` | бессрочно | `["bootstrap:read", "sessions:submit", "stats:read"]` | Текущее гостевое поведение + апгрейд через `POST /auth/register` | Настройки аккаунта, управление токенами |

### Бюджет HTTP-запросов (инвариант)

| Сценарий | Кол-во запросов | Как достигается |
|---|---|---|
| Первый визит гостя + каталог | **1** | `GET /api/v1/bootstrap` |
| Регистрация (с апгрейдом гостя) | **1** | `POST /api/v1/auth/register` возвращает `user + tokens.{full,test} + completed_sessions_count` |
| Вход | **1** | `POST /api/v1/auth/login` возвращает `user + tokens.{full,test} + completed_sessions_count` |
| Повторный визит (в пределах 3 дней) | **1** | `GET /api/v1/bootstrap` с `test`-токеном |
| Прохождение теста через 2 дня | **1** | `POST /api/v1/sessions/submit` напрямую с `test`-токеном (0 refresh) |
| Статистика при живом `full` | **1** | `GET /api/v1/user/stats` |
| Статистика при истёкшем `full` | **2** | Локальная проверка `full.expiresAt` → UI сразу просит пароль → `POST /auth/elevate` + `GET /user/stats` (0 лишних `401`/`403`) |

---

## 2. Криптография (только Python stdlib)

Реализовать хелперы в `backend/main.py` (или отдельном `backend/auth.py` — но проще прямо в `backend/main.py`, чтобы не плодить файлы и сохранить совместимость `import main` в `backend/test_api.py`):

1. **Токены:**
   ```python
   def generate_raw_token() -> str:
       return secrets.token_urlsafe(32)

   def hash_token(raw_token: str) -> str:
       return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
   ```
   Сырой токен возвращается клиенту ровно один раз при создании; в SQLite хранится только `token_hash`.

2. **Пароли:**
   ```python
   def hash_password(password: str) -> str:
       salt = secrets.token_bytes(16)
       dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
       return f"scrypt${salt.hex()}${dk.hex()}"

   def verify_password(password: str, stored_hash: Optional[str]) -> bool:
       if not stored_hash:
           return False
       parts = stored_hash.split("$")
       if len(parts) != 3 or parts[0] != "scrypt":
           return False
       salt = bytes.fromhex(parts[1])
       expected = bytes.fromhex(parts[2])
       actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
       return hmac.compare_digest(actual, expected)
   ```

3. **Нормализация и базовая валидация учётных данных:**
   - `username`: `strip().lower()`, длина `3..32`, regex `^[a-z0-9._-]+$`. Запретить префикс `guest_` для обычной регистрации, чтобы не конфликтовать с автогенерируемыми гостями.
   - `password`: длина `4..128` (не обрезать пробелы!).
   - `display_name`: опционально, `strip()`, если пусто — использовать `username`, макс длина `64`.
   - Ошибки валидации → `400` с понятным `{ "detail": "...", "code": "validation_error" }`.

---

## 3. Схема БД и безопасная миграция (`init_db()` в `backend/main.py`)

Таблицы `sessions` и `session_events` **не менять**.

### `users`
- Для новой БД:
  ```sql
  CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE,
      display_name TEXT,
      password_hash TEXT,
      api_token TEXT,        -- legacy-колонка (nullable), для новых пользователей всегда NULL
      is_guest INTEGER,
      created_at TEXT,
      updated_at TEXT
  )
  ```
- Для существующей БД (`PRAGMA table_info(users)`):
  - Если нет `password_hash` → `ALTER TABLE users ADD COLUMN password_hash TEXT`.
  - Если нет `updated_at` → `ALTER TABLE users ADD COLUMN updated_at TEXT`.

### `auth_tokens` (новая)
```sql
CREATE TABLE IF NOT EXISTS auth_tokens (
    token_hash TEXT PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,      -- UUID для публичного списка/отзыва
    pair_id TEXT,                 -- общий UUID у пары (full + test), выданной за один login/register
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,           -- 'full' | 'test' | 'guest'
    scopes_json TEXT NOT NULL,
    label TEXT,
    expires_at TEXT,              -- ISO-8601 UTC или NULL
    revoked_at TEXT,              -- NULL = активен
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user_kind ON auth_tokens(user_id, kind);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_pair ON auth_tokens(pair_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_expires ON auth_tokens(expires_at);
```

### Идемпотентная миграция legacy `users.api_token`
В конце `init_db()`:
1. Выбрать `SELECT id, api_token, created_at FROM users WHERE api_token IS NOT NULL AND api_token != ''`.
2. Для каждой строки вставить в `auth_tokens` с `INSERT OR IGNORE`:
   - `token_hash = hash_token(api_token)`
   - `id = str(uuid.uuid4())`
   - `pair_id = None`
   - `kind = 'guest'`
   - `scopes_json = json.dumps(["bootstrap:read", "sessions:submit", "stats:read"])`
   - `expires_at = None`
   - `created_at = row["created_at"] or utc_now_iso()`
3. Обнулить `UPDATE users SET api_token = NULL WHERE id = ?` (чтобы повторный запуск не повторял работу и сырые токены не оставались в `users`).
4. Оставить ли `idx_users_api_token`? Нет — удалить создание `idx_users_api_token` из `init_db()` и обновить проверку индексов в `backend/test_api.py` на `idx_auth_tokens_user_kind`, `idx_auth_tokens_pair`, `idx_auth_tokens_expires`.

*(Важно: в `get_db()` включить `conn.execute("PRAGMA foreign_keys = ON")`.)*

---

## 4. Формат ошибок и зависимость проверки скоупов

Все auth-ошибки возвращают предсказуемый JSON в `detail` (FastAPI сам завернёт в `{"detail": ...}` — это удобно и стандартно для FastAPI):

- Отсутствует / неверный формат / неизвестный / отозванный токен → `401`:
  `detail={"code": "token_invalid", "message": "Invalid or revoked token"}`
- Токен найден, но `expires_at <= now` → `401`:
  `detail={"code": "token_expired", "kind": token_kind, "message": "Token expired"}`
- Токен живой, но не хватает скоупа → **`403`** (НИКОГДА не `401`!):
  `detail={"code": "insufficient_scope", "required_scope": scope, "current_kind": token_kind, "message": "Full token required"}`

### Реализация `require_scope(required_scope: Optional[str])`
- Возвращает `AuthContext` (`dict`):
  ```python
  {
      "user": dict(user_row),        # сырой row; наружу только через public_user()
      "token_id": row["id"],
      "pair_id": row["pair_id"],
      "kind": row["kind"],
      "scopes": scopes,              # list[str]
      "expires_at": row["expires_at"],
      "token_hash": token_hash,
  }
  ```
- Проверка скоупа: `if required_scope and "*" not in scopes and required_scope not in scopes: raise 403`.
- Вспомогательная функция `resolve_auth_optional(authorization, db) -> Optional[dict]`: используется в `GET /api/v1/bootstrap` и `POST /api/v1/auth/register` (не падает с 401, а возвращает `None`, если токена нет или он невалиден/истёк).
- `get_current_user` оставить как тонкую обёртку поверх `require_scope(None)` (или удалить/сохранить для совместимости с `backend/test_api.py` — **сохранить**, чтобы минимум правок в тестах, но возвращать `dict(user)` как раньше).

### `public_user(user_row)` и `public_auth(auth_ctx)`
- `public_user` **никогда** не включает `api_token` и `password_hash`:
  `{ user_id, username, display_name, is_guest, created_at }`
- `public_auth`:
  `{ token_id, kind, scopes, expires_at }`

---

## 5. Спецификация всех эндпоинтов (`backend/main.py`)

### 5.1. `GET /api/v1/bootstrap` (public / optional Bearer любого живого токена)
- Если передан валидный неистёкший токен (`full`, `test` или `guest`) → НЕ создаёт гостя, возвращает:
  ```json
  {
    "user": { ... },
    "apps": [ ... ],
    "completed_sessions_count": 5,
    "auth": { "token_id": "...", "kind": "test", "scopes": ["bootstrap:read", "sessions:submit"], "expires_at": "..." },
    "token_created": false
  }
  ```
- Если заголовка нет ИЛИ токен невалиден/истёк → создаёт нового гостя + `guest`-токен в `auth_tokens` (в `users.api_token` пишет `NULL`) и возвращает то же + `"token_created": true`, `"token": "<raw_guest_token>"`.
- **Важно:** `token` возвращается **только** при `token_created: true`.

### 5.2. `POST /api/v1/auth/register` (public / optional Bearer `guest`)
Request:
```json
{
  "username": "alex",
  "password": "secret",
  "display_name": "Alex",
  "label": "Chrome Desktop"
}
```
Поведение:
1. Валидировать `username`, `password`, `display_name`.
2. Проверить уникальность `username` (`409 {"code": "username_taken", "message": "Username already exists"}`).
3. Вычислить `password_hash`.
4. Проверить опциональный Bearer-токен:
   - Если это живой токен с `kind == 'guest'` и у пользователя `is_guest == 1`:
     - **Апгрейд на месте**: `UPDATE users SET username=?, display_name=?, password_hash=?, is_guest=0, updated_at=? WHERE id=?`.
     - Отозвать старый `guest`-токен (`UPDATE auth_tokens SET revoked_at=? WHERE token_hash=?`).
     - `upgraded_from_guest = True`.
     - Все прошлые `sessions` остаются привязанными к тому же `user_id`!
   - Иначе:
     - Создать новую строку `users` с `is_guest=0`.
     - `upgraded_from_guest = False`.
5. Выпустить пару токенов (`full` + `test`) с общим `pair_id = str(uuid.uuid4())` **в одной транзакции** с шагом 4.
6. Посчитать `completed_sessions_count` (0 для нового, реальное число для апгрейднутого гостя).
7. Вернуть:
   ```json
   {
     "user": { ... },
     "tokens": {
       "full": { "token": "...", "token_id": "...", "expires_at": "...", "scopes": ["*"] },
       "test": { "token": "...", "token_id": "...", "expires_at": "...", "scopes": ["bootstrap:read", "sessions:submit"] }
     },
     "upgraded_from_guest": true,
     "completed_sessions_count": 3
   }
   ```

### 5.3. `POST /api/v1/auth/login` (public)
Request: `{ "username": "alex", "password": "secret", "label": "Phone" }`
Поведение:
1. Нормализовать `username = username.strip().lower()`.
2. Найти `SELECT * FROM users WHERE username = ? AND is_guest = 0`.
3. Проверить `verify_password(...)`. Если пользователь не найден или пароль неверен → `401 {"code": "invalid_credentials", "message": "Invalid username or password"}`.
4. В одной транзакции создать пару (`full` + `test`) с общим `pair_id`.
5. Посчитать `completed_sessions_count` и вернуть ту же структуру, что и `/register` (без `upgraded_from_guest`).

### 5.4. `POST /api/v1/auth/elevate` (требует живой `test` или `full`)
Позволяет получить свежий `full`-токен по паролю **без повторного ввода `username`**.
Request: `{ "password": "secret", "renew_test": false, "label": null }`
Поведение:
1. Запретить для гостей (`403 {"code": "guest_account", "message": "Register an account first"}`).
2. Проверить `verify_password`. При ошибке → `401 {"code": "invalid_credentials", ...}`.
3. Создать новый `full`-токен с тем же `pair_id` (или новым, если `pair_id` пуст).
4. Если `renew_test == true`: отозвать старый `test`-токен с этим `pair_id` и создать новый `test`-токен с тем же `pair_id`.
5. Вернуть:
   ```json
   {
     "user": { ... },
     "tokens": {
       "full": { "token": "...", "token_id": "...", "expires_at": "...", "scopes": ["*"] },
       "test": { ... }   // только если renew_test == true
     }
   }
   ```

### 5.5. `POST /api/v1/auth/logout` (требует любой живой токен)
Request: `{ "scope": "pair" }` (допустимые значения: `"current"`, `"pair"`, `"all"`; по умолчанию `"pair"`).
- `"current"` — отозвать только `token_hash` из текущего заголовка.
- `"pair"` — отозвать все токены с `pair_id = auth_ctx["pair_id"]` (если `pair_id IS NULL` — только текущий).
- `"all"` — отозвать все активные токены пользователя (`WHERE user_id = ? AND revoked_at IS NULL`).
- Ответ: `{ "status": "ok", "revoked_count": N }`.

### 5.6. `PATCH /api/v1/user/me` (требует `*` / `full`)
Request: `{ "display_name"?: "...", "current_password"?: "...", "new_password"?: "...", "revoke_other_sessions"?: false }`
- Если меняется `new_password`: обязателен верный `current_password` (иначе `401 invalid_credentials`), валидировать длину нового пароля.
- При смене пароля отозвать все остальные `full`-токены пользователя; если `revoke_other_sessions == true`, отозвать также все остальные `test`-токены (оставив только текущую `pair_id`).
- Ответ: `{ "user": public_user(updated_row) }`.

### 5.7. `GET /api/v1/auth/tokens` и `DELETE /api/v1/auth/tokens/{token_id}` (требуют `*` / `full`)
- `GET` возвращает только метаданные (НИКОГДА не `token_hash`):
  `{ "tokens": [{ "id", "pair_id", "kind", "scopes", "label", "expires_at", "created_at", "is_current" }] }` (только неотозванные и неистёкшие).
- `DELETE` ставит `revoked_at` для `WHERE id = ? AND user_id = ? AND revoked_at IS NULL` (`404`, если не найден).

### 5.8. Существующие эндпоинты
- `POST /api/v1/sessions/submit` → `Depends(require_scope("sessions:submit"))` (работает с `full`, `test`, `guest`).
- `GET /api/v1/user/stats` → `Depends(require_scope("stats:read"))` (работает с `full` и `guest`; для `test` → `403 insufficient_scope`).
- `POST /api/v1/sessions`, `POST /api/v1/sessions/{id}/events:batch`, `POST /api/v1/sessions/{id}/complete` → `Depends(require_scope("sessions:submit"))`.
- `POST /api/v1/auth/guest` → создаёт гостя + запись в `auth_tokens` (`kind='guest'`, `users.api_token=NULL`), возвращает тот же `GuestAuthResponse`.
- `GET /api/v1/auth/me` → `Depends(require_scope(None))`, возвращает `{ user_id, username, display_name, is_guest, auth: public_auth(auth_ctx) }`.

---

## 6. Спецификация фронтенда

### 6.1. `frontend/src/apps/contract.ts`
Добавить интерфейсы:
```ts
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
```
В `BootstrapResponse` добавить опциональное `auth?: AuthTokenInfo`.

### 6.2. `frontend/src/api.ts`
1. **Хранилище `localStorage['cp_auth']`:**
   ```ts
   interface StoredAuth {
     full?: { token: string; expiresAt: string; scopes: string[] };
     test?: { token: string; expiresAt: string; scopes: string[] };
     guest?: { token: string };
   }
   ```
   При чтении: если `cp_auth` отсутствует, но есть старый `localStorage['cp_token']`, перенести его в `{ guest: { token } }` и удалить `cp_token`.

2. **Хелперы срока действия (без запроса к серверу):**
   ```ts
   const EXPIRY_SKEW_MS = 5_000;
   function isAlive(expiresAt?: string): boolean {
     if (!expiresAt) return true;
     return Date.now() + EXPIRY_SKEW_MS < Date.parse(expiresAt);
   }
   ```

3. **Выбор токена `pickToken(required: 'any' | 'test' | 'full')`:**
   - `'any'` / `'test'` (`bootstrap`, `submitSession`):
     1. живой `test` (приоритетно — реже отправляем `full` по HTTP!),
     2. живой `full`,
     3. `guest`.
   - `'full'` (`stats`, `profile`, `tokens`):
     1. живой `full`,
     2. для `/user/stats` разрешён `guest` (если `full` и `test` отсутствуют!).
     - Если есть живой `test`, а живого `full` нет → **НЕ отправлять запрос впустую**, сразу выбросить типизированную ошибку `ApiError('full_required', 403)`.

4. **Кастомный класс `ApiError`:**
   Поля: `status: number`, `code: string`, `message: string`. Парсит `detail.code` из ответа FastAPI.

5. **Обработка `401` и `403` в `requestWithAuth` (критично!):**
   - `403 insufficient_scope`: **не** сбрасывать `cp_auth`, **не** вызывать `bootstrap()`. Выбросить `ApiError('insufficient_scope', 403)` → UI откроет `elevate`.
   - `401` при запросе, отправленном с `full`-токеном: удалить **только `auth.full`**, сохранить `auth.test`. Выбросить `ApiError('full_required', 401)` (если жив `test`), не сбрасывая в гостя!
   - `401` при запросе, отправленном с `test`/`guest` (и живого `full` нет): очистить `cp_auth`, сделать 1 `bootstrap()` и 1 ретрай. (Но если это `submitSession` от зарегистрированного пользователя с истёкшим `test`, **не** сбрасывать тихо в гостя — выбросить `ApiError('login_required', 401)`, чтобы тест не ушёл в чужой гостевой аккаунт! В `Runner` `client_session_id` сохраняется в памяти и после повторного входа уходит без дубля.)

6. **Новые экспортируемые функции в `api.ts`:**
   - `hasLiveFullToken(): boolean` (синхронная, для UI без лишних запросов)
   - `hasTestAccount(): boolean` (есть ли живой `test` или `full`)
   - `getStoredAuthKind(): 'full' | 'test' | 'guest' | 'none'`
   - `registerAccount(username, password, displayName?)` — отправляет текущий `guest`-токен, если есть; сохраняет `full + test`, удаляет `guest`, обновляет `cachedUser`.
   - `loginAccount(username, password)` — сохраняет `full + test`, удаляет `guest`, обновляет `cachedUser`.
   - `elevateSession(password, renewTest = false)` — отправляет `test` (или `full`) токен, обновляет `full` (и `test`, если вернулся).
   - `logoutAccount(scope: 'pair' | 'all' = 'pair')` — вызывает `POST /auth/logout` (1 запрос), очищает `cp_auth` и `cachedUser`, затем 1 `bootstrap()` для возврата в гостевой режим (либо сброс state без лишнего запроса, если гость не нужен до старта).
   - `submitSession(payload)` — использует `required: 'test'`.
   - `apiGetFull<T>(path)` / `apiPostFull<T>(path, body)` / `apiPatchFull<T>(path, body)` / `apiDeleteFull<T>(path)` — используют `required: 'full'` (для `/user/stats` использовать `stats` scope: живой `full` или `guest`).

7. **Подписка UI на запрос авторизации:**
   Не плодить `fetch('/auth/me')`! Держать простой колбэк/контекст в `App.tsx`: когда `StatsView` или пользователь кликает на действие, требующее `full` (и `!hasLiveFullToken()`), открывается `AuthModal` в режиме `'elevate'` (если есть живой `test`) или `'login'`. После успешного `elevate`/`login` отложенный запрос выполняется ровно 1 раз.

### 6.3. Новый компонент `frontend/src/components/AuthModal.tsx`
Три режима (переключение без запросов к серверу):
- `login`: `username` + `password` → `loginAccount(...)`.
- `register`: `username` + `display_name` (опц.) + `password` → `registerAccount(...)`. Если текущий юзер — гость, показать подсказку: «Текущие результаты будут перенесены на аккаунт».
- `elevate`: только `password` (+ чекбокс «Продлить сессию тестов на 3 дня» → `renew_test`) → `elevateSession(...)`. Также кнопка «Выйти / другой аккаунт».

Стилизация: тёмная палитра Tailwind, как в `Navbar.tsx` / `StatsView.tsx` (`bg-slate-900`, `border-slate-800`, `bg-indigo-600`).

### 6.4. Правки в `Navbar.tsx`, `StatsView.tsx`, `App.tsx`
- **`Navbar.tsx`:** показать статус токена рядом с именем (например, `Гость` / бейдж «Полный доступ» или «Только тесты» + кнопка `Войти` для гостя, `Выйти` / иконка замка для залогиненного).
- **`StatsView.tsx`:**
  - Если `authKind === 'test'` и `!hasLiveFullToken()`: не дёргать `GET /user/stats`! Показать карточку «Для просмотра статистики подтвердите пароль» и сразу открыть/показать кнопку `AuthModal (elevate)`.
  - Как только `elevate` успешен — сделать ровно 1 `GET /user/stats`.
  - Если сервер всё-таки вернул `401/403` — открыть `AuthModal (elevate)`.
- **`App.tsx`:** хранить `user`, `authKind`, `authModalMode: null | 'login' | 'register' | 'elevate'`, и при закрытии/успехе обновлять `user` из ответа `login`/`register`/`elevate` **без повторного `bootstrap()`**.

---

## 7. Тесты и верификация

### Обновить `backend/test_api.py`
Сохранить все существующие сценарии (обновив проверку индексов с `idx_users_api_token` на `idx_auth_tokens_user_kind`, `idx_auth_tokens_pair`, `idx_auth_tokens_expires`) и добавить проверки:
1. Миграция legacy `users.api_token` → `auth_tokens` (`kind='guest'`, `users.api_token` очищен, старый токен продолжает работать).
2. `register` с гостевым токеном апгрейдит гостя на месте (`user_id` совпадает, прошлые `sessions` сохраняются, старый `guest`-токен отозван → `401`).
3. `register` без токена создаёт нового пользователя; дубль `username` → `409`.
4. `login` с верным паролем отдаёт пару `full` + `test`; с неверным → `401`.
5. `test`-токен:
   - `GET /bootstrap` → `200`, `token_created: false`, `auth.kind == 'test'`.
   - `POST /sessions/submit` → `200`, результат привязан к `user_id` аккаунта.
   - `GET /user/stats` → `403`, `detail.code == 'insufficient_scope'`.
   - `PATCH /user/me` и `GET /auth/tokens` → `403`.
6. Истёкший `full`-токен (подкрутить `expires_at` в SQLite в прошлое):
   - Запрос с `full` → `401`, `detail.code == 'token_expired'`.
   - `test`-токен при этом остаётся рабочим!
   - `POST /auth/elevate` с `test`-токеном и неверным паролем → `401`; с верным → выдаёт свежий `full` (и `test`, если `renew_test=True`).
7. `POST /auth/logout` с `scope='pair'` отзывает только текущую пару; `scope='all'` отзывает все токены пользователя.
8. `public_user` / `/bootstrap` / `/user/stats` / `/auth/tokens` **никогда** не возвращают `password_hash`, `token_hash`, `api_token`.

### Команды проверки (выполнить все 3 в конце)
```bash
python3 -m unittest discover -s tests -v
backend/.venv/bin/python backend/test_api.py
cd frontend && npm run build
```

---

## 8. Чек-лист готовности

- [ ] Зарегистрированный пользователь получает `full` (N мин) и `test` (D дней) за 1 запрос (`/register` или `/login`).
- [ ] Гость при регистрации сохраняет все прошлые сессии без потери данных.
- [ ] `test`-токен позволяет проходить тесты без refresh-запросов, но получает `403` на `stats`, `profile` и `tokens`.
- [ ] Фронтенд не шлёт холостой `GET /user/stats`, если локально видно, что `full` истёк, и никогда не сбрасывает залогиненного пользователя в гостя при `403` или истёкшем `full`.
- [ ] Старый `backend/data.db` с `users.api_token` мигрируется автоматически без потерь.
- [ ] `PROJECT_MAP.json`, `docs/hermes_map.md`, `docs/app_contract.md` актуализированы.
- [ ] Все 3 команды проверки проходят.
