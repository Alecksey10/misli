import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Eraser,
  Flag,
  Maximize2,
  Play,
  RotateCcw,
  SkipForward,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import { SessionEventCollector, type AppRunnerProps } from '../contract';
import { renderExecutionCanvas, renderRevealCanvas } from './canvas';
import {
  CANVAS_CENTER,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  ITEM_KIND_LABELS,
  generateTestItems,
  type ItemKind,
  type Point,
  type TestItem,
} from './generator';
import {
  OVERDRAW_TOLERANCE_RATIO,
  aggregateSessionMetrics,
  calculateTrialMetrics,
  type TrialRecord,
} from './math';

const SCHEMA_VERSION = '2.0.0';
const TRIAL_COUNT_OPTIONS = [4, 6, 8, 12] as const;
const TIME_LIMIT_OPTIONS = [30, 45, 60, 90, 120] as const;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3.5;

const MODE_DESCRIPTIONS: Record<string, string> = {
  standard: 'Чередование всех типов фигур и графиков функций с плавающим скрытым фрагментом.',
  'symmetric-shapes': 'Круг, эллипс, квадрат, многоугольник, цветок (розетка) и звезда.',
  'function-graphs': 'Рандомизированные синусоиды, косинусоиды и полиномы 2–4 степеней.',
  'timed-challenge': 'Смешанная серия фигур и графиков с ограничением времени.',
};

interface RevealCanvasProps {
  record: TrialRecord;
  focusOnGap: boolean;
  className?: string;
}

const RevealCanvas: React.FC<RevealCanvasProps> = ({ record, focusOnGap, className }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderRevealCanvas(ctx, {
      type: record.item.type,
      visibleSegments: record.item.visibleSegments,
      hiddenSegment: record.item.hiddenSegment,
      anchors: record.item.anchors,
      userStrokes: record.userStrokes,
      graphMeta: record.item.graphMeta,
      focusOnGap,
    });
  }, [record, focusOnGap]);

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_WIDTH}
      height={CANVAS_HEIGHT}
      className={className ?? 'block w-full h-auto'}
    />
  );
};

const accuracyColorClass = (accuracy: number): string => {
  if (accuracy >= 80) return 'text-emerald-400';
  if (accuracy >= 50) return 'text-amber-400';
  return 'text-rose-400';
};

const accuracyBadgeClass = (accuracy: number): string => {
  if (accuracy >= 80) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  if (accuracy >= 50) return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
};

