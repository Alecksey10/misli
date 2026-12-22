import type { AppManifest } from '../contract';

export const contourClosureManifest: AppManifest = {
  app_id: 'contour-closure',
  title: 'Восстановление контура и графиков',
  version: '1.0.0',
  category: 'spatial-nav',
  category_title: '1. Навигация и геометрия',
  description: 'Тест моторной точности и зрительно-пространственной реконструкции по принципу закрытия (closure). Пользователь восстанавливает скрытую прозрачностью часть симметричных фигур или рандомизированных графиков функций.',
  modes: [
    { mode_id: 'standard', title: 'Стандартная батарея (комплексный микс)' },
    { mode_id: 'symmetric-shapes', title: 'Симметричные и плоские фигуры' },
    { mode_id: 'function-graphs', title: 'Графики функций (рандомизированные)' },
    { mode_id: 'timed-challenge', title: 'Спринт на время' },
  ],
  default_config: {
    trials_count: 8,
    is_timed: false,
    time_limit_sec: 45,
  },
};
