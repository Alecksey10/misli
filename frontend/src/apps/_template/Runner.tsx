import React, { useRef, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import type { AppRunnerProps, SessionEvent } from '../contract';

/**
 * Эталонный минимальный шаблон приложения Misli.
 *
 * Контракт:
 * - Во время прохождения: 0 сетевых запросов (вся логика и буфер в памяти).
 * - При завершении: 1 запрос POST /api/v1/sessions/submit через submitSession().
 * - Запрещено импортировать соседние приложения из src/apps/<other>/.
 */
export const TemplateAppRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [phase, setPhase] = useState<'config' | 'playing' | 'summary'>('config');
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const sessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');
  const startPerfRef = useRef<number>(0);
  const eventsRef = useRef<SessionEvent[]>([]);

  const handleStart = () => {
    sessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    startPerfRef.current = performance.now();
    eventsRef.current = [
      { event_type: 'session_started', t_ms: 0, payload: { mode: appManifest.modes[0]?.mode_id } },
    ];
    setSyncError(null);
    setPhase('playing');
  };

  const handleFinish = async () => {
    const durationMs = Math.round(performance.now() - startPerfRef.current);
    eventsRef.current.push({
      event_type: 'session_completed',
      t_ms: durationMs,
      payload: {},
    });

    const resultSummary = {
      hitRate: 1.0,
      meanTrialTimeMs: durationMs,
      totalErrors: 0,
    };
    setSummary(resultSummary);
    setPhase('summary');

    try {
      await submitSession({
        app_id: appManifest.app_id,
        mode_id: appManifest.modes[0]?.mode_id ?? 'default',
        config: appManifest.default_config,
        events: eventsRef.current,
        summary: resultSummary,
        client_session_id: sessionIdRef.current,
        started_at: startedAtRef.current,
        finished_at: new Date().toISOString(),
      });
    } catch (err) {
      console.error('Failed to submit session', err);
      setSyncError('Не удалось сохранить результат на сервере.');
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <button onClick={onBack} className="flex items-center space-x-2 text-slate-400 hover:text-white mb-6 transition">
        <ArrowLeft className="w-4 h-4" />
        <span>Назад к каталогу</span>
      </button>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8">
        <h1 className="text-2xl font-bold text-white mb-2">{appManifest.title}</h1>
        <p className="text-slate-400 mb-6">{appManifest.description}</p>

        {phase === 'config' && (
          <button
            onClick={handleStart}
            className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl flex items-center space-x-2"
          >
            <Play className="w-4 h-4" />
            <span>Начать</span>
          </button>
        )}

        {phase === 'playing' && (
          <button
            onClick={handleFinish}
            className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl"
          >
            Завершить и отправить 1 батчем
          </button>
        )}

        {phase === 'summary' && summary && (
          <div className="space-y-2 text-slate-300">
            <div>Время: {summary.meanTrialTimeMs} мс</div>
            {syncError && <div className="text-amber-400 text-sm">{syncError}</div>}
          </div>
        )}
      </div>
    </div>
  );
};