export const ContourClosureRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const defaultTrials =
    typeof appManifest.default_config?.trials_count === 'number'
      ? appManifest.default_config.trials_count
      : 8;
  const defaultTimed = Boolean(appManifest.default_config?.is_timed);
  const defaultTimeLimit =
    typeof appManifest.default_config?.time_limit_sec === 'number'
      ? appManifest.default_config.time_limit_sec
      : 60;

  // Three-stage lifecycle: 'select-mode' | 'executing' | 'summary'
  const [stage, setStage] = useState<'select-mode' | 'executing' | 'summary'>('select-mode');
  const [selectedModeId, setSelectedModeId] = useState<string>(appManifest.modes[0]?.mode_id ?? 'standard');
  const [trialCount, setTrialCount] = useState<number>(defaultTrials);
  const [isTimed, setIsTimed] = useState<boolean>(defaultTimed);
  const [timeLimitSec, setTimeLimitSec] = useState<number>(defaultTimeLimit);

  // Active execution state
  const [items, setItems] = useState<TestItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);

  // Zoom & Pan state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panStartRef = useRef<Point>({ x: 0, y: 0 });

  // Timer & session results
  const [timeLeft, setTimeLeft] = useState<number>(defaultTimeLimit);
  const [results, setResults] = useState<TrialRecord[]>([]);
  const [submitState, setSubmitState] = useState<'idle' | 'submitting' | 'saved' | 'error'>('idle');
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Summary UI state
  const [focusOnGap, setFocusOnGap] = useState<boolean>(false);
  const [expandedTrialIndex, setExpandedTrialIndex] = useState<number | null>(null);

  // Refs for low-overhead runtime buffering and stale-closure-safe finalization
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const startTimeRef = useRef<number>(0);
  const trialStartTimeRef = useRef<number>(0);
  const deadlineMsRef = useRef<number>(0);
  const trialResultsRef = useRef<TrialRecord[]>([]);
  const eventCollectorRef = useRef<SessionEventCollector>(new SessionEventCollector());
  const submittedRef = useRef<boolean>(false);
  const itemsRef = useRef<TestItem[]>([]);
  const currentIndexRef = useRef<number>(0);
  const strokesRef = useRef<Point[][]>([]);
  const zoomRef = useRef<number>(1);
  const panRef = useRef<Point>({ x: 0, y: 0 });
  const activePointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);
  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  const buildTrialRecord = useCallback(
    (item: TestItem, trialIndex: number, rawStrokes: Point[][], skipped: boolean, timedOut: boolean): TrialRecord => {
      const durationMs = Math.max(0, Date.now() - trialStartTimeRef.current);
      const cleanStrokes = rawStrokes.filter(s => s.length > 0);
      const metrics = skipped
        ? calculateTrialMetrics([], item.hiddenSegment, durationMs)
        : calculateTrialMetrics(cleanStrokes, item.hiddenSegment, durationMs);

      return {
        trialIndex,
        item,
        userStrokes: skipped ? [] : cleanStrokes,
        skipped,
        timedOut,
        ...metrics,
      };
    },
    []
  );

  const finalizeAndSubmit = useCallback(
    (finalRecords: TrialRecord[], reason: 'completed' | 'early_finish' | 'timeout') => {
      if (submittedRef.current) return;
      submittedRef.current = true;

      trialResultsRef.current = finalRecords;
      setResults(finalRecords);
      setIsDrawing(false);
      setIsPanning(false);
      setFocusOnGap(false);
      setExpandedTrialIndex(null);
      setStage('summary');

      const agg = aggregateSessionMetrics(finalRecords);
      eventCollectorRef.current.record('session_summary', {
        reason,
        totalTrials: agg.totalTrials,
        completedTrials: agg.completedTrials,
        skippedTrials: agg.skippedTrials,
        timedOutTrials: agg.timedOutTrials,
        meanAccuracy: agg.meanAccuracy,
        meanErrorPx: agg.meanErrorPx,
        meanJitter: agg.meanJitter,
      });

      setSubmitState('submitting');
      setSubmitError(null);

      submitSession({
        app_id: appManifest.app_id,
        mode_id: selectedModeId,
        config: {
          trial_count: trialCount,
          is_timed: isTimed,
          time_limit_sec: isTimed ? timeLimitSec : null,
          finish_reason: reason,
        },
        events: eventCollectorRef.current.getEvents(),
        summary: {
          schema_version: SCHEMA_VERSION,
          hitRate: agg.hitRate,
          meanTrialTimeMs: agg.meanTrialTimeMs,
          totalErrors: agg.totalErrors,
          totalTrials: agg.totalTrials,
          completedTrials: agg.completedTrials,
          skippedTrials: agg.skippedTrials,
          timedOutTrials: agg.timedOutTrials,
          meanAccuracy: agg.meanAccuracy,
          meanErrorPx: agg.meanErrorPx,
          meanCoverage: agg.meanCoverage,
          meanJitter: agg.meanJitter,
          meanOcclusionRatio: agg.meanOcclusionRatio,
          byKind: agg.byKind,
        },
        client_session_id: createClientSessionId(),
        started_at: new Date(startTimeRef.current || Date.now()).toISOString(),
        finished_at: new Date().toISOString(),
      })
        .then(() => {
          setSubmitState('saved');
        })
        .catch(err => {
          console.error('Failed to submit contour-closure session:', err);
          setSubmitState('error');
          setSubmitError(err?.message ?? 'Не удалось сохранить результаты на сервере.');
        });
    },
    [appManifest.app_id, isTimed, selectedModeId, timeLimitSec, trialCount]
  );

  const handleSelectMode = (modeId: string) => {
    setSelectedModeId(modeId);
    if (modeId === 'timed-challenge') {
      setIsTimed(true);
    }
  };

  const handleStartSession = () => {
    const generated = generateTestItems(trialCount, selectedModeId);
    submittedRef.current = false;
    trialResultsRef.current = [];
    itemsRef.current = generated;
    currentIndexRef.current = 0;
    strokesRef.current = [];

    setItems(generated);
    setResults([]);
    setCurrentIndex(0);
    setStrokes([]);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSubmitState('idle');
    setSubmitError(null);
    setExpandedTrialIndex(null);

    eventCollectorRef.current.start();
    eventCollectorRef.current.record('session_start', {
      modeId: selectedModeId,
      trialCount: generated.length,
      isTimed,
      timeLimitSec: isTimed ? timeLimitSec : null,
    });

    const now = Date.now();
    startTimeRef.current = now;
    trialStartTimeRef.current = now;
    deadlineMsRef.current = now + timeLimitSec * 1000;
    setTimeLeft(timeLimitSec);
    setStage('executing');
  };

  // Global countdown timer for timed sessions (deadline-based, StrictMode-safe)
  useEffect(() => {
    if (stage !== 'executing' || !isTimed) return;

    const interval = window.setInterval(() => {
      const remainingMs = deadlineMsRef.current - Date.now();
      const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
      setTimeLeft(remainingSec);

      if (remainingMs <= 0) {
        window.clearInterval(interval);
        if (submittedRef.current) return;
        const idx = currentIndexRef.current;
        const activeItem = itemsRef.current[idx];
        const updated = [...trialResultsRef.current];
        if (activeItem) {
          const record = buildTrialRecord(activeItem, idx, strokesRef.current, false, true);
          updated.push(record);
          eventCollectorRef.current.record('trial_timeout', {
            trialIndex: idx,
            itemId: activeItem.id,
            accuracy: record.accuracy,
            symmetricErrorPx: record.symmetricErrorPx,
            occlusionRatio: Number(activeItem.occlusionRatio.toFixed(3)),
          });
        }
        finalizeAndSubmit(updated, 'timeout');
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [stage, isTimed, buildTrialRecord, finalizeAndSubmit]);

  // Escape closes expanded reveal modal in summary
  useEffect(() => {
    if (stage !== 'summary' || expandedTrialIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpandedTrialIndex(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, expandedTrialIndex]);

  // Undo shortcut (Ctrl+Z / Cmd+Z) during execution
  const handleUndo = useCallback(() => {
    setStrokes(prev => (prev.length > 0 ? prev.slice(0, -1) : prev));
    eventCollectorRef.current.record('undo', { trialIndex: currentIndexRef.current });
  }, []);

  const handleClear = useCallback(() => {
    setStrokes([]);
    eventCollectorRef.current.record('clear', { trialIndex: currentIndexRef.current });
  }, []);

  useEffect(() => {
    if (stage !== 'executing') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, handleUndo]);

  // Wheel zoom centered at pointer position
  useEffect(() => {
    if (stage !== 'executing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const scaleX = CANVAS_WIDTH / rect.width;
      const scaleY = CANVAS_HEIGHT / rect.height;
      const canvasX = (e.clientX - rect.left) * scaleX;
      const canvasY = (e.clientY - rect.top) * scaleY;

      const oldZoom = zoomRef.current;
      const oldPan = panRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((oldZoom * factor).toFixed(3))));

      if (nextZoom === oldZoom) return;

      const worldX = (canvasX - CANVAS_WIDTH / 2 - oldPan.x) / oldZoom + CANVAS_CENTER.x;
      const worldY = (canvasY - CANVAS_HEIGHT / 2 - oldPan.y) / oldZoom + CANVAS_CENTER.y;

      const nextPan =
        nextZoom === MIN_ZOOM
          ? { x: 0, y: 0 }
          : {
              x: canvasX - CANVAS_WIDTH / 2 - (worldX - CANVAS_CENTER.x) * nextZoom,
              y: canvasY - CANVAS_HEIGHT / 2 - (worldY - CANVAS_CENTER.y) * nextZoom,
            };

      setZoom(nextZoom);
      setPan(nextPan);
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [stage]);

  // Coordinate mapping accounting for responsive CSS canvas size, zoom, and pan
  const getWorldPoint = (clientX: number, clientY: number): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? CANVAS_WIDTH / rect.width : 1;
    const scaleY = rect.height > 0 ? CANVAS_HEIGHT / rect.height : 1;
    const cx = (clientX - rect.left) * scaleX;
    const cy = (clientY - rect.top) * scaleY;
    return {
      x: (cx - CANVAS_WIDTH / 2 - panRef.current.x) / zoomRef.current + CANVAS_CENTER.x,
      y: (cy - CANVAS_HEIGHT / 2 - panRef.current.y) / zoomRef.current + CANVAS_CENTER.y,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;

    if (e.button === 1 || e.shiftKey) {
      setIsPanning(true);
      const rect = canvas.getBoundingClientRect();
      const scaleX = rect.width > 0 ? CANVAS_WIDTH / rect.width : 1;
      const scaleY = rect.height > 0 ? CANVAS_HEIGHT / rect.height : 1;
      panStartRef.current = {
        x: e.clientX * scaleX - panRef.current.x,
        y: e.clientY * scaleY - panRef.current.y,
      };
      return;
    }

    if (e.button !== 0) return;

    const pt = getWorldPoint(e.clientX, e.clientY);
    setIsDrawing(true);
    setStrokes(prev => [...prev, [pt]]);
    eventCollectorRef.current.record('stroke_start', {
      trialIndex: currentIndexRef.current,
      x: Math.round(pt.x),
      y: Math.round(pt.y),
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (isPanning) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = rect.width > 0 ? CANVAS_WIDTH / rect.width : 1;
      const scaleY = rect.height > 0 ? CANVAS_HEIGHT / rect.height : 1;
      setPan({
        x: e.clientX * scaleX - panStartRef.current.x,
        y: e.clientY * scaleY - panStartRef.current.y,
      });
      return;
    }

    if (!isDrawing) return;

    const pt = getWorldPoint(e.clientX, e.clientY);
    setStrokes(prev => {
      if (prev.length === 0) return [[pt]];
      const last = prev[prev.length - 1];
      const prevPt = last[last.length - 1];
      if (prevPt && Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y) < 1.5) {
        return prev;
      }
      const updated = prev.slice();
      updated[updated.length - 1] = [...last, pt];
      return updated;
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current === e.pointerId) {
      const canvas = canvasRef.current;
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      activePointerIdRef.current = null;
    }

    if (isPanning) {
      setIsPanning(false);
      return;
    }

    if (isDrawing) {
      setIsDrawing(false);
      eventCollectorRef.current.record('stroke_end', {
        trialIndex: currentIndexRef.current,
        strokesCount: strokesRef.current.length,
      });
    }
  };

  const commitCurrentTrial = (skipped: boolean): TrialRecord[] => {
    const item = itemsRef.current[currentIndexRef.current];
    if (!item) return trialResultsRef.current;
    const record = buildTrialRecord(item, currentIndexRef.current, strokesRef.current, skipped, false);
    const updated = [...trialResultsRef.current, record];
    trialResultsRef.current = updated;
    eventCollectorRef.current.record('trial_complete', {
      trialIndex: record.trialIndex,
      itemId: item.id,
      kind: item.kind,
      skipped,
      occlusionRatio: Number(item.occlusionRatio.toFixed(3)),
      accuracy: record.accuracy,
      symmetricErrorPx: record.symmetricErrorPx,
      coverage: record.coverage,
      lengthRatio: record.lengthRatio,
      jitter: record.jitter,
      durationMs: record.durationMs,
    });
    return updated;
  };

  const advanceOrFinish = (updatedRecords: TrialRecord[]) => {
    if (currentIndexRef.current + 1 < itemsRef.current.length) {
      setCurrentIndex(prev => prev + 1);
      setStrokes([]);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      trialStartTimeRef.current = Date.now();
    } else {
      finalizeAndSubmit(updatedRecords, 'completed');
    }
  };

  const handleSkip = () => {
    const updated = commitCurrentTrial(true);
    advanceOrFinish(updated);
  };

  const handleNextTrial = () => {
    const updated = commitCurrentTrial(false);
    advanceOrFinish(updated);
  };

  const handleFinishEarly = () => {
    const hasCurrentStroke = strokesRef.current.some(s => s.length > 0);
    const finalRecords = hasCurrentStroke
      ? commitCurrentTrial(false)
      : trialResultsRef.current;
    finalizeAndSubmit(finalRecords, 'early_finish');
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Render active execution canvas (ONLY visibleSegments + anchors + user strokes)
  useEffect(() => {
    if (stage !== 'executing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const item = items[currentIndex];
    if (!item) return;

    renderExecutionCanvas(ctx, {
      type: item.type,
      visibleSegments: item.visibleSegments,
      anchors: item.anchors,
      userStrokes: strokes,
      graphMeta: item.graphMeta,
      zoom,
      pan,
    });
  }, [stage, items, currentIndex, strokes, zoom, pan]);

  const summaryMetrics = useMemo(() => aggregateSessionMetrics(results), [results]);

  // -------------------------------------------------------------------------
  // STAGE 1: SELECT MODE & CONFIG
  // -------------------------------------------------------------------------
  if (stage === 'select-mode') {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-6 flex flex-col items-center">
        <div className="w-full max-w-2xl bg-slate-900 rounded-2xl p-6 shadow-2xl border border-slate-800">
          <button
            onClick={onBack}
            className="flex items-center text-slate-400 hover:text-white mb-4 transition text-sm"
          >
            <ArrowLeft className="w-4 h-4 mr-2" /> Назад в каталог
          </button>

          <h1 className="text-2xl font-bold text-white mb-2">{appManifest.title}</h1>
          <p className="text-slate-400 text-sm mb-6 leading-relaxed">{appManifest.description}</p>

          <div className="space-y-3 mb-6">
            <h3 className="text-sm font-semibold text-slate-200">Режим тестирования</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {appManifest.modes.map(mode => {
                const selected = selectedModeId === mode.mode_id;
                return (
                  <button
                    key={mode.mode_id}
                    onClick={() => handleSelectMode(mode.mode_id)}
                    className={`p-4 rounded-xl border text-left transition ${
                      selected
                        ? 'bg-sky-600/20 border-sky-500 text-white shadow-sm'
                        : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-semibold text-sm">{mode.title}</div>
                    {MODE_DESCRIPTIONS[mode.mode_id] && (
                      <p className="text-xs text-slate-400 mt-1 leading-snug">
                        {MODE_DESCRIPTIONS[mode.mode_id]}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/80">
              <div className="text-sm font-medium text-slate-200 mb-2">Количество заданий</div>
              <div className="flex flex-wrap gap-2">
                {TRIAL_COUNT_OPTIONS.map(n => (
                  <button
                    key={n}
                    onClick={() => setTrialCount(n)}
                    className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition ${
                      trialCount === n
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/80 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-200">Режим на время</div>
                  <p className="text-xs text-slate-400">Общий таймер на всю серию</p>
                </div>
                <input
                  type="checkbox"
                  checked={isTimed}
                  onChange={e => setIsTimed(e.target.checked)}
                  className="w-5 h-5 accent-sky-500 cursor-pointer"
                />
              </div>
              {isTimed && (
                <div className="flex flex-wrap gap-2">
                  {TIME_LIMIT_OPTIONS.map(sec => (
                    <button
                      key={sec}
                      onClick={() => setTimeLimitSec(sec)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono border transition ${
                        timeLimitSec === sec
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {sec}с
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 mb-6 text-xs text-slate-400 space-y-1.5">
            <div className="text-slate-200 font-semibold">Принцип истинного замыкания (Closure)</div>
            <p>
              Во время выполнения скрытая часть (20–38%, не более 40% длины) полностью удалена — соедините
              две янтарные граничные точки по симметрии, кривизне и контексту видимого контура.
            </p>
            <p>
              Точный эталонный сегмент откроется только на экране итогов поверх вашего штриха.
            </p>
          </div>

          <button
            onClick={handleStartSession}
            className="w-full bg-sky-600 hover:bg-sky-500 text-white font-semibold py-3 rounded-xl flex items-center justify-center gap-2 transition shadow-lg"
          >
            <Play className="w-5 h-5" />
            <span>Начать тестирование</span>
          </button>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STAGE 3: SUMMARY & POST-TEST REVEAL
  // -------------------------------------------------------------------------
  if (stage === 'summary') {
    const expandedRecord =
      expandedTrialIndex !== null ? results.find(r => r.trialIndex === expandedTrialIndex) ?? null : null;
    const kindEntries = Object.entries(summaryMetrics.byKind) as Array<
      [ItemKind, { count: number; meanAccuracy: number; meanErrorPx: number }]
    >;

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Header & Actions */}
          <div className="bg-slate-900 rounded-2xl p-6 border border-slate-800 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-amber-500/15 border border-amber-500/30 rounded-xl">
                <Award className="w-8 h-8 text-amber-400" />
              </div>
              <div>
                <h2 className="text-2xl font-bold text-white">Итоги и визуальный разбор</h2>
                <p className="text-sm text-slate-400 mt-0.5">
                  Наложение ваших штрихов на истинные скрытые контуры для оценки точности реконструкции.
                </p>
                <div className="mt-2">
                  {submitState === 'submitting' && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs bg-sky-500/15 text-sky-300 border border-sky-500/30">
                      Отправка результатов...
                    </span>
                  )}
                  {submitState === 'saved' && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      Сохранено на сервере платформы Misli
                    </span>
                  )}
                  {submitState === 'error' && (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs bg-rose-500/15 text-rose-300 border border-rose-500/30">
                      Ошибка сохранения: {submitError}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setStage('select-mode')}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-sm font-medium rounded-xl transition flex items-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Пройти снова</span>
              </button>
              <button
                onClick={onBack}
                className="px-4 py-2.5 bg-sky-600 hover:bg-sky-500 text-white text-sm font-semibold rounded-xl transition flex items-center gap-2"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>В каталог</span>
              </button>
            </div>
          </div>

          {/* Aggregate KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Средняя точность</div>
              <div className={`text-2xl font-bold mt-1 ${accuracyColorClass(summaryMetrics.meanAccuracy)}`}>
                {summaryMetrics.meanAccuracy.toFixed(1)}%
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Симм. ошибка</div>
              <div className="text-2xl font-bold text-white mt-1">{summaryMetrics.meanErrorPx} px</div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Покрытие зоны</div>
              <div className="text-2xl font-bold text-sky-400 mt-1">
                {Math.round(summaryMetrics.meanCoverage * 100)}%
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Дрожжание (Jitter)</div>
              <div className="text-2xl font-bold text-indigo-400 mt-1">
                {summaryMetrics.meanJitter.toFixed(3)}
              </div>
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Выполнено</div>
              <div className="text-2xl font-bold text-white mt-1">
                {summaryMetrics.completedTrials} / {summaryMetrics.totalTrials}
              </div>
              {summaryMetrics.skippedTrials > 0 && (
                <div className="text-[11px] text-amber-400 mt-0.5">
                  пропущено: {summaryMetrics.skippedTrials}
                </div>
              )}
            </div>
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-400">Ср. перекрытие</div>
              <div className="text-2xl font-bold text-rose-300 mt-1">
                {Math.round(summaryMetrics.meanOcclusionRatio * 100)}%
              </div>
            </div>
          </div>

          {/* Breakdown by Shape / Graph Kind */}
          {kindEntries.length > 0 && (
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">
                Точность по типам фигур и графиков
              </div>
              <div className="flex flex-wrap gap-2">
                {kindEntries.map(([kind, stat]) => (
                  <div
                    key={kind}
                    className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs flex items-center gap-2"
                  >
                    <span className="text-slate-300">{ITEM_KIND_LABELS[kind]}</span>
                    <span className="text-slate-500">×{stat.count}</span>
                    <span className={`font-semibold ${accuracyColorClass(stat.meanAccuracy)}`}>
                      {stat.meanAccuracy.toFixed(0)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Legend & Focus Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900 border border-slate-800 rounded-xl px-4 py-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <span className="flex items-center gap-1.5">
                <span className="w-4 h-1 rounded bg-sky-400/70 inline-block" />
                Видимый контекст
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-4 border-t-2 border-dashed border-rose-400 inline-block" />
                Истинный скрытый контур
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-4 h-1 rounded bg-emerald-400 inline-block" />
                Ваш штрих
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" />
                Точки разрыва
              </span>
            </div>

            <button
              onClick={() => setFocusOnGap(prev => !prev)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                focusOnGap
                  ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {focusOnGap ? 'Показать целиком' : 'Увеличить скрытую зону'}
            </button>
          </div>

          {/* Per-Trial Reveal Overlay Cards */}
          {results.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-slate-400">
              Сессия завершена до прохождения заданий.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {results.map(record => {
                const overdrawn = record.lengthRatio > OVERDRAW_TOLERANCE_RATIO;
                return (
                  <div
                    key={`${record.item.id}-${record.trialIndex}`}
                    className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col"
                  >
                    <div className="px-4 py-3 border-b border-slate-800 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono text-slate-500">#{record.trialIndex + 1}</span>
                          <span className="font-semibold text-sm text-white">{record.item.title}</span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
                            Скрыто {Math.round(record.item.occlusionRatio * 100)}%
                          </span>
                          {record.skipped && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                              Пропущено
                            </span>
                          )}
                          {record.timedOut && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                              Время вышло
                            </span>
                          )}
                          {!record.skipped && !record.hasDrawing && (
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                              Без штриха
                            </span>
                          )}
                        </div>
                        {record.item.details && (
                          <div className="text-[11px] font-mono text-slate-400 mt-1">{record.item.details}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-xs font-bold px-2.5 py-1 rounded-lg border ${accuracyBadgeClass(
                            record.accuracy
                          )}`}
                        >
                          {record.accuracy.toFixed(1)}%
                        </span>
                        <button
                          onClick={() => setExpandedTrialIndex(record.trialIndex)}
                          title="Увеличить разбор"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div
                      onClick={() => setExpandedTrialIndex(record.trialIndex)}
                      className="bg-slate-950 cursor-pointer relative group"
                    >
                      <RevealCanvas record={record} focusOnGap={focusOnGap} />
                    </div>

                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 px-4 py-3 text-center bg-slate-900/90 border-t border-slate-800">
                      <div>
                        <div className="text-[10px] text-slate-500">Симм. ош.</div>
                        <div className="text-xs font-semibold text-slate-100">{record.symmetricErrorPx} px</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Макс. откл.</div>
                        <div className="text-xs font-semibold text-slate-100">{record.maxDeviationPx} px</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Покрытие</div>
                        <div className="text-xs font-semibold text-sky-300">
                          {Math.round(record.coverage * 100)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Длина U/T</div>
                        <div
                          className={`text-xs font-semibold ${
                            overdrawn ? 'text-amber-300' : 'text-slate-100'
                          }`}
                          title={
                            overdrawn
                              ? `Штраф за перерисовку ×${record.overdrawPenaltyFactor.toFixed(2)}`
                              : undefined
                          }
                        >
                          {record.lengthRatio.toFixed(2)}×
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Jitter</div>
                        <div className="text-xs font-semibold text-indigo-300">{record.jitter.toFixed(3)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">Время</div>
                        <div className="text-xs font-semibold text-slate-200">
                          {(record.durationMs / 1000).toFixed(1)}с
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Expanded Reveal Modal */}
        {expandedRecord && (
          <div
            onClick={() => setExpandedTrialIndex(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm p-4 flex items-center justify-center"
          >
            <div
              onClick={e => e.stopPropagation()}
              className="w-full max-w-4xl bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl"
            >
              <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between gap-4">
                <div>
                  <div className="font-semibold text-white">
                    #{expandedRecord.trialIndex + 1} · {expandedRecord.item.title}
                  </div>
                  {expandedRecord.item.details && (
                    <div className="text-xs font-mono text-slate-400">{expandedRecord.item.details}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setFocusOnGap(prev => !prev)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                  >
                    {focusOnGap ? 'Полный вид' : 'Фокус на разрыв'}
                  </button>
                  <button
                    onClick={() => setExpandedTrialIndex(null)}
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="bg-slate-950">
                <RevealCanvas record={expandedRecord} focusOnGap={focusOnGap} />
              </div>
              <div className="px-5 py-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
                <div>
                  Точность: <strong className={accuracyColorClass(expandedRecord.accuracy)}>{expandedRecord.accuracy.toFixed(1)}%</strong>
                  {' · '}User→True: <strong>{expandedRecord.meanUserToTruePx} px</strong>
                  {' · '}True→User: <strong>{expandedRecord.meanTrueToUserPx} px</strong>
                  {' · '}Покрытие: <strong>{Math.round(expandedRecord.coverage * 100)}%</strong>
                </div>
                <div>
                  Перекрытие: <strong>{Math.round(expandedRecord.item.occlusionRatio * 100)}%</strong>
                  {' · '}Штраф длины: <strong>×{expandedRecord.overdrawPenaltyFactor.toFixed(2)}</strong>
                  {' · '}Дрожжание: <strong>{expandedRecord.jitter.toFixed(3)}</strong>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // STAGE 2: EXECUTING
  // -------------------------------------------------------------------------
  const currentItem = items[currentIndex];
  const isLastTrial = currentIndex + 1 >= items.length;
  const hasAnyStrokes = strokes.some(s => s.length > 0);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col select-none">
      {/* Top Status Bar */}
      <div className="bg-slate-900 border-b border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onBack}
          className="flex items-center text-slate-400 hover:text-white transition text-sm"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" /> Выход
        </button>

        <div className="flex items-center gap-3 text-sm">
          <span className="font-semibold text-white">
            Задание {currentIndex + 1} / {items.length}
          </span>
          <span className="text-slate-400">·</span>
          <span className="text-sky-300 font-medium">{currentItem?.title}</span>
          {currentItem && (
            <span className="hidden sm:inline-block text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              Скрыто {Math.round(currentItem.occlusionRatio * 100)}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {isTimed && (
            <div
              className={`flex items-center font-mono font-bold text-sm px-2.5 py-1 rounded-lg border ${
                timeLeft <= 10
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 animate-pulse'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
              }`}
            >
              <Clock className="w-4 h-4 mr-1.5" />
              {timeLeft}с
            </div>
          )}
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 gap-3">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-center gap-2 bg-slate-900 px-3 py-2 rounded-xl border border-slate-800 shadow-lg">
          <button
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-xs sm:text-sm transition"
            title="Отменить последний штрих (Ctrl+Z)"
          >
            <Undo2 className="w-4 h-4" />
            <span>Отменить</span>
          </button>

          <button
            onClick={handleClear}
            disabled={!hasAnyStrokes}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-lg text-xs sm:text-sm transition"
            title="Очистить все штрихи"
          >
            <Eraser className="w-4 h-4" />
            <span>Очистить</span>
          </button>

          <div className="h-5 w-px bg-slate-700 mx-0.5 hidden sm:block" />

          <button
            onClick={() => setZoom(z => Math.max(MIN_ZOOM, Number((z - 0.25).toFixed(2))))}
            disabled={zoom <= MIN_ZOOM}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg transition"
            title="Отдалить"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            onClick={handleResetView}
            className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs font-mono text-slate-300 transition min-w-[54px]"
            title="Сбросить масштаб и позицию"
          >
            {zoom.toFixed(2)}×
          </button>
          <button
            onClick={() => setZoom(z => Math.min(MAX_ZOOM, Number((z + 0.25).toFixed(2))))}
            disabled={zoom >= MAX_ZOOM}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 rounded-lg transition"
            title="Приблизить"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <div className="h-5 w-px bg-slate-700 mx-0.5 hidden sm:block" />

          <button
            onClick={handleSkip}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs sm:text-sm transition text-amber-300"
            title="Пропустить текущее задание"
          >
            <SkipForward className="w-4 h-4" />
            <span>Пропустить</span>
          </button>

          <button
            onClick={handleFinishEarly}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-rose-900/50 border border-slate-700 hover:border-rose-600/50 rounded-lg text-xs sm:text-sm transition text-rose-300"
            title="Завершить тест и перейти к итогам"
          >
            <Flag className="w-4 h-4" />
            <span>Завершить</span>
          </button>

          <button
            onClick={handleNextTrial}
            className="flex items-center gap-1.5 px-4 py-1.5 bg-sky-600 hover:bg-sky-500 rounded-lg text-xs sm:text-sm font-semibold transition"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isLastTrial ? 'Готово (итоги)' : 'Далее'}</span>
          </button>
        </div>

        {/* Instruction Banner */}
        <div className="text-xs text-slate-400 text-center">
          Восстановите недостающий фрагмент между <span className="text-amber-300 font-medium">янтарными точками</span> по памяти и симметрии.
        </div>

        {/* Drawing Canvas */}
        <div
          className={`w-full max-w-[800px] bg-slate-950 rounded-2xl border border-slate-800 shadow-2xl overflow-hidden relative ${
            isPanning ? 'cursor-grabbing' : 'cursor-crosshair'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ touchAction: 'none' }}
            className="block w-full h-auto"
          />
          <div className="absolute bottom-2.5 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="text-[11px] text-slate-400 bg-slate-900/85 border border-slate-800 px-2.5 py-1 rounded-lg">
              Колесо — зум · Shift / СКМ — панорамирование
            </div>
            <div className="hidden sm:flex items-center gap-3 text-[11px] text-slate-400 bg-slate-900/85 border border-slate-800 px-2.5 py-1 rounded-lg">
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 bg-sky-400 inline-block" /> Контур
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-400 inline-block" /> Границы
              </span>
              <span className="flex items-center gap-1">
                <span className="w-3 h-0.5 bg-emerald-400 inline-block" /> Штрих
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
