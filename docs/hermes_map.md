# Навигационная карта Misli для ИИ-агентов (Hermes / LLM)

> **Правило №1 (Минимум запросов):** Прочитай **только** этот файл (или `PROJECT_MAP.json` для JSON-парсинга).
> **Не сканируй** дерево проекта (`find`/`ls`/`grep`) и **не открывай** `node_modules/`, `frontend/dist/`, `.venv/`, `backend/data.db` или соседние приложения, которые ты не редактируешь.

---

## 1. Карта репозитория (прямые пути)

| Путь | Назначение | Когда читать |
|---|---|---|
| `docs/hermes_map.md` | Главная навигационная карта + краткий контракт | Всегда первым (1 вызов) |
| `PROJECT_MAP.json` | Машиночитаемый индекс файлов, API и контрактов | Для автонавигации агента |
| `docs/app_contract.md` | Полная спецификация минимального контракта и схемы БД | При создании сложного приложения или миграции БД |
| `backend/contracts.py` | Zero-dependency контракты и валидаторы (`validate_app_manifest`, `validate_session_submission`) | При изменении формата данных |
| `backend/apps_catalog.py` | Каталог метаданных всех приложений (`APPS_REGISTRY`) | При добавлении нового приложения (1 запись) |
| `backend/main.py` | Тонкая сборка FastAPI (`lifespan`, CORS, exception handlers, `register_routers`) | Только при изменении сборки приложения |
| `backend/routers/` | Class-based роутеры по доменам (`BootstrapRouter`, `AuthRouter`, `UserRouter`, `AppsRouter`, `SessionsRouter`) | При добавлении/изменении HTTP-ручек |
| `backend/schemas/` | Изолированные Pydantic Request/Response схемы по доменам | При изменении контракта HTTP-запросов/ответов |
| `backend/services/` | Бизнес-логика и транзакции по доменам (`AuthService`, `BootstrapService`, `UserService`, `SessionService`) | При изменении бизнес-логики |
| `backend/repositories/` | SQLite-репозитории (`UserRepository`, `TokenRepository`, `SessionRepository`) | При изменении SQL-запросов |
| `backend/core/` & `backend/db/` | Конфиг, безопасность, доменные ошибки, DI (`dependencies.py`), пул/миграции (`init_db`) | При изменении auth/инфраструктуры/DDL |
| `backend/test_api.py` | Smoke-тесты FastAPI-эндпоинтов (работают на временной БД без `httpx`) | При правках бэкенда |
| `frontend/src/api.ts` | HTTP-клиент с кэшем токена (`bootstrap()`, `submitSession()`, `apiGet`, `apiPost`) | При изменении транспорта |
| `frontend/src/apps/contract.ts` | TypeScript-интерфейсы (`AppManifest`, `SessionEvent`, `SessionSubmission`, `AppRunnerProps`) | При написании нового `Runner.tsx` |
| `frontend/src/apps/registry.ts` | Реестр React-компонентов приложений (`APP_RUNNERS`) | При подключении нового приложения (1 строка) |
| `frontend/src/apps/_template/Runner.tsx` | Эталонный шаблон приложения (0 запросов в процессе, 1 на финише) | Копировать при создании нового приложения |
| `frontend/src/apps/spatial-kbd-nav/Runner.tsx` | Референсное рабочее приложение (пространственная навигация) | Только при правках этого приложения |
| `frontend/src/apps/PlaceholderApp.tsx` | Заглушка для приложений, зарегистрированных в каталоге без UI | Не трогать без необходимости |
| `frontend/src/App.tsx` | Оболочка SPA: 1 вызов `bootstrap()`, роутинг через `APP_RUNNERS` | При изменении навигации оболочки |
| `frontend/src/components/Hub.tsx` | Каталог задач (принимает `initialApps` из `bootstrap`, 0 доп. запросов) | При правках витрины |
| `frontend/src/components/StatsView.tsx` | История завершённых сессий пользователя (`GET /api/v1/user/stats`) | При правках статистики |
| `frontend/src/components/Navbar.tsx` | Верхняя панель навигации и имя пользователя | При правках шапки |
| `frontend-server/server.js` | Express-прокси `/api -> 127.0.0.1:8000` + раздача `frontend/dist` | При правках деплоя |
| `tests/test_contract.py` | CI-тесты (только stdlib): проверка карты, манифестов, контракта и изоляции | Запускать после любых правок |
| `install_all.sh` / `run_all.sh` | Установка и запуск backend (:8000) + frontend-server (:3000) | При локальном запуске |

---

## 2. Бюджет запросов (Runtime + Агент)

| Сценарий | Было | Стало |
|---|---|---|
| Загрузка платформы + каталог | 3 (`auth/me` + `auth/me` + `apps`) | **1** (`GET /api/v1/bootstrap`) |
| Сессия из 10 раундов | 24 (`auth/me` + `sessions` + 10×(`auth/me` + `events:batch`) + `auth/me` + `complete`) | **1** (`POST /api/v1/sessions/submit`) |
| Итого: загрузка + игра (10 раундов) | **27 HTTP-запросов** | **2 HTTP-запроса** |
| Статистика пользователя | 2 (`auth/me` + `user/stats`) | **1** (`GET /api/v1/user/stats`, токен в памяти) |
| Повторная отправка (retry сети) | Риск дубликатов | Идемпотентно по `client_session_id` |

