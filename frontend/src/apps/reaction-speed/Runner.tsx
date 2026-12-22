import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ArrowLeft, Play, RotateCcw, Award, Zap, AlertCircle, CheckCircle2 } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import {
  SessionEventCollector,
  type AppRunnerProps,
  type BaseSessionSummary,
} from '../contract';

const SCHEMA_VERSION = '1.0.0';

type StimulusType = 'go' | 'nogo';

interface TrialPlan {
  index: number;
  type: StimulusType;
  foreperiodMs: number; // Random wait time 1200 - 2600 ms
}

interface TrialResult {
  trialIndex: number;
  type: StimulusType;
  outcome: 'hit' | 'miss' | 'correct_rejection' | 'false_alarm' | 'false_start';
  reactionTimeMs?: number;
  foreperiodMs: number;
}

export const ReactionSpeedRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [phase, setPhase] = useState<'config' | 'playing' | 'summary'>('config');
  const [trialState, setTrialState] = useState<'waiting_fixation' | 'stimulus' | 'feedback'>('waiting_fixation');
  const [currentTrialIdx, setCurrentTrialIdx] = useState<number>(0);
  const [currentStimulus, setCurrentStimulus] = useState<StimulusType>('go');
  const [feedbackText, setFeedbackText] = useState<{ text: string; positive: boolean } | null>(null);

  const [trialHistory, setTrialHistory] = useState<TrialResult[]>([]);
  const [finalSummary, setFinalSummary] = useState<BaseSessionSummary | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const totalTrials = (appManifest.default_config?.stimulus_count as number) || 12;

  // Refs for zero-leak telemetry collection
  const sessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');
  const collectorRef = useRef<SessionEventCollector>(new SessionEventCollector());
  const trialPlanRef = useRef<TrialPlan[]>([]);
  const stimulusShownPerfRef = useRef<number>(0);
  const timerIdRef = useRef<number | null>(null);
  const trialHandledRef = useRef<boolean>(false);

  // Generate randomized sequence: 75% Go (green), 25% No-Go (red)
  const generatePlan = (count: number): TrialPlan[] => {
    const list: TrialPlan[] = [];
    for (let i = 0; i < count; i++) {
      // 1 out of 4 is No-Go
      const type: StimulusType = i % 3 === 2 ? 'nogo' : 'go';
      const foreperiodMs = Math.round(800 + Math.random() * 1000);
      list.push({ index: i, type, foreperiodMs });
    }
    // Shuffle slightly while keeping first one as Go
    return list;
  };

  const startSession = () => {
    sessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    collectorRef.current.start();
    collectorRef.current.record('session_started', {
      mode: appManifest.modes[0]?.mode_id ?? 'choice_reaction',
      schema_version: SCHEMA_VERSION,
      total_trials: totalTrials,
    });

    const plan = generatePlan(totalTrials);
    trialPlanRef.current = plan;
    setTrialHistory([]);
    setFinalSummary(null);
    setSyncError(null);
    setPhase('playing');

    runTrial(0, plan);
  };

  const clearActiveTimer = () => {
    if (timerIdRef.current !== null) {
      clearTimeout(timerIdRef.current);
      timerIdRef.current = null;
    }
  };

  const runTrial = (index: number, plan: TrialPlan[]) => {
    if (index >= plan.length) {
      finishGame();
      return;
    }

    clearActiveTimer();
    trialHandledRef.current = false;
    setCurrentTrialIdx(index);
    setTrialState('waiting_fixation');
    setFeedbackText(null);

    const trial = plan[index];
    collectorRef.current.record('trial_fixation', {
      trial_index: index,
      expected_type: trial.type,
      foreperiod_ms: trial.foreperiodMs,
    });

    // Wait random foreperiod, then display stimulus
    timerIdRef.current = window.setTimeout(() => {
      setTrialState('stimulus');
      setCurrentStimulus(trial.type);
      stimulusShownPerfRef.current = performance.now();

      collectorRef.current.record('stimulus_presented', {
        trial_index: index,
        stimulus_type: trial.type,
      });

      // Timeout for stimulus
      if (trial.type === 'go') {
        // Must react within 1200ms
        timerIdRef.current = window.setTimeout(() => {
          if (!trialHandledRef.current) {
            handleGoMiss(index, trial.foreperiodMs);
          }
        }, 1200);
      } else {
        // No-Go: if held back for 1000ms -> success!
        timerIdRef.current = window.setTimeout(() => {
          if (!trialHandledRef.current) {
            handleNoGoSuccess(index, trial.foreperiodMs);
          }
        }, 1000);
      }
    }, trial.foreperiodMs);
  };

  const handleAction = useCallback(() => {
    if (phase !== 'playing') return;

    // False start during fixation phase
    if (trialState === 'waiting_fixation') {
      clearActiveTimer();
      trialHandledRef.current = true;
      const t = trialPlanRef.current[currentTrialIdx];

      collectorRef.current.record('false_start', {
        trial_index: currentTrialIdx,
      });

      const result: TrialResult = {
        trialIndex: currentTrialIdx,
        type: t.type,
        outcome: 'false_start',
        foreperiodMs: t.foreperiodMs,
      };

      setTrialHistory((prev) => [...prev, result]);
      setFeedbackText({ text: 'Фальстарт! Дождитесь появления круга.', positive: false });
      setTrialState('feedback');

      setTimeout(() => {
        runTrial(currentTrialIdx + 1, trialPlanRef.current);
      }, 1000);
      return;
    }

    if (trialState !== 'stimulus' || trialHandledRef.current) return;

    trialHandledRef.current = true;
    clearActiveTimer();
    const rtMs = Math.round(performance.now() - stimulusShownPerfRef.current);
    const trial = trialPlanRef.current[currentTrialIdx];

    if (trial.type === 'go') {
      // Hit!
      collectorRef.current.record('go_reacted', {
        trial_index: currentTrialIdx,
        reaction_time_ms: rtMs,
      });

      const result: TrialResult = {
        trialIndex: currentTrialIdx,
        type: 'go',
        outcome: 'hit',
        reactionTimeMs: rtMs,
        foreperiodMs: trial.foreperiodMs,
      };

      setTrialHistory((prev) => [...prev, result]);
      setFeedbackText({ text: `Отлично! ${rtMs} мс`, positive: true });
    } else {
      // No-Go False Alarm
      collectorRef.current.record('nogo_false_alarm', {
        trial_index: currentTrialIdx,
        reaction_time_ms: rtMs,
      });

      const result: TrialResult = {
        trialIndex: currentTrialIdx,
        type: 'nogo',
        outcome: 'false_alarm',
        reactionTimeMs: rtMs,
        foreperiodMs: trial.foreperiodMs,
      };

      setTrialHistory((prev) => [...prev, result]);
      setFeedbackText({ text: 'Ошибка торможения! Красный круг требовал удержания.', positive: false });
    }

    setTrialState('feedback');
    setTimeout(() => {
      runTrial(currentTrialIdx + 1, trialPlanRef.current);
    }, 800);
  }, [phase, trialState, currentTrialIdx]);

  const handleGoMiss = (index: number, foreperiodMs: number) => {
    trialHandledRef.current = true;
    collectorRef.current.record('go_miss', { trial_index: index });

    const result: TrialResult = {
      trialIndex: index,
      type: 'go',
      outcome: 'miss',
      foreperiodMs,
    };

    setTrialHistory((prev) => [...prev, result]);
    setFeedbackText({ text: 'Пропуск стимула! Слишком медленно.', positive: false });
    setTrialState('feedback');

    setTimeout(() => {
      runTrial(index + 1, trialPlanRef.current);
    }, 900);
  };

  const handleNoGoSuccess = (index: number, foreperiodMs: number) => {
    trialHandledRef.current = true;
    collectorRef.current.record('nogo_correct_rejection', { trial_index: index });

    const result: TrialResult = {
      trialIndex: index,
      type: 'nogo',
      outcome: 'correct_rejection',
      foreperiodMs,
    };

    setTrialHistory((prev) => [...prev, result]);
    setFeedbackText({ text: 'Верно! Вы удержались от нажатия.', positive: true });
    setTrialState('feedback');

    setTimeout(() => {
      runTrial(index + 1, trialPlanRef.current);
    }, 800);
  };

  // Keyboard Space listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleAction();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearActiveTimer();
    };
  }, [handleAction]);

  const finishGame = async () => {
    setPhase('summary');

    setTrialHistory((currentHistory) => {
      const total = currentHistory.length || 1;
      const hits = currentHistory.filter((t) => t.outcome === 'hit');
      const correctRejections = currentHistory.filter((t) => t.outcome === 'correct_rejection');
      const falseAlarms = currentHistory.filter((t) => t.outcome === 'false_alarm');
      const misses = currentHistory.filter((t) => t.outcome === 'miss');
      const falseStarts = currentHistory.filter((t) => t.outcome === 'false_start');

      const correctCount = hits.length + correctRejections.length;
      const hitRate = parseFloat((correctCount / total).toFixed(2));
      const totalErrors = falseAlarms.length + misses.length + falseStarts.length;

      const rtList = hits.map((h) => h.reactionTimeMs!).filter((rt) => typeof rt === 'number');
      const meanRt = rtList.length > 0 ? Math.round(rtList.reduce((a, b) => a + b, 0) / rtList.length) : 0;
      const fastestRt = rtList.length > 0 ? Math.min(...rtList) : 0;

      // Score 0-1000 based on RT and accuracy
      const rtScore = Math.max(0, Math.round((600 - meanRt) * 1.5));
      const accuracyScore = Math.round(hitRate * 400);
      const reactionScore = Math.min(1000, Math.max(0, rtScore + accuracyScore));

      const summary: BaseSessionSummary = {
        schema_version: SCHEMA_VERSION,
        hitRate,
        meanTrialTimeMs: meanRt,
        totalErrors,
        totalTrials: total,
        fastestRtMs: fastestRt,
        falseAlarmCount: falseAlarms.length,
        reactionScore,
      };

      setFinalSummary(summary);

      // Single atomic submit call
      const events = collectorRef.current.flush();
      submitSession({
        app_id: appManifest.app_id,
        mode_id: appManifest.modes[0]?.mode_id ?? 'choice_reaction',
        config: { stimulus_count: totalTrials },
        events,
        summary,
        client_session_id: sessionIdRef.current,
        started_at: startedAtRef.current,
        finished_at: new Date().toISOString(),
      }).catch((err) => {
        console.error('Failed to submit reaction session', err);
        setSyncError('Не удалось синхронизировать результаты с сервером.');
      });

      return currentHistory;
    });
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
            <span className="px-3 py-1 bg-amber-500/20 text-amber-300 rounded-full text-xs font-semibold">
              {appManifest.category_title}
            </span>
            <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
          </div>

          <h1 className="text-3xl font-extrabold text-white mb-3">{appManifest.title}</h1>
          <p className="text-slate-300 text-lg mb-6 leading-relaxed">
            Научный тест дифференцированной скорости реакции и тормозного контроля (Go/No-Go):
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
            <div className="bg-slate-950 border border-emerald-500/30 rounded-2xl p-5 flex items-start space-x-4">
              <div className="w-8 h-8 rounded-full bg-emerald-500 flex-shrink-0 mt-1 shadow-lg shadow-emerald-500/30" />
              <div>
                <h3 className="font-semibold text-emerald-300 text-base mb-1">Зелёный круг — GO</h3>
                <p className="text-sm text-slate-400">
                  Реагируйте как можно быстрее: нажмите <kbd className="px-2 py-0.5 bg-slate-800 text-slate-200 rounded text-xs font-mono">Пробел</kbd> или кликните по области.
                </p>
              </div>
            </div>

            <div className="bg-slate-950 border border-rose-500/30 rounded-2xl p-5 flex items-start space-x-4">
              <div className="w-8 h-8 rounded-full bg-rose-500 flex-shrink-0 mt-1 shadow-lg shadow-rose-500/30" />
              <div>
                <h3 className="font-semibold text-rose-300 text-base mb-1">Красный круг — NO-GO</h3>
                <p className="text-sm text-slate-400">
                  Удержитесь от нажатия! Любое нажатие считается ошибкой торможения.
                </p>
              </div>
            </div>
          </div>

          <div className="bg-slate-950/60 border border-slate-800/80 rounded-2xl p-4 mb-8 text-sm text-slate-400 flex items-center space-x-3">
            <AlertCircle className="w-5 h-5 text-indigo-400 flex-shrink-0" />
            <span>Внимание: задержка перед кругом случайна. Нажатие до появления круга — штрафной фальстарт.</span>
          </div>

          <button
            onClick={startSession}
            className="px-8 py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-2xl shadow-lg shadow-indigo-600/30 transition flex items-center space-x-3"
          >
            <Play className="w-5 h-5" />
            <span>Начать тест ({totalTrials} раундов)</span>
          </button>
        </div>
      )}

      {phase === 'playing' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl flex flex-col items-center select-none">
          <div className="w-full flex items-center justify-between text-sm text-slate-400 mb-6">
            <span>Раунд {currentTrialIdx + 1} из {totalTrials}</span>
            <span className="text-xs bg-slate-800 px-3 py-1 rounded-full text-indigo-300">
              Нажмите Пробел или кликните
            </span>
          </div>

          {/* Interactive Action Canvas Area */}
          <div
            onClick={handleAction}
            className="w-full max-w-xl h-80 bg-slate-950 border-2 border-slate-800 rounded-2xl flex flex-col items-center justify-center cursor-pointer transition hover:border-slate-700 relative overflow-hidden"
          >
            {trialState === 'waiting_fixation' && (
              <div className="flex flex-col items-center">
                <span className="text-5xl font-light text-slate-500 animate-pulse">+</span>
                <span className="text-xs text-slate-500 mt-4">Приготовьтесь...</span>
              </div>
            )}

            {trialState === 'stimulus' && (
              <div className="flex flex-col items-center animate-in fade-in zoom-in-75 duration-150">
                <div
                  className={`w-36 h-36 rounded-full shadow-2xl transition transform scale-105 ${
                    currentStimulus === 'go'
                      ? 'bg-emerald-500 shadow-emerald-500/50'
                      : 'bg-rose-500 shadow-rose-500/50'
                  }`}
                />
                <span className="mt-4 font-bold text-lg text-white uppercase tracking-wider">
                  {currentStimulus === 'go' ? 'ЖМИ!' : 'СТОП!'}
                </span>
              </div>
            )}

            {trialState === 'feedback' && feedbackText && (
              <div
                className={`text-xl font-bold px-6 py-3 rounded-xl border flex items-center space-x-2 ${
                  feedbackText.positive
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-950/60 border-rose-500/40 text-rose-300'
                }`}
              >
                {feedbackText.positive ? <CheckCircle2 className="w-6 h-6" /> : <AlertCircle className="w-6 h-6" />}
                <span>{feedbackText.text}</span>
              </div>
            )}
          </div>

          <div className="mt-6 text-xs text-slate-500">
            Для мгновенной реакции держите палец на клавише <kbd className="px-2 py-1 bg-slate-800 text-slate-300 rounded font-mono">Пробел</kbd>
          </div>
        </div>
      )}

      {phase === 'summary' && finalSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl">
          <div className="flex items-center space-x-3 text-emerald-400 mb-4">
            <Award className="w-8 h-8" />
            <h2 className="text-2xl font-bold text-white">Тест реакции завершён!</h2>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wide">Ср. время реакции</span>
              <div className="text-3xl font-extrabold text-indigo-400 mt-2">
                {finalSummary.meanTrialTimeMs} <span className="text-base font-normal">мс</span>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wide">Точность</span>
              <div className="text-3xl font-extrabold text-emerald-400 mt-2">
                {Math.round(finalSummary.hitRate * 100)}%
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wide">Лучшее время</span>
              <div className="text-3xl font-extrabold text-amber-400 mt-2">
                {finalSummary.fastestRtMs ? `${String(finalSummary.fastestRtMs)} мс` : '-'}
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-5 text-center">
              <span className="text-xs text-slate-400 uppercase tracking-wide">Индекс реакции</span>
              <div className="text-3xl font-extrabold text-indigo-300 mt-2">
                {Number(finalSummary.reactionScore ?? 0)}
              </div>
            </div>
          </div>

          {syncError && (
            <div className="mb-6 p-4 bg-rose-950/50 border border-rose-500/40 rounded-xl text-sm text-rose-300">
              {syncError}
            </div>
          )}

          <div className="flex items-center space-x-4">
            <button
              onClick={startSession}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl flex items-center space-x-2 transition"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Пройти снова</span>
            </button>
            <button
              onClick={onBack}
              className="px-6 py-3 bg-slate-800 hover:bg-slate-700 text-white font-semibold rounded-xl transition"
            >
              К каталогу
            </button>
          </div>
        </div>
      )}
    </div>
  );
};