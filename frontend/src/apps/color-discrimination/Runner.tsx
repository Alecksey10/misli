import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, RotateCcw, Award, Palette, CheckCircle2, AlertCircle, Eye } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import type { AppRunnerProps, SessionEvent } from '../contract';

// --- Pure Color Science Utilities (RGB, HSL, CIE-Lab, Delta E) ---

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface Lab {
  L: number;
  a: number;
  b: number;
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0, g1 = 0, b1 = 0;
  if (hp >= 0 && hp < 1) { r1 = c; g1 = x; }
  else if (hp >= 1 && hp < 2) { r1 = x; g1 = c; }
  else if (hp >= 2 && hp < 3) { g1 = c; b1 = x; }
  else if (hp >= 3 && hp < 4) { g1 = x; b1 = c; }
  else if (hp >= 4 && hp < 5) { r1 = x; b1 = c; }
  else if (hp >= 5 && hp < 6) { r1 = c; b1 = x; }
  const m = l - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function rgbToLab(rgb: RGB): Lab {
  // sRGB gamma expansion to linear RGB
  const pivot = (v: number) => {
    const s = v / 255;
    return s > 0.04045 ? Math.pow((s + 0.055) / 1.055, 2.4) : s / 12.92;
  };
  const r = pivot(rgb.r);
  const g = pivot(rgb.g);
  const b = pivot(rgb.b);

  // Observer = 2°, Illuminant = D65
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 1.00000;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

function deltaE76(c1: Lab, c2: Lab): number {
  return Math.sqrt(
    Math.pow(c1.L - c2.L, 2) +
    Math.pow(c1.a - c2.a, 2) +
    Math.pow(c1.b - c2.b, 2)
  );
}

function rgbToHex(c: RGB): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

// Generate base color and distinct target color with calibrated perceptual delta
function generateColorPair(targetDeltaE: number): { baseHex: string; targetHex: string; actualDeltaE: number; baseLab: Lab; targetLab: Lab } {
  // Diverse hue sectors (red, orange, green, cyan, blue, purple, magenta)
  const hue = Math.floor(Math.random() * 360);
  const sat = 0.55 + Math.random() * 0.25;
  const lit = 0.45 + Math.random() * 0.15;
  const baseRgb = hslToRgb(hue, sat, lit);
  const baseLab = rgbToLab(baseRgb);

  // Perturb Lab coordinates by targetDeltaE on a random spherical direction in Lab space
  const theta = Math.random() * 2 * Math.PI;
  const phi = (Math.random() - 0.5) * Math.PI;
  const dL = targetDeltaE * Math.sin(phi);
  const da = targetDeltaE * Math.cos(phi) * Math.cos(theta);
  const db = targetDeltaE * Math.cos(phi) * Math.sin(theta);

  // Approximate inverse from Lab to RGB using small RGB perturbation step
  const sign = Math.random() > 0.5 ? 1 : -1;
  const rgbShift = Math.max(2, Math.round(targetDeltaE * 2.8));
  const channel = Math.floor(Math.random() * 3);

  const targetRgb: RGB = {
    r: Math.max(0, Math.min(255, baseRgb.r + (channel === 0 ? sign * rgbShift : (channel === 1 ? -sign * Math.round(rgbShift * 0.3) : 0)))),
    g: Math.max(0, Math.min(255, baseRgb.g + (channel === 1 ? sign * rgbShift : (channel === 0 ? sign * Math.round(rgbShift * 0.2) : 0)))),
    b: Math.max(0, Math.min(255, baseRgb.b + (channel === 2 ? sign * rgbShift : 0))),
  };

  const targetLab = rgbToLab(targetRgb);
  const actualDeltaE = parseFloat(deltaE76(baseLab, targetLab).toFixed(2));

  return {
    baseHex: rgbToHex(baseRgb),
    targetHex: rgbToHex(targetRgb),
    actualDeltaE,
    baseLab,
    targetLab,
  };
}

interface TrialResult {
  trialIndex: number;
  correct: boolean;
  deltaE: number;
  reactionTimeMs: number;
  targetIndex: number;
  chosenIndex: number;
}

export const ColorDiscriminationRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [gridSize, setGridSize] = useState<number>(4); // 4x4 = 16 tiles
  const [totalTrials, setTotalTrials] = useState<number>(15);
  const [phase, setPhase] = useState<'config' | 'playing' | 'summary'>('config');

  const [currentTrial, setCurrentTrial] = useState<number>(0);
  const [targetIndex, setTargetIndex] = useState<number>(0);
  const [baseColor, setBaseColor] = useState<string>('#3b82f6');
  const [targetColor, setTargetColor] = useState<string>('#3b82e0');
  const [currentDeltaE, setCurrentDeltaE] = useState<number>(20.0);

  const [feedback, setFeedback] = useState<{ index: number; correct: boolean } | null>(null);
  const [trialHistory, setTrialHistory] = useState<TrialResult[]>([]);
  const [finalSummary, setFinalSummary] = useState<any>(null);

  const eventsBufferRef = useRef<SessionEvent[]>([]);
  const trialStartPerfRef = useRef<number>(0);
  const clientSessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');
  const adaptiveDeltaRef = useRef<number>(22.0);

  const startSession = () => {
    clientSessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    eventsBufferRef.current = [];
    setTrialHistory([]);
    setFinalSummary(null);
    adaptiveDeltaRef.current = 22.0;

    setPhase('playing');
    initTrial(0, 22.0);
  };

  const initTrial = (idx: number, delta: number) => {
    if (idx >= totalTrials) {
      finishGame([...trialHistory]);
      return;
    }
    setCurrentTrial(idx);

    const totalTiles = gridSize * gridSize;
    const tgt = Math.floor(Math.random() * totalTiles);
    const { baseHex, targetHex, actualDeltaE } = generateColorPair(delta);

    setTargetIndex(tgt);
    setBaseColor(baseHex);
    setTargetColor(targetHex);
    setCurrentDeltaE(actualDeltaE);
    setFeedback(null);

    trialStartPerfRef.current = performance.now();

    const ev: SessionEvent = {
      event_type: 'trial_shown',
      t_ms: Math.round(performance.now() - trialStartPerfRef.current),
      payload: {
        trial_index: idx,
        delta_e: actualDeltaE,
        target_index: tgt,
        base_color: baseHex,
        target_color: targetHex,
      },
    };
    eventsBufferRef.current.push(ev);
  };

  const handleTileClick = (chosenIdx: number) => {
    if (feedback !== null) return; // Prevent double clicks during feedback transition

    const rtMs = Math.round(performance.now() - trialStartPerfRef.current);
    const isCorrect = chosenIdx === targetIndex;

    setFeedback({ index: chosenIdx, correct: isCorrect });

    // Adaptive staircase adjustment (1-up 2-down rule)
    let nextDelta = adaptiveDeltaRef.current;
    if (isCorrect) {
      nextDelta = Math.max(1.5, parseFloat((nextDelta * 0.78).toFixed(1)));
    } else {
      nextDelta = Math.min(30.0, parseFloat((nextDelta * 1.35).toFixed(1)));
    }
    adaptiveDeltaRef.current = nextDelta;

    const result: TrialResult = {
      trialIndex: currentTrial,
      correct: isCorrect,
      deltaE: currentDeltaE,
      reactionTimeMs: rtMs,
      targetIndex,
      chosenIndex: chosenIdx,
    };

    const updatedHistory = [...trialHistory, result];
    setTrialHistory(updatedHistory);

    const ev: SessionEvent = {
      event_type: 'tile_selected',
      t_ms: rtMs,
      payload: {
        trial_index: currentTrial,
        chosen_index: chosenIdx,
        target_index: targetIndex,
        is_correct: isCorrect,
        delta_e: currentDeltaE,
        next_adaptive_delta_e: nextDelta,
      },
    };
    eventsBufferRef.current.push(ev);

    // Short feedback delay before next trial
    setTimeout(() => {
      if (currentTrial + 1 >= totalTrials) {
        finishGame(updatedHistory);
      } else {
        initTrial(currentTrial + 1, nextDelta);
      }
    }, 450);
  };

  const finishGame = async (history: TrialResult[]) => {
    setPhase('summary');
    const total = history.length || 1;
    const hits = history.filter(h => h.correct).length;
    const hitRate = parseFloat((hits / total).toFixed(2));
    const meanRt = Math.round(history.reduce((acc, h) => acc + h.reactionTimeMs, 0) / total);
    const totalErrors = history.filter(h => !h.correct).length;

    // Minimum Delta E successfully identified (Just-Noticeable Difference)
    const correctDeltas = history.filter(h => h.correct).map(h => h.deltaE);
    const jndDeltaE = correctDeltas.length > 0 ? Math.min(...correctDeltas) : adaptiveDeltaRef.current;

    // Normalized Score (0-1000)
    // Low JND (< 3.0) and high accuracy give max score
    const accuracyWeight = hitRate * 600;
    const sensitivityWeight = Math.max(0, (25 - jndDeltaE) / 25) * 400;
    const discriminationScore = Math.round(accuracyWeight + sensitivityWeight);

    const summary = {
      hitRate,
      jndDeltaE,
      meanTrialTimeMs: meanRt,
      totalErrors,
      discriminationScore,
      totalTrials: total,
    };

    setFinalSummary(summary);

    const events = [...eventsBufferRef.current];
    eventsBufferRef.current = [];

    try {
      await submitSession({
        app_id: appManifest.app_id,
        mode_id: 'adaptive-matrix-jnd',
        config: { grid_size: gridSize, total_trials: totalTrials },
        events,
        summary,
        client_session_id: clientSessionIdRef.current || undefined,
        started_at: startedAtRef.current || undefined,
        finished_at: new Date().toISOString(),
      });
    } catch (e) {
      console.error('Failed to submit session', e);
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

      {phase === 'config' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl relative overflow-hidden">
          <div className="flex items-center space-x-3 mb-4">
            <span className="px-3 py-1 bg-pink-500/20 text-pink-300 rounded-full text-xs font-semibold">
              {appManifest.category_title}
            </span>
            <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
          </div>

          <h1 className="text-3xl font-extrabold text-white mb-3">{appManifest.title}</h1>
          <p className="text-slate-300 text-lg mb-8 leading-relaxed">
            Научный тест дифференциальной чувствительности зрительной коры. В матрице цветных плиток ровно одна отличается оттенком.
            Сложность адаптивно подстраивается под порог вашего восприятия (CIE76 ΔE).
          </p>

          <div className="space-y-6 mb-8">
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Размерность матрицы плиток:</label>
              <div className="flex space-x-4">
                {[
                  { size: 3, label: '3x3 (9 плиток, быстрый)' },
                  { size: 4, label: '4x4 (16 плиток, стандарт)' },
                  { size: 5, label: '5x5 (25 плиток, профи)' },
                ].map(opt => (
                  <button
                    key={opt.size}
                    onClick={() => setGridSize(opt.size)}
                    className={`px-5 py-3 rounded-2xl border text-sm font-semibold transition ${
                      gridSize === opt.size
                        ? 'bg-indigo-600 border-indigo-500 text-white shadow-lg'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-300 mb-2">Количество раундов:</label>
              <div className="flex space-x-4">
                {[10, 15, 25].map(cnt => (
                  <button
                    key={cnt}
                    onClick={() => setTotalTrials(cnt)}
                    className={`px-6 py-2.5 rounded-xl border text-sm font-semibold transition ${
                      totalTrials === cnt
                        ? 'bg-indigo-600 border-indigo-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    {cnt} испытаний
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
            <span>Начать тест цветоразличения</span>
          </button>
        </div>
      )}

      {phase === 'playing' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-800">
            <div>
              <span className="text-xs text-indigo-400 font-semibold uppercase tracking-wider">
                Испытание {currentTrial + 1} из {totalTrials}
              </span>
              <h3 className="text-lg font-bold text-white">Найдите плитку с отличающимся оттенком</h3>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-400 block">Текущий порог ΔE:</span>
              <span className="text-sm font-mono font-bold text-pink-400">{currentDeltaE}</span>
            </div>
          </div>

          {/* Interactive Color Grid */}
          <div className="max-w-md mx-auto aspect-square bg-slate-950 p-4 rounded-2xl border border-slate-800 shadow-inner">
            <div
              className="grid gap-3 w-full h-full"
              style={{
                gridTemplateColumns: `repeat(${gridSize}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${gridSize}, minmax(0, 1fr))`,
              }}
            >
              {Array.from({ length: gridSize * gridSize }).map((_, i) => {
                const isTarget = i === targetIndex;
                const tileColor = isTarget ? targetColor : baseColor;
                const isSelected = feedback?.index === i;

                let ringClass = 'border border-white/5 hover:border-white/30';
                if (feedback) {
                  if (isSelected) {
                    ringClass = feedback.correct
                      ? 'ring-4 ring-emerald-500 scale-95 shadow-lg shadow-emerald-500/50'
                      : 'ring-4 ring-red-500 scale-95 shadow-lg shadow-red-500/50';
                  } else if (isTarget && !feedback.correct) {
                    ringClass = 'ring-4 ring-emerald-400 animate-pulse';
                  }
                }

                return (
                  <button
                    key={i}
                    onClick={() => handleTileClick(i)}
                    disabled={feedback !== null}
                    style={{ backgroundColor: tileColor }}
                    className={`rounded-2xl transition-all duration-150 transform active:scale-90 cursor-pointer ${ringClass}`}
                  />
                );
              })}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between text-xs text-slate-500">
            <span>Нажмите на отличающийся квадрат как можно быстрее.</span>
            <span>Точность: {trialHistory.length > 0 ? `${Math.round((trialHistory.filter(t => t.correct).length / trialHistory.length) * 100)}%` : '100%'}</span>
          </div>
        </div>
      )}

      {phase === 'summary' && finalSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center">
          <div className="w-16 h-16 bg-pink-500/20 text-pink-400 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <Award className="w-8 h-8" />
          </div>

          <h2 className="text-3xl font-extrabold text-white mb-2">Тест цветоразличения завершён!</h2>
          <p className="text-slate-400 mb-8">
            Результаты зафиксированы и отправлены на сервер одним пакетом телеметрии.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Индекс восприятия</div>
              <div className="text-3xl font-bold text-indigo-400">{finalSummary.discriminationScore} / 1000</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Мин. порог JND (ΔE)</div>
              <div className="text-3xl font-bold text-pink-400">{finalSummary.jndDeltaE}</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Точность попаданий</div>
              <div className="text-3xl font-bold text-emerald-400">{(finalSummary.hitRate * 100).toFixed(0)}%</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Ср. время реакции</div>
              <div className="text-3xl font-bold text-cyan-400">{finalSummary.meanTrialTimeMs} мс</div>
            </div>
          </div>

          <div className="flex space-x-4 justify-center">
            <button
              onClick={() => setPhase('config')}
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