---

## 3. Минимальный контракт нового приложения (кратко)

- **Привязка к пользователю:** сервер выдаёт Bearer-токен в `bootstrap()` (или `auth/guest`); все записи в `sessions` автоматически привязываются к `user_id` из токена. Клиент не передаёт `user_id` в теле запроса.
- **Хранение (SQLite, без DDL-миграций для новых приложений):**
  - `users(id, username, display_name, api_token, is_guest, created_at)` — пользователи (публичный API **никогда** не возвращает `api_token`).
  - `sessions(id, user_id, app_id, mode_id, config_json, status, summary_json, started_at, finished_at)` — метаданные и агрегированные итоги сессии.
  - `session_events(id, session_id, event_type, payload_json, t_ms, created_at)` — детальная телеметрия (вставляется через `executemany` в 1 транзакции).
- **Транспорт (2 эндпоинта):**
  1. `GET /api/v1/bootstrap` (опц. `Authorization: Bearer <token>`) → `{ user, apps, completed_sessions_count, token_created, token? }`.
  2. `POST /api/v1/sessions/submit` (`Authorization: Bearer <token>`) → тело:
     ```json
     {
       "app_id": "my-app",
       "mode_id": "classic",
       "config": {},
       "events": [{ "event_type": "answer", "t_ms": 420, "payload": {} }],
       "summary": { "hitRate": 0.9, "meanTrialTimeMs": 420, "totalErrors": 1 },
       "client_session_id": "optional-uuid-for-idempotency",
       "started_at": "ISO-8601",
       "finished_at": "ISO-8601"
     }
     ```
- **Рекомендуемые ключи `summary`** (для автоматического отображения в `StatsView.tsx`): `hitRate` (`0..1`), `meanTrialTimeMs`, `totalErrors`. Остальные поля свободны.
- **Совместимость:** legacy-эндпоинты (`POST /sessions`, `POST /sessions/{id}/events:batch`, `POST /sessions/{id}/complete`) сохранены для особых стриминговых случаев, но по умолчанию использовать `POST /api/v1/sessions/submit`.

---

## 4. Как добавить новое приложение (4 шага, 3 файла)

1. **Манифест:** добавь объект в `APPS_REGISTRY` в `backend/apps_catalog.py` (обязательные поля: `app_id` в kebab-case, `title`, `version`, `category`, `category_title`, `description`, `modes`, `default_config`). SQL-схему менять **не нужно**.
2. **UI-модуль:** скопируй `frontend/src/apps/_template/Runner.tsx` в `frontend/src/apps/<app_id>/Runner.tsx`. Принимай `AppRunnerProps`, храни состояние и `events` локально в памяти (`useRef`), отправляй результат **1 вызовом `submitSession()`** в конце сессии.
3. **Регистрация:** добавь 1 строку `'<app_id>': <YourRunner>` в `frontend/src/apps/registry.ts` (и, при желании, обнови `PROJECT_MAP.json` → `apps.implemented`).
4. **Проверка:** выполни команды из раздела 6.

---

## 5. Запреты

- Не делать HTTP-запросы на каждый клик/кадр/раунд и не вызывать `GET /auth/me` перед каждым запросом.
- Не импортировать соседние приложения (`../other-app/...`) внутри `frontend/src/apps/<app_id>/`.
- Не менять `backend/main.py` и DDL таблиц ради одного нового приложения (используй `config`/`events`/`summary` JSON).
- Не возвращать `api_token` из эндпоинтов чтения (`bootstrap` с существующим токеном, `user/stats`, `auth/me`).
- Не коммитить `*.db`, `node_modules/`, `frontend/dist/`, `.env`.

---

## 6. Верификация (минимальные команды)

```bash
# 1. Контракты, карта проекта, изоляция приложений (stdlib, как в CI)
python3 -m unittest discover -s tests -v

# 2. Smoke-тест FastAPI-эндпоинтов на временной БД
backend/.venv/bin/python backend/test_api.py

# 3. Проверка типов и сборка фронтенда
cd frontend && npm run build
```

---

## 7. Система пользователей и двойных токенов (Dual Opaque Tokens)

- **Концепция:** два раздельных токена в SQLite без JWT и без лишних запросов на refresh.
  - `full` (TTL 30 мин): полный доступ (`*`), используется для статистики, профиля, смены пароля и управления токенами.
  - `test` (TTL 72 ч): ограниченный доступ (`bootstrap:read`, `sessions:submit`), используется для прохождения тестов без холостых запросов.
  - `guest` (бессрочно): для анонимных посетителей с автосохранением результатов. При регистрации гость апгрейдится на месте без потери сессий (`POST /api/v1/auth/register`).
- **Бюджет запросов:** 0 лишних запросов (`/auth/me` перед запросами не вызывается, кэш в `localStorage['cp_auth']`, проверка срока действия локальная).
