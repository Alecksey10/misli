# Modules — изолированные модули сбора и отображения

Каждый подкаталог `modules/<name>/` полностью автономен:
- **Не импортирует** другие модули `modules.*`.
- **Не обращается** напрямую к `backend.storage` или `backend.registry`.
- Зависит **только** от `backend.contracts`.
- Содержит `module.json` (паспорт), `collector.py` (сбор данных пачкой) и опционально `view.py` (отображение из `BundleResponse`).

## Создание нового модуля
Скопируйте `modules/_template/` в `modules/<your_module>/`, обновите `module.json`, реализуйте `collector.py` (и при необходимости `view.py`), добавьте модуль в `PROJECT_MAP.json`.
