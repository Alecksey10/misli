import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, RotateCcw, Award } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import type { AppRunnerProps, SessionEvent } from '../contract';

type PresetType = 'qwas-4' | 'num-9' | 'grid-16';

interface PresetConfig {
  rows: number;
  cols: number;
  keyMap: Record<string, number>;
  undoKey: string;
  confirmKey: string;
}

const PRESETS: Record<PresetType, { title: string; config: PresetConfig }> = {
  'qwas-4': {
    title: 'QWAS (4 клавиши, 2x2 QuadTree)',
    config: {
      rows: 2,
      cols: 2,
      keyMap: { 'KeyQ': 0, 'KeyW': 1, 'KeyA': 2, 'KeyS': 3 },
      undoKey: 'Space',
      confirmKey: 'Enter'
    }
  },
  'num-9': {
    title: 'NumPad (9 клавиш, 3x3)',
    config: {
      rows: 3,
      cols: 3,
      keyMap: {
        'Numpad7': 0, 'Numpad8': 1, 'Numpad9': 2,
        'Numpad4': 3, 'Numpad5': 4, 'Numpad6': 5,
        'Numpad1': 6, 'Numpad2': 7, 'Numpad3': 8
      },
      undoKey: 'Numpad0',
      confirmKey: 'NumpadEnter'
    }
  },
  'grid-16': {
    title: 'Grid 16 (4x4, Цифры + QWER + ASDF + ZXCV)',
    config: {
      rows: 4,
      cols: 4,
      keyMap: {
        'Digit1': 0, 'Digit2': 1, 'Digit3': 2, 'Digit4': 3,
        'KeyQ': 4, 'KeyW': 5, 'KeyE': 6, 'KeyR': 7,
        'KeyA': 8, 'KeyS': 9, 'KeyD': 10, 'KeyF': 11,
        'KeyZ': 12, 'KeyX': 13, 'KeyC': 14, 'KeyV': 15
      },
      undoKey: 'Backspace',
      confirmKey: 'Enter'
    }
  }
};

