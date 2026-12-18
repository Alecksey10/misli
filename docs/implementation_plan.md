# Архитектурный план для сети-реализатора (`Implementation Blueprint`)

Этот документ служит прямым техническим заданием для нейросети-реализатора при развитии проекта **Misli** (добавление PostgreSQL/NoSQL драйверов, HTTP-сервера, новых модулей-приложений).

---

## 1. Архитектурный каркас: классы и интерфейсы

### Слой контрактов (`backend/contracts.py`)
Единственный модуль, доступный для импорта из `modules/*`:

| Символ | Тип | Назначение |
|---|---|---|
| `UserInfo` | `@dataclass(frozen=True)` | Реляционная сущность пользователя (`user_id`, `display_name`, `metadata`, `created_at`) |
| `AppMeta` | `@dataclass(frozen=True)` | Реляционная метаинформация приложения (`module_id`, `version`, `schema_version`, `config`, `updated_at`) |
| `DataRecord` | `@dataclass(frozen=True)` | JSON-документ приложения, привязанный к `module_id` и `user_id` (`key`, `payload`, `timestamp`) |
| `BatchPayload` | `@dataclass(frozen=True)` | Пакет записи от 1 модуля (для 1 транзакции / 1 сетевого запроса) |
| `BundleRequest` | `@dataclass(frozen=True)` | Запрос на чтение данных по списку `module_ids` + `user_id` + `include_metadata` за 1 вызов |
| `BundleResponse` | `@dataclass(frozen=True)` | Ответ бэкенда: `data` по модулям + опционально `user` и `app_metadata` |
| `StorageProtocol` | `Protocol` | Интерфейс гибридного хранилища (`upsert_user`, `upsert_app_metadata`, `ingest_batch`, `fetch_bundle`, `close`) |
| `CollectorProtocol` | `Protocol` | Интерфейс сборщика модуля (`module_id`, `collect_batch() -> BatchPayload`) |
| `ViewProtocol` | `Protocol` | Опциональный интерфейс отображения (`module_id`, `render(bundle: BundleResponse)`) |

---

## 2. Гибридное хранение данных (SQL Meta + NoSQL/JSONB App Data)

Все данные строго разделены на два логических класса с единой привязкой к `user_id`:

1. **Организационная и мета-информация (PostgreSQL / Реляционные таблицы)**
   - `users(user_id PK, display_name, metadata JSONB, created_at)` — пользователи системы.
   - `app_metadata(module_id PK, version, schema_version, config JSONB, updated_at)` — версии, настройки и параметры приложений.
2. **Данные модулей-приложений (NoSQL / PostgreSQL `JSONB` документы)**
   - `app_documents(id BIGSERIAL PK, module_id FK, user_id FK, record_key, payload JSONB, timestamp)`
   - Индексы:
     - `(module_id, user_id, timestamp DESC)` — выборка истории пользователя за 1 `Index Scan`.
     - `GIN (payload)` — произвольный поиск по JSON-полям без изменения схемы SQL при добавлении новых модулей.
   - Эталонный DDL экспортирован в `backend/storage.py` (`POSTGRES_SCHEMA_DDL`).
   - Для локальной разработки без внешних зависимостей используется `SQLiteHybridStorage` с тем же `StorageProtocol`.

---

## 3. Схема минимизации сетевых запросов (2 запроса на всю сессию)

```text
[ Клиент / Браузер ]                             [ BackendAPI / HTTP ]
        │                                                  │
        │  1. GET/POST /api/v1/bundle                      │
        │     {user_id, module_ids, include_metadata=true} │
        ├─────────────────────────────────────────────────►│ (1 SQL для meta + 1 SQL для данных)
        │◄─────────────────────────────────────────────────┤
        │  BundleResponse (user + app_meta + история)      │
        │                                                  │
        │  [ Локальный цикл в модуле: 0 сетевых запросов ] │
        │  - Плавный рендер (requestAnimationFrame)        │
        │  - Ожидание случайной задержки                   │
        │  - Защита от False Start                         │
        │  - Накопление серии раундов в памяти             │
        │                                                  │
        │  2. POST /api/v1/ingest                          │
        │     BatchPayload (вся сессия / пачка раундов)    │
        ├─────────────────────────────────────────────────►│ (1 транзакция executemany)
        │◄─────────────────────────────────────────────────┤
        │  200 OK {stored: N}                              │
```

**Правила для сети-реализатора:**
- Никаких `POST /trial` на каждый раунд или `POST /event` на нажатие клавиши.
- Никаких отдельных `GET /user`, `GET /app_meta`, `GET /history` — всё объединено в `BundleRequest(include_metadata=True)`.

---

## 4. Модуль `light_sensitivity` — карта классов

Расположение: `modules/light_sensitivity/` (зависит **только** от `backend.contracts`).

- `engine.py`:
  - `RGBColor`: интерполяция цвета (`interpolate`), вычисление перцептивной разницы CIE76 (`delta_e76`) и `delta_rgb`.
  - `TrialConfig`: режим (`"reaction"` | `"threshold"`), `start_color`, `target_color`, случайный `wait_ms`, `shift_duration_ms`, политика защиты от фальстартов (`"fail_round"` | `"reset_wait"`).
  - `TrialResult`: зафиксированный результат раунда (`status`: `"hit"` | `"false_start"` | `"missed"`, `reaction_time_ms`, `detected_delta_e`, `false_start_count`, `false_start_offsets_ms`).
  - `LightSensitivityEngine`: конечный автомат без сетевых вызовов (`start_trial`, `sample_color`, `handle_keypress`, `check_timeout`, `summarize_session`).
- `collector.py`:
  - `LightSensitivityCollector(user_id)`: буферизует раунды или целую сессию (`record_session_from_engine`, `ingest_client_session`), сбрасывает за 1 вызов `collect_batch() -> BatchPayload`.
- `view.py`:
  - `LightSensitivityView`: агрегирует историю пользователя из `BundleResponse` (`render`) и генерирует автономный HTML5/Canvas клиент (`render_interactive_html`), отправляющий **1 POST-запрос** по завершении серии.

---

## 5. Дорожная карта для сети-реализатора (следующие шаги)

1. **PostgreSQL / NoSQL адаптер (`backend/postgres_storage.py`):** реализовать класс `PostgresHybridStorage(StorageProtocol)` на базе `psycopg` (пул соединений + `POSTGRES_SCHEMA_DDL` + `executemany` + `ROW_NUMBER()`). Модули менять не потребуется.
2. **Тонкий HTTP-шлюз (`backend/http_gateway.py`):** добавить ровно 2 эндпоинта поверх `BackendAPI`:
   - `POST /api/v1/bundle` → `api.pull_bundle(...)`
   - `POST /api/v1/ingest` → `api.push(...)`
3. **Новые изолированные модули-тесты:** копировать `modules/_template/`, соблюдая правило: 1 папка = 1 модуль, привязка к `user_id`, 0 перекрёстных импортов, 1 батч на сессию.
