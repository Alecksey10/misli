# Backend — хранение, изоляция модулей, пакетная отдача

`backend/` отвечает **только** за:
1. Хранение данных (`storage.py`)
2. Изоляцию модулей (`registry.py`, `contracts.py`)
3. Пакетный приём и отдачу данных за минимум запросов (`api.py`)

## Быстрая карта
- `contracts.py` — единственное, что разрешено импортировать модулям (`DataRecord`, `BatchPayload`, `BundleRequest`, `BundleResponse`, `CollectorProtocol`, `ViewProtocol`).
- `storage.py` — SQLite WAL-хранилище: `ingest_batch(batch)` (1 транзакция) и `fetch_bundle(request)` (1 запрос).
- `registry.py` — изолированная регистрация модулей по `module_id` и сбор/выдача без кросс-связей.
- `api.py` — единый фасад `BackendAPI` (`push`, `pull_bundle`, `collect_and_store_all`).
