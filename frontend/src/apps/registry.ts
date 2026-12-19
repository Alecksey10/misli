import type { ComponentType } from 'react';
import type { AppRunnerProps } from './contract';
import { SpatialKbdRunner } from './spatial-kbd-nav/Runner';

/**
 * Реестр реализованных приложений (frontend).
 *
 * Чтобы подключить новое приложение:
 * 1. Скопируйте src/apps/_template/Runner.tsx -> src/apps/<app_id>/Runner.tsx
 * 2. Добавьте 1 строку ниже: '<app_id>': <YourRunner>
 * 3. Добавьте метаданные в backend/apps_catalog.py
 */
export const APP_RUNNERS: Record<string, ComponentType<AppRunnerProps>> = {
  'spatial-kbd-nav': SpatialKbdRunner,
};
