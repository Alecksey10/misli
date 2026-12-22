"""Реестр метаданных приложений платформы Misli (single source of truth).

Чтобы добавить новое приложение в каталог, добавьте запись в APPS_REGISTRY
и зарегистрируйте его React-компонент в frontend/src/apps/registry.ts.
Схема SQL при этом не меняется — config/events/summary хранятся как JSON.
"""

from __future__ import annotations

from typing import Any, Dict, List

APPS_REGISTRY: List[Dict[str, Any]] = [
    {
        "app_id": "spatial-kbd-nav",
        "title": "Пространственная навигация (Клавиатура)",
        "version": "1.0.0",
        "category": "spatial-nav",
        "category_title": "1. Навигация в пространстве",
        "description": "Оценка скорости освоения пространства и моторной точности через комбинации клавиш (QWAS, NumPad, сетка 16 клавиш и кастомные пресеты). Измеряет время реакции, точность, ошибки и отмены.",
        "modes": [
            {"mode_id": "standard", "title": "Стандартный спринт (20 целей)"},
            {"mode_id": "endless", "title": "Бесконечный режим (на время)"},
        ],
        "default_config": {
            "preset_name": "qwas-4",
            "trial_count": 10,
            "target_radius_norm": 0.08,
        },
    },
    {
        "app_id": "color-discrimination",
        "title": "Различение цветов и оттенков",
        "version": "1.1.0",
        "category": "color-vision",
        "category_title": "6. Проверка различения цветов",
        "description": "Научный тест дифференциальной чувствительности зрительной коры: адаптивная матрица плиток, лестничный поиск порога восприятия Just-Noticeable Difference (CIE76 Delta-E) и времени сенсорной реакции.",
        "modes": [
            {"mode_id": "adaptive-matrix-jnd", "title": "Адаптивная матрица (порог Delta-E)"},
            {"mode_id": "fast-sprint", "title": "Цветовой спринт (на скорость)"},
        ],
        "default_config": {"grid_size": 4, "total_trials": 15},
    },
    {
        "app_id": "geometric-kinematics",
        "title": "Геометрическая кинематика: падение стержней",
        "version": "1.0.0",
        "category": "spatial-nav",
        "category_title": "1. Навигация и геометрия",
        "description": "Интуитивное предсказание траектории и точки касания падающих твердых тел: прямые стержни, L-образные скобы, дуги и изогнутые рычаги при опрокидывании вокруг опоры.",
        "modes": [
            {"mode_id": "falling-rod-kinematics", "title": "Прогноз точки касания"},
            {"mode_id": "bent-brackets", "title": "Сложные изломы и кронштейны"},
        ],
        "default_config": {"shapes_count": 8},
    },
    {
        "app_id": "center-of-mass",
        "title": "Физическая интуиция: центр масс и балансировка",
        "version": "1.0.0",
        "category": "logic",
        "category_title": "7. Физика и логика",
        "description": "Интуитивный поиск центра тяжести произвольных 2D многоугольников, составных тел с неравномерной массой и невыпуклых фигур. Интерактивная симуляция опрокидывающего момента на опоре.",
        "modes": [
            {"mode_id": "polygon-centroid-balance", "title": "Баланс на острие иглы"},
            {"mode_id": "hollow-concave", "title": "Невыпуклые тела и пустоты"},
        ],
        "default_config": {"bodies_count": 8, "balance_tolerance_px": 14},
    },
    {
        "app_id": "language-context",
        "title": "Различение контекстов и лексики",
        "version": "1.0.0",
        "category": "language",
        "category_title": "2. Знание языка",
        "description": "Тестирование семантического понимания и различения многозначных слов в зависимости от контекста предложения.",
        "modes": [{"mode_id": "classic", "title": "Классический тест"}],
        "default_config": {"item_count": 10},
    },
    {
        "app_id": "visual-scene-analysis",
        "title": "Анализ сцены и поиск аномалий",
        "version": "1.0.0",
        "category": "visual-scene",
        "category_title": "3. Понимание происходящего на экране",
        "description": "Поиск объектов, определение цвета (например, неба), обнаружение аномалий и точное позиционирование элементов.",
        "modes": [{"mode_id": "spot_anomaly", "title": "Поиск аномалий"}],
        "default_config": {"difficulty": "medium"},
    },
    {
        "app_id": "working-memory",
        "title": "Проверка рабочей памяти",
        "version": "1.0.0",
        "category": "memory",
        "category_title": "4. Проверка памяти",
        "description": "Запоминание и воспроизведение последовательностей символов, позиций или паттернов с нарастающей сложностью.",
        "modes": [{"mode_id": "span_test", "title": "Тест объёма памяти"}],
        "default_config": {"start_span": 3},
    },
    {
        "app_id": "reaction-speed",
        "title": "Скорость сложной реакции",
        "version": "1.0.0",
        "category": "reaction",
        "category_title": "5. Проверка скорости реакции",
        "description": "Измерение времени простой и дифференцированной реакции на визуальные и звуковые стимулы.",
        "modes": [{"mode_id": "choice_reaction", "title": "Реакция выбора"}],
        "default_config": {"stimulus_count": 15},
    },
    {
        "app_id": "logic-patterns",
        "title": "Логические тесты и паттерны",
        "version": "1.0.0",
        "category": "logic",
        "category_title": "7. Логические тесты",
        "description": "Прогрессивные матрицы Равена, дедуктивные задачи и поиск закономерностей в рядах.",
        "modes": [{"mode_id": "matrix_series", "title": "Матрицы"}],
        "default_config": {"question_count": 8},
    },
    {
        "app_id": "function-memory",
        "title": "Память на функции",
        "version": "2.0.0",
        "category": "memory",
        "category_title": "4. Проверка памяти",
        "description": "Запомните график функции (синусоиды, полиномы, гармоники, ломаные, гауссианы, затухающие колебания) и воспроизведите его по памяти, достройте скрытую часть или узнайте среди 4 вариантов. На сервере сохраняются только итоговые метрики без координат кривых.",
        "modes": [
            {"mode_id": "memory-draw", "title": "Воспроизведение по памяти"},
            {"mode_id": "continuation", "title": "Дорисовывание графика"},
            {"mode_id": "recognition", "title": "Узнавание (4 варианта)"},
        ],
        "default_config": {
            "mode_id": "memory-draw",
            "difficulty": "medium",
            "trial_count": 5,
            "show_duration_sec": 4,
            "delay_sec": 0,
        },
    },
    {
        "app_id": "pattern-generator",
        "title": "Генератор паттернов",
        "version": "0.1.0",
        "category": "creative",
        "category_title": "8. Креативность и генерация",
        "description": "Инструмент для генерации и визуализации различных паттернов.",
        "modes": [{"mode_id": "standard", "title": "Стандартный режим"}],
        "default_config": {"complexity": "normal"},
    },
    {
        "app_id": "contour-closure",
        "title": "Восстановление контура и графиков",
        "version": "2.0.0",
        "category": "spatial-nav",
        "category_title": "1. Навигация и геометрия",
        "description": "Тест моторной точности и зрительно-пространственной реконструкции по истинному принципу замыкания (closure). Скрытый фрагмент (до 40% длины) полностью отсутствует во время выполнения и открывается только в итогах для наглядного сравнения.",
        "modes": [
            {"mode_id": "standard", "title": "Стандартная батарея (фигуры + графики)"},
            {"mode_id": "symmetric-shapes", "title": "Геометрические фигуры"},
            {"mode_id": "function-graphs", "title": "Графики функций (sin, cos, полиномы)"},
            {"mode_id": "timed-challenge", "title": "Спринт на время"},
        ],
        "default_config": {
            "trials_count": 8,
            "is_timed": False,
            "time_limit_sec": 60,
        },
    },
]

APPS_BY_ID: Dict[str, Dict[str, Any]] = {app["app_id"]: app for app in APPS_REGISTRY}
