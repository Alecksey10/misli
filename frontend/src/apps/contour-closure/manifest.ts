import type { AppManifest } from '../contract';

export const contourClosureManifest: AppManifest = {
  app_id: 'contour-closure',
  title: 'Восстановление контура и графиков',
  version: '2.0.0',
  category: 'spatial-nav',
  category_title: '1. Навигация и геометрия',
  description:
    'Тест моторной точности и зрительно-пространственной реконструкции по истинному принципу замыкания (closure). Скрытый фрагмент (до 40% длины) полностью отсутствует во время выполнения и открывается только в итогах для наглядного сравнения.',
  modes: [
    { mode_id: 'standard', title: 'Стандартная батарея (фигуры + графики)' },
    { mode_id: 'symmetric-shapes', title: 'Геометрические фигуры' },
    { mode_id: 'function-graphs', title: 'Графики функций (sin, cos, полиномы)' },
    { mode_id: 'timed-challenge', title: 'Спринт на время' },
  ],
  default_config: {
    trials_count: 8,
    is_timed: false,
    time_limit_sec: 60,
  },
};
