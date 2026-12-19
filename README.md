# Misli — Когнитивная платформа метрик

Модульная платформа для проведения интерактивных когнитивных тестов с привязкой к пользователю, сбором телеметрии и минимальным числом HTTP-запросов.

- **Backend:** FastAPI + SQLite (`backend/main.py`, `backend/apps_catalog.py`, `backend/contracts.py`)
- **Frontend:** React 18 + Vite + TypeScript (`frontend/`)
- **Proxy:** Node.js Express (`frontend-server/server.js`)

## Быстрый старт

```bash
./install_all.sh
./run_all.sh
```

- Каталог и приложения: `http://localhost:3000`
- Swagger UI бэкенда: `http://localhost:8000/docs`

## Навигация для ИИ-агентов (Hermes и др.)

| Файл | Назначение |
|---|---|
| [`docs/hermes_map.md`](docs/hermes_map.md) | Главная навигационная карта, правила изоляции и быстрый старт |
| [`PROJECT_MAP.json`](PROJECT_MAP.json) | Машиночитаемый индекс файлов, API, таблиц и команд |
| [`docs/app_contract.md`](docs/app_contract.md) | Полная спецификация минимального контракта данных и хранения |

## Минимальный бюджет запросов

| Сценарий | Было | Стало |
|---|---|---|
| Загрузка + каталог приложений | 3 запроса | **1** (`GET /api/v1/bootstrap`) |
| Сессия из 10 раундов | 24 запроса | **1** (`POST /api/v1/sessions/submit`) |
| **Итого** | **27** | **2** |

## Проверки

```bash
python3 -m unittest discover -s tests -v
backend/.venv/bin/python backend/test_api.py
cd frontend && npm run build
```