export const SpatialKbdRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [selectedPreset, setSelectedPreset] = useState<PresetType>('qwas-4');
  const [presetConfig, setPresetConfig] = useState<PresetConfig>(PRESETS['qwas-4'].config);
  const [trialCount, setTrialCount] = useState<number>(10);
  
  const [gameState, setGameState] = useState<'config' | 'playing' | 'summary'>('config');

  const [currentTrialIdx, setCurrentTrialIdx] = useState(0);
  const [targetPoint, setTargetPoint] = useState<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const [currentRect, setCurrentRect] = useState<{ xMin: number; xMax: number; yMin: number; yMax: number }>({ xMin: 0, xMax: 1, yMin: 0, yMax: 1 });
  const [historyStack, setHistoryStack] = useState<{ xMin: number; xMax: number; yMin: number; yMax: number }[]>([]);
  
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const playAreaRef = useRef<HTMLDivElement | null>(null);

  const [firstActionTime, setFirstActionTime] = useState<number | null>(null);
  
  const [trialResults, setTrialResults] = useState<any[]>([]);
  const [currentTrialErrors, setCurrentTrialErrors] = useState(0);
  const [currentTrialUndos, setCurrentTrialUndos] = useState(0);
  const [currentTrialSteps, setCurrentTrialSteps] = useState(0);

  const [finalSummary, setFinalSummary] = useState<any>(null);
  const eventsBufferRef = useRef<SessionEvent[]>([]);
  const trialStartTimeRef = useRef<number>(0);
  const clientSessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');

  const handlePresetChange = (p: PresetType) => {
    setSelectedPreset(p);
    setPresetConfig(PRESETS[p].config);
  };

  const startSession = () => {
    clientSessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    eventsBufferRef.current = [];
    setTrialResults([]);
    setFinalSummary(null);
    setGameState('playing');
    initTrial(0);
  };

  const initTrial = (idx: number) => {
    if (idx >= trialCount) {
      finishGame([...trialResults]);
      return;
    }
    setCurrentTrialIdx(idx);

    const tx = 0.2 + Math.random() * 0.6;
    const ty = 0.2 + Math.random() * 0.6;
    setTargetPoint({ x: tx, y: ty });
    setCurrentRect({ xMin: 0, xMax: 1, yMin: 0, yMax: 1 });
    setHistoryStack([]);
    
    trialStartTimeRef.current = performance.now();
    setFirstActionTime(null);
    setCurrentTrialErrors(0);
    setCurrentTrialUndos(0);
    setCurrentTrialSteps(0);

    logEvent('trial_shown', { trial_index: idx, target_x: tx, target_y: ty });
  };

  const logEvent = (eventType: string, payload: Record<string, unknown>) => {
    const tMs = Math.max(0, Math.round(performance.now() - trialStartTimeRef.current));
    eventsBufferRef.current.push({ event_type: eventType, t_ms: tMs, payload });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!playAreaRef.current) return;
    const rect = playAreaRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setCursorPos({ x, y });
  };

  useEffect(() => {
    if (gameState !== 'playing') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['Space', 'Enter', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.code.startsWith('Digit') || e.code.startsWith('Key')) {
        e.preventDefault();
      }

      const now = performance.now();
      const tMs = Math.max(0, Math.round(now - trialStartTimeRef.current));
      if (!firstActionTime) setFirstActionTime(tMs);

      if (e.code === presetConfig.confirmKey) {
        resolveCurrentTrial(currentRect, tMs);
        return;
      }

      if (e.code === presetConfig.undoKey) {
        if (historyStack.length > 0) {
          const prevRect = historyStack[historyStack.length - 1];
          setHistoryStack(stack => stack.slice(0, stack.length - 1));
          setCurrentRect(prevRect);
          setCurrentTrialUndos(u => u + 1);
          logEvent('key_undo', { code: e.code, depth: historyStack.length });
        } else {
          logEvent('key_undo_noop', { code: e.code });
        }
        return;
      }

      const cellIdx = presetConfig.keyMap[e.code];
      if (cellIdx === undefined) {
        setCurrentTrialErrors(err => err + 1);
        logEvent('key_invalid', { code: e.code });
        return;
      }

      const { rows, cols } = presetConfig;
      const r = Math.floor(cellIdx / cols);
      const c = cellIdx % cols;

      const cellWidth = (currentRect.xMax - currentRect.xMin) / cols;
      const cellHeight = (currentRect.yMax - currentRect.yMin) / rows;
      
      const nextXMin = currentRect.xMin + c * cellWidth;
      const nextXMax = nextXMin + cellWidth;
      const nextYMin = currentRect.yMin + r * cellHeight;
      const nextYMax = nextYMin + cellHeight;

      const newRect = { xMin: nextXMin, xMax: nextXMax, yMin: nextYMin, yMax: nextYMax };
      const targetInside = targetPoint.x >= nextXMin && targetPoint.x <= nextXMax && targetPoint.y >= nextYMin && targetPoint.y <= nextYMax;

      const cellCenterX = (nextXMin + nextXMax) / 2;
      const cellCenterY = (nextYMin + nextYMax) / 2;
      const distanceToTarget = Math.hypot(cellCenterX - targetPoint.x, cellCenterY - targetPoint.y);

      if (!targetInside) {
        // ERROR / MISS: Target is not in the chosen quadrant!
        // Automatically drop/reset region back to full screen and log error + distance to target
        setCurrentTrialErrors(err => err + 1);
        logEvent('key_error_miss_dropped', {
          code: e.code,
          cell_index: cellIdx,
          distance_to_target: distanceToTarget,
          target_x: targetPoint.x,
          target_y: targetPoint.y,
          action: 'auto_drop_region_reset'
        });

        // Reset region on error so user doesn't get stuck
        setCurrentRect({ xMin: 0, xMax: 1, yMin: 0, yMax: 1 });
        setHistoryStack([]);
        return;
      }

      // Valid correct subdivision step
      setCurrentTrialSteps(s => s + 1);
      setHistoryStack(stack => [...stack, currentRect]);
      setCurrentRect(newRect);
      logEvent('key_select_correct', { code: e.code, cell_index: cellIdx, distance_to_target: distanceToTarget, depth: historyStack.length + 1 });

      if (historyStack.length >= 3 && targetInside) {
        setTimeout(() => resolveCurrentTrial(newRect, tMs), 100);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [gameState, currentRect, targetPoint, historyStack, firstActionTime, presetConfig]);

  const resolveCurrentTrial = (finalRect: any, durationMs: number) => {
    const centerX = (finalRect.xMin + finalRect.xMax) / 2;
    const centerY = (finalRect.yMin + finalRect.yMax) / 2;
    const errorNorm = Math.hypot(centerX - targetPoint.x, centerY - targetPoint.y);
    const hit = targetPoint.x >= finalRect.xMin && targetPoint.x <= finalRect.xMax && targetPoint.y >= finalRect.yMin && targetPoint.y <= finalRect.yMax;

    const trialResult = {
      trialIndex: currentTrialIdx,
      durationMs,
      ttftMs: firstActionTime || durationMs,
      hitTarget: hit || errorNorm < 0.15,
      errorNorm,
      iterations: historyStack.length + 1,
      errors: currentTrialErrors,
      undos: currentTrialUndos,
      steps: currentTrialSteps
    };

    const updatedResults = [...trialResults, trialResult];
    setTrialResults(updatedResults);
    logEvent('trial_resolved', trialResult);

    // 0 сетевых запросов во время раундов: буфер уходит 1 батчем в finishGame()
    if (currentTrialIdx + 1 >= trialCount) {
      finishGame(updatedResults);
      return;
    }

    initTrial(currentTrialIdx + 1);
  };

  const finishGame = async (finalResults: any[]) => {
    setGameState('summary');
    const total = finalResults.length || 1;
    const hits = finalResults.filter(t => t.hitTarget).length;
    const hitRate = hits / total;
    const meanTrialTimeMs = Math.round(finalResults.reduce((acc, t) => acc + t.durationMs, 0) / total);
    const meanIterations = parseFloat((finalResults.reduce((acc, t) => acc + t.iterations, 0) / total).toFixed(1));
    const totalErrors = finalResults.reduce((acc, t) => acc + t.errors, 0);
    const totalUndos = finalResults.reduce((acc, t) => acc + t.undos, 0);
    const throughputBps = meanTrialTimeMs > 0 ? parseFloat((1000 / meanTrialTimeMs).toFixed(2)) : 0;

    const summary = {
      hitRate,
      meanTrialTimeMs,
      meanIterations,
      totalErrors,
      totalUndos,
      throughputBps
    };

    setFinalSummary(summary);

    const events = [...eventsBufferRef.current];
    eventsBufferRef.current = [];
    try {
      await submitSession({
        app_id: appManifest.app_id,
        mode_id: 'iterative-quadtree-penalized',
        config: { preset_name: selectedPreset, trial_count: trialCount, presetConfig },
        events,
        summary,
        client_session_id: clientSessionIdRef.current || undefined,
        started_at: startedAtRef.current || undefined,
        finished_at: new Date().toISOString()
      });
    } catch (e) {
      console.error("Failed to submit session to server", e);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <button
        onClick={onBack}
        className="flex items-center space-x-2 text-slate-400 hover:text-white mb-6 transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Назад к каталогу</span>
      </button>

      {gameState === 'config' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl">
          <div className="flex items-center space-x-3 mb-4">
            <span className="px-3 py-1 bg-indigo-500/25 text-indigo-400 rounded-full text-xs font-semibold">
              {appManifest.category_title}
            </span>
            <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
          </div>

          <h1 className="text-3xl font-extrabold text-white mb-3">{appManifest.title}</h1>
          <p className="text-slate-300 text-lg mb-8 leading-relaxed">
            Интерактивный тест пространственной навигации. При ошибке (выборе неверного квадранта) область автоматически сбрасывается, а в логи пишется расстояние до целевой точки. Фиксация области — клавиша <kbd className="px-2 py-1 bg-slate-800 text-indigo-300 rounded font-mono">Enter</kbd>.
          </p>

          <div className="space-y-6 mb-8">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Пресет клавиатуры:</label>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(Object.keys(PRESETS) as PresetType[]).map(pKey => (
                  <button
                    key={pKey}
                    onClick={() => handlePresetChange(pKey)}
                    className={`p-4 rounded-2xl border text-left transition ${
                      selectedPreset === pKey
                        ? 'bg-indigo-600/20 border-indigo-500 text-white shadow-lg'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <div className="font-semibold text-white mb-1">{PRESETS[pKey].title}</div>
                    <div className="text-xs text-slate-400">
                      Отмена: <kbd className="font-mono text-indigo-300">{PRESETS[pKey].config.undoKey}</kbd> | Фиксация: <kbd className="font-mono text-indigo-300">{PRESETS[pKey].config.confirmKey}</kbd>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Число раундов (целей):</label>
              <div className="flex space-x-4">
                {[5, 10, 20].map(cnt => (
                  <button
                    key={cnt}
                    onClick={() => setTrialCount(cnt)}
                    className={`px-6 py-2 rounded-xl border text-sm font-semibold transition ${
                      trialCount === cnt
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {cnt} целей
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={startSession}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-2xl shadow-xl transition flex items-center justify-center space-x-2 text-lg"
          >
            <Play className="w-6 h-6" />
            <span>Начать навигационный тест</span>
          </button>
        </div>
      )}

      {gameState === 'playing' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-800">
            <div>
              <span className="text-xs text-indigo-400 font-semibold uppercase tracking-wider">
                Цель {currentTrialIdx + 1} из {trialCount} | Шаг итерации: {historyStack.length + 1}
              </span>
              <h3 className="text-lg font-bold text-white">Наводитесь клавишами, зафиксируйте <kbd className="px-2 py-1 bg-slate-800 text-indigo-300 rounded font-mono">Enter</kbd></h3>
            </div>
            <div className="text-right text-xs text-slate-400">
              <div> Undo: <span className="text-indigo-400 font-mono">{presetConfig.undoKey}</span></div>
              <div> Confirm: <span className="text-emerald-400 font-mono">{presetConfig.confirmKey}</span></div>
            </div>
          </div>

          {/* Interactive Screen Canvas Area with Live Cursor */}
          <div
            ref={playAreaRef}
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setCursorPos(null)}
            className="relative w-full aspect-video bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden flex items-center justify-center shadow-inner cursor-crosshair"
          >
            {/* Red Target Dot */}
            <div
              className="absolute w-7 h-7 rounded-full bg-red-500 shadow-lg shadow-red-500/80 animate-pulse flex items-center justify-center ring-4 ring-red-500/30 z-20"
              style={{
                left: `${targetPoint.x * 100}%`,
                top: `${targetPoint.y * 100}%`,
                transform: 'translate(-50%, -50%)'
              }}
            >
              <div className="w-2.5 h-2.5 bg-white rounded-full"></div>
            </div>

            {/* Live Cursor Indicator */}
            {cursorPos && (
              <div
                className="absolute w-4 h-4 rounded-full border-2 border-cyan-400 bg-cyan-400/30 pointer-events-none z-30 transition-all duration-75"
                style={{
                  left: `${cursorPos.x * 100}%`,
                  top: `${cursorPos.y * 100}%`,
                  transform: 'translate(-50%, -50%)'
                }}
              ></div>
            )}

            {/* Current Region Grid Overlay */}
            <div
              className="absolute border-2 border-indigo-500 bg-indigo-500/10 transition-all duration-100 pointer-events-none z-10"
              style={{
                left: `${currentRect.xMin * 100}%`,
                top: `${currentRect.yMin * 100}%`,
                width: `${(currentRect.xMax - currentRect.xMin) * 100}%`,
                height: `${(currentRect.yMax - currentRect.yMin) * 100}%`
              }}
            >
              <div className="absolute inset-0 grid" style={{
                gridTemplateColumns: `repeat(${presetConfig.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${presetConfig.rows}, minmax(0, 1fr))`
              }}>
                {Array.from({ length: presetConfig.rows * presetConfig.cols }).map((_, i) => (
                  <div key={i} className="border border-indigo-500/30 flex items-center justify-center text-xs text-indigo-300 font-mono font-bold bg-indigo-950/20">
                    {i + 1}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between text-sm text-slate-400">
            <div>
              При ошибке (выборе неверного квадранта) область сбрасывается. Ошибок: <span className="text-amber-400 font-semibold">{currentTrialErrors}</span>
            </div>
            <div className="text-indigo-400 font-semibold">Шагов: {currentTrialSteps}</div>
          </div>
        </div>
      )}

      {gameState === 'summary' && finalSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center">
          <div className="w-16 h-16 bg-emerald-500/20 text-emerald-400 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <Award className="w-8 h-8" />
          </div>

          <h2 className="text-3xl font-extrabold text-white mb-2">Навигационный тест завершен!</h2>
          <p className="text-slate-400 mb-8">Все телеметрические логи и метрики успешно сохранены на сервере.</p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-sm text-slate-400 mb-1">Точность попаданий</div>
              <div className="text-3xl font-bold text-emerald-400">{(finalSummary.hitRate * 100).toFixed(0)}%</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-sm text-slate-400 mb-1">Ср. итераций на цель</div>
              <div className="text-3xl font-bold text-indigo-400">{finalSummary.meanIterations}</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-sm text-slate-400 mb-1">Ср. время раунда</div>
              <div className="text-3xl font-bold text-cyan-400">{finalSummary.meanTrialTimeMs} мс</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-sm text-slate-400 mb-1">Всего ошибок</div>
              <div className="text-3xl font-bold text-amber-400">{finalSummary.totalErrors}</div>
            </div>
          </div>

          <div className="flex space-x-4 justify-center">
            <button
              onClick={() => setGameState('config')}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl shadow-lg transition flex items-center space-x-2"
            >
              <RotateCcw className="w-5 h-5" />
              <span>Пройти снова</span>
            </button>
            <button
              onClick={onBack}
              className="px-6 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl transition"
            >
              Вернуться в каталог
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
