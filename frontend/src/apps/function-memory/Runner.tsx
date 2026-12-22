import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Grid3X3,
  Layers,
  MousePointer2,
  Pencil,
  Play,
  RotateCcw,
  Settings2,
  Sparkles,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import {
  SessionEventCollector,
  type AppRunnerProps,
  type BaseSessionSummary,
} from '../contract';
import {
  ALL_FAMILIES,
  CUE_FRACTION_DEFAULT,
  DIFFICULTY_CONFIGS,
  FAMILY_META,
  SAMPLE_COUNT,
  controlPointsToSamples,
  countCoveredSamples,
  evaluateDrawing,
  generateFunction,
  generateRecognitionOptions,
  strokesToSamples,
  writeSegmentToSamples,
  type AppModeId,
  type ControlPoint,
  type DifficultyId,
  type DrawStyle,
  type EvaluationMetrics,
  type FunctionFamily,
  type GeneratedFunction,
  type RecognitionOption,
  type Stroke,
  type TrialResultRecord,
} from './math';
import {
  clientToNorm,
  drawFunctionCanvas,
  drawMiniThumbnail,
  normToCanvas,
} from './canvas';

const SCHEMA_VERSION = '2.0.0';

type Phase = 'config' | 'viewing' | 'delay' | 'recall' | 'feedback' | 'summary';

interface SessionConfig {
  modeId: AppModeId;
  difficulty: DifficultyId;
  families: FunctionFamily[];
  trialCount: number;
  showDurationSec: number; // 0 = manual
  delaySec: number; // 0 = immediate
  drawStyle: DrawStyle;
  cueFraction: number;
  showGrid: boolean;
  showAxes: boolean;
  showAxisLabels: boolean;
  showKeyPoints: boolean;
  showFormulaHint: boolean;
}

interface FamilyStats {
  count: number;
  passed: number;
  hitRate: number;
  meanScore: number;
}

interface FunctionMemorySummary extends BaseSessionSummary {
  passedTrials: number;
  meanScore: number;
  bestTrialScore: number;
  worstTrialScore: number;
  meanMaeNorm: number;
  meanRmseNorm: number;
  meanCorrelation: number | null;
  meanCoverage: number;
  meanViewTimeMs: number;
  meanRecallTimeMs: number;
  totalClears: number;
  totalUndos: number;
  byFamily: Partial<Record<FunctionFamily, FamilyStats>>;
  trials: TrialResultRecord[];
}

const MODE_OPTIONS: Array<{
  id: AppModeId;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'memory-draw',
    title: 'Воспроизведение',
    desc: 'Запомните график функции целиком и нарисуйте его по памяти на пустой координатной сетке.',
    icon: Pencil,
  },
  {
    id: 'continuation',
    title: 'Дорисовывание',
    desc: 'После показа левая часть функции остаётся видимой как якорь — восстановите скрытое продолжение.',
    icon: Activity,
  },
  {
    id: 'recognition',
    title: 'Узнавание (4 варианта)',
    desc: 'Запомните кривую и выберите точный график среди 3 похожих вариантов с тонкими искажениями.',
    icon: Layers,
  },
];

const DRAW_STYLE_OPTIONS: Array<{ id: DrawStyle; title: string; hint: string }> = [
  { id: 'overwrite', title: 'Кривая по X', hint: 'Плавно перезаписывает высоту в точке X' },
  { id: 'freehand', title: 'Штрихами', hint: 'Рисование отрезками, отмена по штриху' },
  { id: 'control-points', title: 'По точкам', hint: 'Клики и перетаскивание опорных узлов' },
];

function roundNum(v: number, digits = 3): number {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function formatSec(ms: number): string {
  return `${(ms / 1000).toFixed(1)} с`;
}

function scoreColorClass(score: number): string {
  if (score >= 80) return 'text-emerald-400';
  if (score >= 60) return 'text-sky-400';
  if (score >= 40) return 'text-amber-400';
  return 'text-rose-400';
}

function scoreBgClass(score: number): string {
  if (score >= 80) return 'bg-emerald-500/15 border-emerald-500/30';
  if (score >= 60) return 'bg-sky-500/15 border-sky-500/30';
  if (score >= 40) return 'bg-amber-500/15 border-amber-500/30';
  return 'bg-rose-500/15 border-rose-500/30';
}

function buildDiagnosticHint(m: EvaluationMetrics, isRecognition: boolean): string {
  if (isRecognition) {
    return m.hit
      ? 'Точное зрительное узнавание оригинала!'
      : 'Выбран график с искажением — сравните пунктир (оригинал) и ваш выбор.';
  }
  if (m.score >= 88) return 'Превосходная точность формы и положения кривой!';
  if (m.coverage < 0.65) return 'Заполнена не вся область графика — старайтесь довести линию до края.';
  if (m.correlation !== null && m.correlation < 0.35) {
    return 'Направление изгибов сильно разошлось с оригиналом. Запоминайте пики и пересечения оси.';
  }
  if (m.correlation !== null && m.correlation >= 0.78) {
    if (Math.abs(m.verticalBias) > 0.16) {
      return m.verticalBias > 0
        ? 'Форма отличная, но график нарисован заметно выше оригинала.'
        : 'Форма отличная, но график нарисован заметно ниже оригинала.';
    }
    if (m.amplitudeRatio !== null && m.amplitudeRatio < 0.72) {
      return 'Форма верна, но амплитуда получилась слишком сглаженной.';
    }
    if (m.amplitudeRatio !== null && m.amplitudeRatio > 1.32) {
      return 'Форма верна, но размах колебаний получился завышенным.';
    }
    return 'Хорошая передача формы, можно немного уточнить положение пиков.';
  }
  if (m.score >= 60) return 'Неплохо! Попробуйте точнее фиксировать положение экстремумов.';
  return 'Сравните цветную область отклонения: обратите внимание на число перегибов и знак наклона.';
}

const ThumbnailCanvas: React.FC<{
  samples: number[];
  overlaySamples?: number[];
  strokeColor?: string;
  overlayColor?: string;
  showGrid: boolean;
}> = ({ samples, overlaySamples, strokeColor, overlayColor, showGrid }) => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    drawMiniThumbnail(ref.current, samples, {
      overlaySamples,
      strokeColor,
      overlayColor,
      showGrid,
    });
  }, [samples, overlaySamples, strokeColor, overlayColor, showGrid]);

  return (
    <canvas
      ref={ref}
      className="w-full h-auto block rounded-xl border border-slate-800/80"
      aria-hidden="true"
    />
  );
};

export const FunctionMemoryRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const defaultMode: AppModeId =
    (appManifest.default_config?.mode_id as AppModeId) || 'memory-draw';
  const validDefaultMode: AppModeId = MODE_OPTIONS.some((m) => m.id === defaultMode)
    ? defaultMode
    : 'memory-draw';

  const [config, setConfig] = useState<SessionConfig>({
    modeId: validDefaultMode,
    difficulty: (['easy', 'medium', 'hard', 'expert'].includes(
      String(appManifest.default_config?.difficulty)
    )
      ? String(appManifest.default_config?.difficulty)
      : 'medium') as DifficultyId,
    families: [...ALL_FAMILIES],
    trialCount: Number(appManifest.default_config?.trial_count) || 5,
    showDurationSec:
      typeof appManifest.default_config?.show_duration_sec === 'number'
        ? (appManifest.default_config.show_duration_sec as number)
        : 4,
    delaySec:
      typeof appManifest.default_config?.delay_sec === 'number'
        ? (appManifest.default_config.delay_sec as number)
        : 0,
    drawStyle: 'overwrite',
    cueFraction: CUE_FRACTION_DEFAULT,
    showGrid: true,
    showAxes: true,
    showAxisLabels: true,
    showKeyPoints: false,
    showFormulaHint: true,
  });

  const [phase, setPhase] = useState<Phase>('config');
  const [trialIndex, setTrialIndex] = useState(0);
  const [currentFn, setCurrentFn] = useState<GeneratedFunction | null>(null);
  const [recognitionOptions, setRecognitionOptions] = useState<RecognitionOption[]>([]);
  const [selectedOptionId, setSelectedOptionId] = useState<number | null>(null);
  const [lastMetrics, setLastMetrics] = useState<EvaluationMetrics | null>(null);
  const [lastResult, setLastResult] = useState<TrialResultRecord | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [coveragePct, setCoveragePct] = useState(0);
  const [canUndo, setCanUndo] = useState(false);
  const [controlCount, setControlCount] = useState(0);
  const [summary, setSummary] = useState<FunctionMemorySummary | null>(null);
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);

  // Canvas & runtime refs (0 re-renders on pointer move, 0 coords sent to server)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');
  const collectorRef = useRef<SessionEventCollector>(new SessionEventCollector());
  const trialRecordsRef = useRef<TrialResultRecord[]>([]);
  const lastSubmissionPayloadRef = useRef<Parameters<typeof submitSession>[0] | null>(null);

  // Per-trial timing & counters
  const phaseStartPerfRef = useRef<number>(0);
  const currentViewTimeMsRef = useRef<number>(0);
  const currentDelayTimeMsRef = useRef<number>(0);
  const currentStrokeCountRef = useRef<number>(0);
  const currentClearedCountRef = useRef<number>(0);
  const currentUndoCountRef = useRef<number>(0);

  // Drawing buffers (strictly local memory, never transmitted)
  const overwriteSamplesRef = useRef<Array<number | null>>(new Array(SAMPLE_COUNT).fill(null));
  const overwriteHistoryRef = useRef<Array<Array<number | null>>>([]);
  const strokesRef = useRef<Stroke[]>([]);
  const controlPointsRef = useRef<ControlPoint[]>([]);
  const controlHistoryRef = useRef<ControlPoint[][]>([]);
  const evaluatedUserSamplesRef = useRef<Array<number | null> | null>(null);

  // Pointer interaction refs
  const isPointerDownRef = useRef<boolean>(false);
  const lastPointRef = useRef<ControlPoint | null>(null);
  const dragPointIdxRef = useRef<number | null>(null);
  const hoveredPointIdxRef = useRef<number | null>(null);
  const hoverNormRef = useRef<ControlPoint | null>(null);

  const isContinuation = config.modeId === 'continuation';
  const isRecognition = config.modeId === 'recognition';
  const cueCutoffIdx = useMemo(
    () => (isContinuation ? Math.round(config.cueFraction * (SAMPLE_COUNT - 1)) : 0),
    [isContinuation, config.cueFraction]
  );

  const diffCfg = DIFFICULTY_CONFIGS[config.difficulty];

  const getCurrentUserSamples = useCallback((): Array<number | null> => {
    if (config.drawStyle === 'overwrite') {
      return overwriteSamplesRef.current;
    }
    if (config.drawStyle === 'freehand') {
      return strokesToSamples(strokesRef.current, cueCutoffIdx, SAMPLE_COUNT - 1);
    }
    const pts = [...controlPointsRef.current];
    if (isContinuation && currentFn && pts.length > 0) {
      pts.push({
        x: cueCutoffIdx / (SAMPLE_COUNT - 1),
        y: currentFn.samples[cueCutoffIdx],
      });
    }
    return controlPointsToSamples(pts, cueCutoffIdx, SAMPLE_COUNT - 1);
  }, [config.drawStyle, cueCutoffIdx, currentFn, isContinuation]);

  const updateDrawingStats = useCallback(() => {
    const samples = getCurrentUserSamples();
    const totalEval = Math.max(1, SAMPLE_COUNT - cueCutoffIdx);
    const covered = countCoveredSamples(samples, cueCutoffIdx, SAMPLE_COUNT - 1);
    setCoveragePct(Math.round((covered / totalEval) * 100));
    if (config.drawStyle === 'overwrite') {
      setCanUndo(overwriteHistoryRef.current.length > 0);
    } else if (config.drawStyle === 'freehand') {
      setCanUndo(strokesRef.current.length > 0);
    } else {
      setCanUndo(controlHistoryRef.current.length > 0);
      setControlCount(controlPointsRef.current.length);
    }
  }, [config.drawStyle, cueCutoffIdx, getCurrentUserSamples]);

  const renderMainCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !currentFn) return;

    if (phase === 'viewing') {
      drawFunctionCanvas(canvas, {
        targetSamples: currentFn.samples,
        showTarget: true,
        showErrorOverlay: false,
        showGrid: config.showGrid,
        showAxes: config.showAxes,
        showAxisLabels: config.showAxisLabels,
        showKeyPoints: config.showKeyPoints,
        cueSamples: isContinuation ? currentFn.samples : null,
        cueCutoffIdx: isContinuation ? cueCutoffIdx : undefined,
      });
      return;
    }

    if (phase === 'delay') {
      drawFunctionCanvas(canvas, {
        showTarget: false,
        showErrorOverlay: false,
        showGrid: config.showGrid,
        showAxes: config.showAxes,
        showAxisLabels: false,
        showKeyPoints: false,
        isBlankDelay: true,
        delayLabel: `Удерживайте образ в памяти (${(remainingMs / 1000).toFixed(1)} с)`,
      });
      return;
    }

    if (phase === 'recall' && !isRecognition) {
      drawFunctionCanvas(canvas, {
        targetSamples: config.showKeyPoints ? currentFn.samples : null,
        userSamples: getCurrentUserSamples(),
        cueSamples: isContinuation ? currentFn.samples : null,
        cueCutoffIdx: isContinuation ? cueCutoffIdx : undefined,
        showTarget: false,
        showErrorOverlay: false,
        showGrid: config.showGrid,
        showAxes: config.showAxes,
        showAxisLabels: config.showAxisLabels,
        showKeyPoints: config.showKeyPoints,
        controlPoints: config.drawStyle === 'control-points' ? controlPointsRef.current : undefined,
        hoveredPointIdx: hoveredPointIdxRef.current,
        hoverNorm: hoverNormRef.current,
        showCursorGuide: true,
      });
      return;
    }

    if (phase === 'feedback') {
      const picked =
        isRecognition && selectedOptionId !== null
          ? recognitionOptions.find((o) => o.id === selectedOptionId)?.samples ?? null
          : null;
      drawFunctionCanvas(canvas, {
        targetSamples: currentFn.samples,
        userSamples: isRecognition ? picked : evaluatedUserSamplesRef.current,
        cueSamples: isContinuation ? currentFn.samples : null,
        cueCutoffIdx: isContinuation ? cueCutoffIdx : undefined,
        showTarget: true,
        showErrorOverlay: !isRecognition,
        showGrid: config.showGrid,
        showAxes: config.showAxes,
        showAxisLabels: config.showAxisLabels,
        showKeyPoints: false,
        userColor:
          isRecognition && lastMetrics?.hit
            ? '#34d399'
            : isRecognition
              ? '#fb7185'
              : '#34d399',
        targetColor: '#818cf8',
      });
    }
  }, [
    config.drawStyle,
    config.showAxes,
    config.showAxisLabels,
    config.showGrid,
    config.showKeyPoints,
    cueCutoffIdx,
    currentFn,
    getCurrentUserSamples,
    isContinuation,
    isRecognition,
    lastMetrics?.hit,
    phase,
    recognitionOptions,
    remainingMs,
    selectedOptionId,
  ]);

  useEffect(() => {
    renderMainCanvas();
  }, [renderMainCanvas]);

  useEffect(() => {
    const onResize = () => renderMainCanvas();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [renderMainCanvas]);

  const resetTrialDrawingState = useCallback(() => {
    overwriteSamplesRef.current = new Array(SAMPLE_COUNT).fill(null);
    overwriteHistoryRef.current = [];
    strokesRef.current = [];
    controlPointsRef.current = [];
    controlHistoryRef.current = [];
    evaluatedUserSamplesRef.current = null;
    isPointerDownRef.current = false;
    lastPointRef.current = null;
    dragPointIdxRef.current = null;
    hoveredPointIdxRef.current = null;
    hoverNormRef.current = null;
    currentStrokeCountRef.current = 0;
    currentClearedCountRef.current = 0;
    currentUndoCountRef.current = 0;
    setCoveragePct(0);
    setCanUndo(false);
    setControlCount(0);
    setSelectedOptionId(null);
    setLastMetrics(null);
    setLastResult(null);
  }, []);

  const beginTrial = useCallback(
    (idx: number) => {
      const fn = generateFunction(config.families, config.difficulty);
      resetTrialDrawingState();
      setCurrentFn(fn);
      setTrialIndex(idx);

      if (config.modeId === 'recognition') {
        setRecognitionOptions(generateRecognitionOptions(fn, config.difficulty));
      } else {
        setRecognitionOptions([]);
      }

      currentViewTimeMsRef.current = 0;
      currentDelayTimeMsRef.current = 0;
      phaseStartPerfRef.current = performance.now();
      setRemainingMs(config.showDurationSec * 1000);
      setPhase('viewing');

      // Strictly NO coordinates or function coefficients logged!
      collectorRef.current.record('trial_shown', {
        trial_index: idx,
        family: fn.family,
        complexity: fn.complexity,
        show_duration_ms: config.showDurationSec * 1000,
      });
    },
    [config.difficulty, config.families, config.modeId, config.showDurationSec, resetTrialDrawingState]
  );

  const startRecallPhase = useCallback(
    (idx: number, delayMs: number) => {
      currentDelayTimeMsRef.current = Math.round(delayMs);
      phaseStartPerfRef.current = performance.now();
      setRemainingMs(0);
      setPhase('recall');
      collectorRef.current.record('trial_recall_started', {
        trial_index: idx,
        delay_time_ms: Math.round(delayMs),
      });
    },
    []
  );

  const hideFunctionAndAdvance = useCallback(
    (skippedEarly: boolean) => {
      const viewMs = Math.max(0, Math.round(performance.now() - phaseStartPerfRef.current));
      currentViewTimeMsRef.current = viewMs;
      collectorRef.current.record('trial_hidden', {
        trial_index: trialIndex,
        view_time_ms: viewMs,
        skipped_early: skippedEarly,
      });

      if (config.delaySec > 0) {
        phaseStartPerfRef.current = performance.now();
        setRemainingMs(config.delaySec * 1000);
        setPhase('delay');
      } else {
        startRecallPhase(trialIndex, 0);
      }
    },
    [config.delaySec, startRecallPhase, trialIndex]
  );

  // Automatic countdown timer for viewing & delay phases
  useEffect(() => {
    if (phase === 'viewing' && config.showDurationSec > 0) {
      const durationMs = config.showDurationSec * 1000;
      let rafId = 0;
      const tick = () => {
        const elapsed = performance.now() - phaseStartPerfRef.current;
        const left = Math.max(0, durationMs - elapsed);
        setRemainingMs(left);
        if (left <= 0) {
          hideFunctionAndAdvance(false);
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }

    if (phase === 'delay' && config.delaySec > 0) {
      const durationMs = config.delaySec * 1000;
      let rafId = 0;
      const tick = () => {
        const elapsed = performance.now() - phaseStartPerfRef.current;
        const left = Math.max(0, durationMs - elapsed);
        setRemainingMs(left);
        if (left <= 0) {
          startRecallPhase(trialIndex, durationMs);
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(rafId);
    }
  }, [config.delaySec, config.showDurationSec, hideFunctionAndAdvance, phase, startRecallPhase, trialIndex]);

  const startSession = () => {
    sessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    trialRecordsRef.current = [];
    lastSubmissionPayloadRef.current = null;
    setSummary(null);
    setSyncState('idle');
    setSyncError(null);

    collectorRef.current.start();
    collectorRef.current.record('session_started', {
      schema_version: SCHEMA_VERSION,
      mode_id: config.modeId,
      difficulty: config.difficulty,
      trial_count: config.trialCount,
      families_count: config.families.length,
      show_duration_sec: config.showDurationSec,
      delay_sec: config.delaySec,
      draw_style: isRecognition ? null : config.drawStyle,
    });

    beginTrial(0);
  };

  const handleClearDrawing = useCallback(() => {
    if (phase !== 'recall' || isRecognition) return;
    currentClearedCountRef.current += 1;
    overwriteSamplesRef.current = new Array(SAMPLE_COUNT).fill(null);
    overwriteHistoryRef.current = [];
    strokesRef.current = [];
    controlPointsRef.current = [];
    controlHistoryRef.current = [];
    collectorRef.current.record('trial_draw_reset', {
      trial_index: trialIndex,
      kind: 'clear',
    });
    updateDrawingStats();
    renderMainCanvas();
  }, [isRecognition, phase, renderMainCanvas, trialIndex, updateDrawingStats]);

  const handleUndoDrawing = useCallback(() => {
    if (phase !== 'recall' || isRecognition) return;
    let changed = false;
    if (config.drawStyle === 'overwrite' && overwriteHistoryRef.current.length > 0) {
      overwriteSamplesRef.current = overwriteHistoryRef.current.pop()!;
      changed = true;
    } else if (config.drawStyle === 'freehand' && strokesRef.current.length > 0) {
      strokesRef.current.pop();
      changed = true;
    } else if (config.drawStyle === 'control-points' && controlHistoryRef.current.length > 0) {
      controlPointsRef.current = controlHistoryRef.current.pop()!;
      changed = true;
    }
    if (changed) {
      currentUndoCountRef.current += 1;
      collectorRef.current.record('trial_draw_reset', {
        trial_index: trialIndex,
        kind: 'undo',
      });
      updateDrawingStats();
      renderMainCanvas();
    }
  }, [config.drawStyle, isRecognition, phase, renderMainCanvas, trialIndex, updateDrawingStats]);

  const findHitControlPoint = (clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = 800 / Math.max(1, rect.width);
    const scaleY = 400 / Math.max(1, rect.height);
    const px = (clientX - rect.left) * scaleX;
    const py = (clientY - rect.top) * scaleY;

    let bestIdx: number | null = null;
    let bestDist = 16;
    for (let i = 0; i < controlPointsRef.current.length; i++) {
      const cp = controlPointsRef.current[i];
      const { cx, cy } = normToCanvas(cp.x, cp.y);
      const d = Math.hypot(px - cx, py - cy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const minAllowedX = isContinuation ? cueCutoffIdx / (SAMPLE_COUNT - 1) : 0;

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'recall' || isRecognition) return;
    if (e.button === 2) return; // right-click reserved for delete point
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    const rawPt = clientToNorm(e.clientX, e.clientY, canvas);
    const pt: ControlPoint = {
      x: Math.max(minAllowedX, rawPt.x),
      y: rawPt.y,
    };

    if (config.drawStyle === 'control-points') {
      const hitIdx = findHitControlPoint(e.clientX, e.clientY);
      controlHistoryRef.current.push(controlPointsRef.current.map((p) => ({ ...p })));
      if (controlHistoryRef.current.length > 40) controlHistoryRef.current.shift();

      if (hitIdx !== null) {
        dragPointIdxRef.current = hitIdx;
        isPointerDownRef.current = true;
      } else {
        if (rawPt.x < minAllowedX) {
          controlHistoryRef.current.pop();
          return;
        }
        controlPointsRef.current = [...controlPointsRef.current, pt].sort((a, b) => a.x - b.x);
        dragPointIdxRef.current = controlPointsRef.current.findIndex(
          (p) => p.x === pt.x && p.y === pt.y
        );
        currentStrokeCountRef.current += 1;
        isPointerDownRef.current = true;
      }
      updateDrawingStats();
      renderMainCanvas();
      return;
    }

    if (rawPt.x < minAllowedX && isContinuation) return;

    isPointerDownRef.current = true;
    lastPointRef.current = pt;
    currentStrokeCountRef.current += 1;

    if (config.drawStyle === 'overwrite') {
      overwriteHistoryRef.current.push([...overwriteSamplesRef.current]);
      if (overwriteHistoryRef.current.length > 40) overwriteHistoryRef.current.shift();
      writeSegmentToSamples(overwriteSamplesRef.current, pt, pt, cueCutoffIdx, SAMPLE_COUNT - 1);
    } else {
      strokesRef.current.push({ points: [pt] });
    }

    updateDrawingStats();
    renderMainCanvas();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== 'recall' || isRecognition) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rawPt = clientToNorm(e.clientX, e.clientY, canvas);
    const pt: ControlPoint = {
      x: Math.max(minAllowedX, rawPt.x),
      y: rawPt.y,
    };
    hoverNormRef.current = rawPt.x >= minAllowedX ? pt : null;

    if (config.drawStyle === 'control-points') {
      if (isPointerDownRef.current && dragPointIdxRef.current !== null) {
        const idx = dragPointIdxRef.current;
        controlPointsRef.current[idx] = pt;
        hoveredPointIdxRef.current = idx;
        updateDrawingStats();
      } else {
        hoveredPointIdxRef.current = findHitControlPoint(e.clientX, e.clientY);
      }
      renderMainCanvas();
      return;
    }

    if (!isPointerDownRef.current || !lastPointRef.current) {
      renderMainCanvas();
      return;
    }

    if (config.drawStyle === 'overwrite') {
      writeSegmentToSamples(
        overwriteSamplesRef.current,
        lastPointRef.current,
        pt,
        cueCutoffIdx,
        SAMPLE_COUNT - 1
      );
    } else {
      const currentStroke = strokesRef.current[strokesRef.current.length - 1];
      if (currentStroke) {
        currentStroke.points.push(pt);
      }
    }

    lastPointRef.current = pt;
    updateDrawingStats();
    renderMainCanvas();
  };

  const handlePointerUp = () => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    lastPointRef.current = null;
    dragPointIdxRef.current = null;
    if (config.drawStyle === 'control-points') {
      controlPointsRef.current.sort((a, b) => a.x - b.x);
    }
    updateDrawingStats();
    renderMainCanvas();
  };

  const handlePointerLeave = () => {
    hoverNormRef.current = null;
    if (!isPointerDownRef.current) {
      hoveredPointIdxRef.current = null;
      renderMainCanvas();
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (phase !== 'recall' || config.drawStyle !== 'control-points') return;
    e.preventDefault();
    const hitIdx = findHitControlPoint(e.clientX, e.clientY);
    if (hitIdx !== null) {
      controlHistoryRef.current.push(controlPointsRef.current.map((p) => ({ ...p })));
      controlPointsRef.current = controlPointsRef.current.filter((_, i) => i !== hitIdx);
      hoveredPointIdxRef.current = null;
      currentUndoCountRef.current += 1;
      updateDrawingStats();
      renderMainCanvas();
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (phase !== 'recall' || config.drawStyle !== 'control-points') return;
    const hitIdx = findHitControlPoint(e.clientX, e.clientY);
    if (hitIdx !== null) {
      controlHistoryRef.current.push(controlPointsRef.current.map((p) => ({ ...p })));
      controlPointsRef.current = controlPointsRef.current.filter((_, i) => i !== hitIdx);
      hoveredPointIdxRef.current = null;
      currentUndoCountRef.current += 1;
      updateDrawingStats();
      renderMainCanvas();
    }
  };

  const submitDrawingEvaluation = useCallback(() => {
    if (phase !== 'recall' || isRecognition || !currentFn) return;
    const recallTimeMs = Math.max(0, Math.round(performance.now() - phaseStartPerfRef.current));
    const userSamples = getCurrentUserSamples();
    if (countCoveredSamples(userSamples, cueCutoffIdx, SAMPLE_COUNT - 1) < 10) return;

    evaluatedUserSamplesRef.current = [...userSamples];
    const metrics = evaluateDrawing(
      currentFn.samples,
      userSamples,
      config.difficulty,
      cueCutoffIdx,
      SAMPLE_COUNT - 1
    );

    const record: TrialResultRecord = {
      trialIndex,
      family: currentFn.family,
      complexity: currentFn.complexity,
      score: metrics.score,
      hit: metrics.hit,
      maeNorm: metrics.maeNorm,
      rmseNorm: metrics.rmseNorm,
      maxErrorNorm: metrics.maxErrorNorm,
      correlation: metrics.correlation,
      coverage: metrics.coverage,
      verticalBias: metrics.verticalBias,
      amplitudeRatio: metrics.amplitudeRatio,
      viewTimeMs: currentViewTimeMsRef.current,
      recallTimeMs,
      strokeCount: currentStrokeCountRef.current,
      clearedCount: currentClearedCountRef.current,
      undoCount: currentUndoCountRef.current,
    };

    trialRecordsRef.current.push(record);
    collectorRef.current.record('trial_evaluated', {
      trial_index: record.trialIndex,
      family: record.family,
      complexity: record.complexity,
      score: record.score,
      hit: record.hit,
      mae_norm: record.maeNorm,
      rmse_norm: record.rmseNorm,
      max_error_norm: record.maxErrorNorm,
      correlation: record.correlation,
      coverage: record.coverage,
      vertical_bias: record.verticalBias,
      amplitude_ratio: record.amplitudeRatio,
      view_time_ms: record.viewTimeMs,
      recall_time_ms: record.recallTimeMs,
      stroke_count: record.strokeCount,
      cleared_count: record.clearedCount,
      undo_count: record.undoCount,
    });

    setLastMetrics(metrics);
    setLastResult(record);
    setPhase('feedback');
  }, [config.difficulty, cueCutoffIdx, currentFn, getCurrentUserSamples, isRecognition, phase, trialIndex]);

  const handleSelectRecognitionOption = useCallback(
    (option: RecognitionOption) => {
      if (phase !== 'recall' || !isRecognition || !currentFn) return;
      const recallTimeMs = Math.max(0, Math.round(performance.now() - phaseStartPerfRef.current));
      const isCorrect = option.distractorType === 'target';
      const metrics: EvaluationMetrics = {
        score: isCorrect ? 100 : 0,
        hit: isCorrect,
        maeNorm: isCorrect ? 0 : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).maeNorm,
        rmseNorm: isCorrect ? 0 : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).rmseNorm,
        maxErrorNorm: isCorrect
          ? 0
          : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).maxErrorNorm,
        correlation: isCorrect
          ? 1
          : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).correlation,
        coverage: 1,
        verticalBias: isCorrect
          ? 0
          : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).verticalBias,
        amplitudeRatio: isCorrect
          ? 1
          : evaluateDrawing(currentFn.samples, option.samples, config.difficulty).amplitudeRatio,
      };

      const record: TrialResultRecord = {
        trialIndex,
        family: currentFn.family,
        complexity: currentFn.complexity,
        score: metrics.score,
        hit: metrics.hit,
        maeNorm: metrics.maeNorm,
        rmseNorm: metrics.rmseNorm,
        maxErrorNorm: metrics.maxErrorNorm,
        correlation: metrics.correlation,
        coverage: 1,
        verticalBias: metrics.verticalBias,
        amplitudeRatio: metrics.amplitudeRatio,
        viewTimeMs: currentViewTimeMsRef.current,
        recallTimeMs,
        strokeCount: 1,
        clearedCount: 0,
        undoCount: 0,
        distractorType: option.distractorType,
      };

      trialRecordsRef.current.push(record);
      collectorRef.current.record('trial_evaluated', {
        trial_index: record.trialIndex,
        family: record.family,
        complexity: record.complexity,
        score: record.score,
        hit: record.hit,
        mae_norm: record.maeNorm,
        rmse_norm: record.rmseNorm,
        max_error_norm: record.maxErrorNorm,
        correlation: record.correlation,
        coverage: 1,
        view_time_ms: record.viewTimeMs,
        recall_time_ms: record.recallTimeMs,
        distractor_type: option.distractorType,
      });

      setSelectedOptionId(option.id);
      setLastMetrics(metrics);
      setLastResult(record);
      setPhase('feedback');
    },
    [config.difficulty, currentFn, isRecognition, phase, trialIndex]
  );

  const sendPayloadToServer = useCallback(async (payload: Parameters<typeof submitSession>[0]) => {
    setSyncState('saving');
    setSyncError(null);
    try {
      await submitSession(payload);
      setSyncState('saved');
    } catch (err) {
      console.error('Failed to submit function-memory session', err);
      setSyncState('error');
      setSyncError('Не удалось сохранить результат на сервере (можно повторить отправку).');
    }
  }, []);

  const finishSession = useCallback(async () => {
    const records = trialRecordsRef.current;
    const totalTrials = records.length || 1;
    const passedTrials = records.filter((r) => r.hit).length;
    const hitRate = roundNum(passedTrials / totalTrials, 3);
    const meanScore = Math.round(records.reduce((a, r) => a + r.score, 0) / totalTrials);
    const bestTrialScore = records.length ? Math.max(...records.map((r) => r.score)) : 0;
    const worstTrialScore = records.length ? Math.min(...records.map((r) => r.score)) : 0;
    const meanMaeNorm = roundNum(records.reduce((a, r) => a + r.maeNorm, 0) / totalTrials, 3);
    const meanRmseNorm = roundNum(records.reduce((a, r) => a + r.rmseNorm, 0) / totalTrials, 3);
    const corrRecords = records.filter((r) => r.correlation !== null);
    const meanCorrelation =
      corrRecords.length > 0
        ? roundNum(
            corrRecords.reduce((a, r) => a + (r.correlation ?? 0), 0) / corrRecords.length,
            3
          )
        : null;
    const meanCoverage = roundNum(records.reduce((a, r) => a + r.coverage, 0) / totalTrials, 3);
    const meanViewTimeMs = Math.round(records.reduce((a, r) => a + r.viewTimeMs, 0) / totalTrials);
    const meanRecallTimeMs = Math.round(
      records.reduce((a, r) => a + r.recallTimeMs, 0) / totalTrials
    );
    const totalClears = records.reduce((a, r) => a + r.clearedCount, 0);
    const totalUndos = records.reduce((a, r) => a + r.undoCount, 0);

    const byFamily: Partial<Record<FunctionFamily, FamilyStats>> = {};
    for (const r of records) {
      const existing = byFamily[r.family];
      if (!existing) {
        byFamily[r.family] = {
          count: 1,
          passed: r.hit ? 1 : 0,
          hitRate: r.hit ? 1 : 0,
          meanScore: r.score,
        };
      } else {
        const nextCount = existing.count + 1;
        const nextPassed = existing.passed + (r.hit ? 1 : 0);
        byFamily[r.family] = {
          count: nextCount,
          passed: nextPassed,
          hitRate: roundNum(nextPassed / nextCount, 3),
          meanScore: Math.round((existing.meanScore * existing.count + r.score) / nextCount),
        };
      }
    }

    collectorRef.current.record('session_completed', {
      total_trials: records.length,
      passed_trials: passedTrials,
      hit_rate: hitRate,
      mean_score: meanScore,
    });

    const resultSummary: FunctionMemorySummary = {
      schema_version: SCHEMA_VERSION,
      hitRate,
      meanTrialTimeMs: meanRecallTimeMs,
      totalErrors: records.length - passedTrials,
      totalTrials: records.length,
      passedTrials,
      meanScore,
      bestTrialScore,
      worstTrialScore,
      meanMaeNorm,
      meanRmseNorm,
      meanCorrelation,
      meanCoverage,
      meanViewTimeMs,
      meanRecallTimeMs,
      totalClears,
      totalUndos,
      byFamily,
      trials: records,
    };

    // Only session settings & scalar results — ZERO function coordinates!
    const submissionPayload: Parameters<typeof submitSession>[0] = {
      app_id: appManifest.app_id,
      mode_id: config.modeId,
      config: {
        preset_name: `${config.modeId}-${config.difficulty}`,
        trial_count: config.trialCount,
        difficulty: config.difficulty,
        families: config.families,
        show_duration_sec: config.showDurationSec,
        delay_sec: config.delaySec,
        draw_style: isRecognition ? null : config.drawStyle,
        cue_fraction: isContinuation ? config.cueFraction : null,
        show_grid: config.showGrid,
        show_axes: config.showAxes,
        show_axis_labels: config.showAxisLabels,
        show_key_points: config.showKeyPoints,
        show_formula_hint: config.showFormulaHint,
      },
      events: collectorRef.current.flush(),
      summary: resultSummary,
      client_session_id: sessionIdRef.current,
      started_at: startedAtRef.current,
      finished_at: new Date().toISOString(),
    };

    lastSubmissionPayloadRef.current = submissionPayload;
    setSummary(resultSummary);
    setPhase('summary');
    await sendPayloadToServer(submissionPayload);
  }, [appManifest.app_id, config, isContinuation, isRecognition, sendPayloadToServer]);

  const handleNext = useCallback(() => {
    if (trialIndex + 1 >= config.trialCount) {
      finishSession();
    } else {
      beginTrial(trialIndex + 1);
    }
  }, [beginTrial, config.trialCount, finishSession, trialIndex]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (phase === 'viewing') {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          hideFunctionAndAdvance(true);
        }
        return;
      }

      if (phase === 'recall') {
        if (isRecognition) {
          if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
            const idx = Number(e.code.replace('Digit', '')) - 1;
            const opt = recognitionOptions[idx];
            if (opt) {
              e.preventDefault();
              handleSelectRecognitionOption(opt);
            }
          }
          return;
        }
        if (e.code === 'Enter' && coveragePct >= 15) {
          e.preventDefault();
          submitDrawingEvaluation();
        } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
          e.preventDefault();
          handleUndoDrawing();
        } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          handleClearDrawing();
        }
        return;
      }

      if (phase === 'feedback') {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          handleNext();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    coveragePct,
    handleClearDrawing,
    handleNext,
    handleSelectRecognitionOption,
    handleUndoDrawing,
    hideFunctionAndAdvance,
    isRecognition,
    phase,
    recognitionOptions,
    submitDrawingEvaluation,
  ]);

  const toggleFamily = (family: FunctionFamily) => {
    setConfig((prev) => {
      const exists = prev.families.includes(family);
      if (exists && prev.families.length === 1) return prev; // keep at least 1
      return {
        ...prev,
        families: exists
          ? prev.families.filter((f) => f !== family)
          : [...prev.families, family],
      };
    });
  };

  const progressPct =
    phase === 'viewing' && config.showDurationSec > 0
      ? Math.max(0, Math.min(100, (remainingMs / (config.showDurationSec * 1000)) * 100))
      : phase === 'delay' && config.delaySec > 0
        ? Math.max(0, Math.min(100, (remainingMs / (config.delaySec * 1000)) * 100))
        : 0;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-6">
        <button
          onClick={onBack}
          className="flex items-center space-x-2 text-slate-400 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Назад к каталогу</span>
        </button>

        {phase !== 'config' && phase !== 'summary' && (
          <div className="flex items-center space-x-3 text-sm">
            <span className="px-3 py-1 rounded-full bg-slate-900 border border-slate-800 text-slate-300 font-medium">
              Раунд {trialIndex + 1} / {config.trialCount}
            </span>
            <span className={`px-3 py-1 rounded-full border text-xs font-semibold ${diffCfg.badgeColor}`}>
              {diffCfg.title}
            </span>
            <button
              onClick={() => setPhase('config')}
              className="text-slate-500 hover:text-slate-300 transition text-xs flex items-center space-x-1"
              title="Вернуться к настройкам"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Настройки</span>
            </button>
          </div>
        )}
      </div>

      {/* CONFIG PHASE */}
      {phase === 'config' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl space-y-8">
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
            <div>
              <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-indigo-500/15 text-indigo-300 text-xs font-semibold mb-3 border border-indigo-500/20">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Визуальная рабочая память</span>
              </div>
              <h1 className="text-2xl md:text-3xl font-extrabold text-white mb-2">
                {appManifest.title}
              </h1>
              <p className="text-slate-400 text-sm md:text-base max-w-2xl leading-relaxed">
                Запомните форму графика функции и воспроизведите её по памяти. Кривые и координаты
                обрабатываются строго локально — на сервер отправляются только итоговые метрики.
              </p>
            </div>
          </div>

          {/* Mode selector */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
              1. Режим теста
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {MODE_OPTIONS.map((mode) => {
                const Icon = mode.icon;
                const active = config.modeId === mode.id;
                return (
                  <button
                    key={mode.id}
                    onClick={() => setConfig((prev) => ({ ...prev, modeId: mode.id }))}
                    className={`text-left p-4 rounded-2xl border transition flex flex-col justify-between ${
                      active
                        ? 'bg-indigo-600/15 border-indigo-500 shadow-lg shadow-indigo-900/20'
                        : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-center space-x-2.5 mb-2">
                        <div
                          className={`p-2 rounded-xl ${
                            active ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="font-bold text-white text-sm">{mode.title}</span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{mode.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Difficulty + Trials + Timing */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                2. Уровень сложности
              </h2>
              <div className="grid grid-cols-2 gap-3">
                {(Object.keys(DIFFICULTY_CONFIGS) as DifficultyId[]).map((diffId) => {
                  const d = DIFFICULTY_CONFIGS[diffId];
                  const active = config.difficulty === diffId;
                  return (
                    <button
                      key={diffId}
                      onClick={() => setConfig((prev) => ({ ...prev, difficulty: diffId }))}
                      className={`text-left p-3.5 rounded-xl border transition ${
                        active
                          ? 'bg-indigo-600/15 border-indigo-500'
                          : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-bold text-white">{d.title}</span>
                        <span className="text-[11px] font-mono text-slate-400">
                          порог {d.passThreshold}%
                        </span>
                      </div>
                      <div className="text-xs text-slate-400">{d.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4">
              <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                3. Параметры раунда
              </h2>

              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 space-y-4">
                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-2">
                    <span>Количество функций</span>
                    <span className="text-white font-semibold">{config.trialCount}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {[3, 5, 8, 12].map((n) => (
                      <button
                        key={n}
                        onClick={() => setConfig((prev) => ({ ...prev, trialCount: n }))}
                        className={`py-2 rounded-lg text-sm font-semibold border transition ${
                          config.trialCount === n
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-2">
                    <span>Время показа графика</span>
                    <span className="text-white font-semibold">
                      {config.showDurationSec === 0 ? 'Вручную' : `${config.showDurationSec} с`}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {[0, 2, 4, 6, 10].map((sec) => (
                      <button
                        key={sec}
                        onClick={() => setConfig((prev) => ({ ...prev, showDurationSec: sec }))}
                        className={`py-1.5 rounded-lg text-xs font-semibold border transition ${
                          config.showDurationSec === sec
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {sec === 0 ? 'Ручн.' : `${sec} с`}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-xs text-slate-400 mb-2">
                    <span>Пауза удержания (экран скрыт)</span>
                    <span className="text-white font-semibold">
                      {config.delaySec === 0 ? 'Без паузы' : `${config.delaySec} с`}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {[0, 1, 2, 4].map((sec) => (
                      <button
                        key={sec}
                        onClick={() => setConfig((prev) => ({ ...prev, delaySec: sec }))}
                        className={`py-1.5 rounded-lg text-xs font-semibold border transition ${
                          config.delaySec === sec
                            ? 'bg-indigo-600 border-indigo-500 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {sec === 0 ? '0 с' : `${sec} с`}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Function families */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                4. Типы функций ({config.families.length} / {ALL_FAMILIES.length})
              </h2>
              <button
                onClick={() => setConfig((prev) => ({ ...prev, families: [...ALL_FAMILIES] }))}
                className="text-xs text-indigo-400 hover:text-indigo-300 transition"
              >
                Выбрать все
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {ALL_FAMILIES.map((family) => {
                const meta = FAMILY_META[family];
                const active = config.families.includes(family);
                return (
                  <button
                    key={family}
                    onClick={() => toggleFamily(family)}
                    title={meta.description}
                    className={`p-3 rounded-xl border text-left transition ${
                      active
                        ? 'bg-indigo-600/20 border-indigo-500 text-white'
                        : 'bg-slate-950/60 border-slate-800 text-slate-500 hover:text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div
                      className={`text-sm font-mono font-bold mb-0.5 ${
                        active ? 'text-indigo-300' : 'text-slate-500'
                      }`}
                    >
                      {meta.short}
                    </div>
                    <div className="text-xs font-medium truncate">{meta.title}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Draw style & Visual hints */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {!isRecognition && (
              <div className="space-y-3">
                <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                  5. Инструмент рисования
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {DRAW_STYLE_OPTIONS.map((opt) => {
                    const active = config.drawStyle === opt.id;
                    return (
                      <button
                        key={opt.id}
                        onClick={() => setConfig((prev) => ({ ...prev, drawStyle: opt.id }))}
                        className={`p-3 rounded-xl border text-left transition ${
                          active
                            ? 'bg-emerald-600/15 border-emerald-500/70'
                            : 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-bold text-white mb-0.5 flex items-center space-x-1.5">
                          {opt.id === 'control-points' ? (
                            <MousePointer2 className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Pencil className="w-3.5 h-3.5 text-emerald-400" />
                          )}
                          <span>{opt.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 leading-snug">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
                {isContinuation && (
                  <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-4">
                    <span className="text-xs text-slate-400">Видимая часть-подсказка</span>
                    <div className="flex space-x-1.5">
                      {[0.25, 0.35, 0.5].map((frac) => (
                        <button
                          key={frac}
                          onClick={() => setConfig((prev) => ({ ...prev, cueFraction: frac }))}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                            config.cueFraction === frac
                              ? 'bg-indigo-600 border-indigo-500 text-white'
                              : 'bg-slate-900 border-slate-800 text-slate-300'
                          }`}
                        >
                          {Math.round(frac * 100)}%
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className={`space-y-3 ${isRecognition ? 'lg:col-span-2' : ''}`}>
              <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
                {isRecognition ? '5. Отображение' : '6. Отображение и подсказки'}
              </h2>
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {[
                  { key: 'showGrid', label: 'Координатная сетка', icon: Grid3X3 },
                  { key: 'showAxes', label: 'Оси X и Y', icon: Activity },
                  { key: 'showAxisLabels', label: 'Числовые подписи осей', icon: Layers },
                  { key: 'showFormulaHint', label: 'Подпись типа функции', icon: Eye },
                  ...(!isRecognition
                    ? [{ key: 'showKeyPoints', label: 'Якоря начала и конца', icon: Sparkles }]
                    : []),
                ].map((item) => {
                  const k = item.key as keyof SessionConfig;
                  const checked = Boolean(config[k]);
                  return (
                    <label
                      key={item.key}
                      className="flex items-center justify-between cursor-pointer select-none px-3 py-2 rounded-xl bg-slate-900/70 border border-slate-800 hover:border-slate-700 transition"
                    >
                      <span className="text-xs text-slate-200 font-medium">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, [k]: e.target.checked }))
                        }
                        className="accent-indigo-500 w-4 h-4 rounded"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          <button
            onClick={startSession}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-base rounded-2xl shadow-lg shadow-indigo-900/30 transition flex items-center justify-center space-x-2"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>Начать тест ({config.trialCount} раундов)</span>
          </button>
        </div>
      )}

      {/* ACTIVE TRIAL: VIEWING / DELAY / RECALL / FEEDBACK */}
      {(phase === 'viewing' || phase === 'delay' || phase === 'recall' || phase === 'feedback') &&
        currentFn && (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 md:p-7 shadow-2xl space-y-5">
            {/* Header strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center space-x-3">
                {phase === 'viewing' && (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-indigo-500/20 text-indigo-300 text-xs font-semibold border border-indigo-500/30">
                    <Eye className="w-3.5 h-3.5" />
                    <span>Запоминайте график</span>
                  </span>
                )}
                {phase === 'delay' && (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-purple-500/20 text-purple-300 text-xs font-semibold border border-purple-500/30">
                    <Clock className="w-3.5 h-3.5" />
                    <span>Пауза удержания</span>
                  </span>
                )}
                {phase === 'recall' && (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-semibold border border-emerald-500/30">
                    {isRecognition ? <Layers className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                    <span>
                      {isRecognition
                        ? 'Выберите точный график'
                        : isContinuation
                          ? 'Дорисуйте скрытую часть'
                          : 'Воспроизведите график'}
                    </span>
                  </span>
                )}
                {phase === 'feedback' && lastMetrics && (
                  <span
                    className={`inline-flex items-center space-x-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                      lastMetrics.hit
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/30'
                    }`}
                  >
                    {lastMetrics.hit ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                    <span>{lastMetrics.hit ? 'Зачёт' : 'Ниже порога'}</span>
                  </span>
                )}

                {config.showFormulaHint && (
                  <span className="text-xs font-mono text-slate-300 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
                    {currentFn.label}
                  </span>
                )}
              </div>

              <div className="flex items-center space-x-3 text-xs text-slate-400">
                {phase === 'viewing' && config.showDurationSec > 0 && (
                  <span className="font-mono text-indigo-300 font-bold text-sm">
                    {(remainingMs / 1000).toFixed(1)} с
                  </span>
                )}
                {phase === 'delay' && (
                  <span className="font-mono text-purple-300 font-bold text-sm">
                    {(remainingMs / 1000).toFixed(1)} с
                  </span>
                )}
                {phase === 'recall' && !isRecognition && (
                  <span className="font-mono text-slate-300">
                    Покрытие:{' '}
                    <strong className={coveragePct >= diffCfg.minCoverage * 100 ? 'text-emerald-400' : 'text-amber-400'}>
                      {coveragePct}%
                    </strong>
                    {config.drawStyle === 'control-points' && (
                      <span className="ml-2 text-slate-400">({controlCount} т.)</span>
                    )}
                  </span>
                )}
              </div>
            </div>

            {/* Countdown progress bar */}
            {(phase === 'viewing' && config.showDurationSec > 0) || phase === 'delay' ? (
              <div className="h-1.5 w-full bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                <div
                  className={`h-full transition-none ${
                    phase === 'delay' ? 'bg-purple-500' : 'bg-indigo-500'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            ) : null}

            {/* Main Canvas (shown in viewing, delay, drawing recall, and feedback) */}
            {!(phase === 'recall' && isRecognition) && (
              <div className="relative rounded-2xl overflow-hidden border border-slate-800 shadow-inner bg-slate-950">
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onPointerLeave={handlePointerLeave}
                  onContextMenu={handleContextMenu}
                  onDoubleClick={handleDoubleClick}
                  className={`w-full h-auto block select-none ${
                    phase === 'recall' && !isRecognition
                      ? config.drawStyle === 'control-points'
                        ? 'cursor-pointer touch-none'
                        : 'cursor-crosshair touch-none'
                      : 'cursor-default'
                  }`}
                />
              </div>
            )}

            {/* Recognition MCQ grid during recall */}
            {phase === 'recall' && isRecognition && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {recognitionOptions.map((opt, idx) => (
                  <button
                    key={opt.id}
                    onClick={() => handleSelectRecognitionOption(opt)}
                    className="group p-3 bg-slate-950 border border-slate-800 hover:border-indigo-500 rounded-2xl transition text-left space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-300 group-hover:text-white">
                        Вариант {idx + 1}
                      </span>
                      <kbd className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-400 font-mono text-[11px]">
                        {idx + 1}
                      </kbd>
                    </div>
                    <ThumbnailCanvas
                      samples={opt.samples}
                      showGrid={config.showGrid}
                      strokeColor="#a5b4fc"
                    />
                  </button>
                ))}
              </div>
            )}

            {/* Feedback legend & metrics */}
            {phase === 'feedback' && lastMetrics && lastResult && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center space-x-1.5">
                      <span className="w-5 border-t-2 border-dashed border-indigo-400 inline-block" />
                      <span>Оригинал</span>
                    </span>
                    <span className="inline-flex items-center space-x-1.5">
                      <span
                        className={`w-5 h-0.5 inline-block ${
                          isRecognition && !lastMetrics.hit ? 'bg-rose-400' : 'bg-emerald-400'
                        }`}
                      />
                      <span>{isRecognition ? 'Ваш выбор' : 'Ваш рисунок'}</span>
                    </span>
                    {!isRecognition && (
                      <span className="inline-flex items-center space-x-1.5">
                        <span className="w-3 h-3 rounded bg-emerald-500/30 border border-emerald-500/40 inline-block" />
                        <span className="w-3 h-3 rounded bg-amber-500/30 border border-amber-500/40 inline-block" />
                        <span className="w-3 h-3 rounded bg-rose-500/30 border border-rose-500/40 inline-block" />
                        <span>Зона отклонения</span>
                      </span>
                    )}
                  </div>
                  <span className="text-slate-300 font-medium">
                    {buildDiagnosticHint(lastMetrics, isRecognition)}
                  </span>
                </div>

                {isRecognition && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {recognitionOptions.map((opt, idx) => {
                      const isTarget = opt.distractorType === 'target';
                      const isPicked = opt.id === selectedOptionId;
                      return (
                        <div
                          key={opt.id}
                          className={`p-2.5 rounded-xl border ${
                            isTarget
                              ? 'border-emerald-500 bg-emerald-500/10'
                              : isPicked
                                ? 'border-rose-500 bg-rose-500/10'
                                : 'border-slate-800 bg-slate-950/60 opacity-65'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] mb-1.5">
                            <span className="font-semibold text-slate-200">#{idx + 1}</span>
                            <span
                              className={
                                isTarget
                                  ? 'text-emerald-300 font-semibold'
                                  : isPicked
                                    ? 'text-rose-300 font-semibold'
                                    : 'text-slate-500'
                              }
                            >
                              {isTarget ? 'Верный' : opt.label}
                            </span>
                          </div>
                          <ThumbnailCanvas
                            samples={opt.samples}
                            overlaySamples={!isTarget ? currentFn.samples : undefined}
                            strokeColor={isTarget ? '#34d399' : isPicked ? '#fb7185' : '#64748b'}
                            showGrid={config.showGrid}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                  <div className={`p-3.5 rounded-xl border ${scoreBgClass(lastMetrics.score)}`}>
                    <div className="text-[11px] text-slate-400">Точность</div>
                    <div className={`text-2xl font-extrabold ${scoreColorClass(lastMetrics.score)}`}>
                      {lastMetrics.score}%
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950">
                    <div className="text-[11px] text-slate-400">Корреляция формы</div>
                    <div className="text-xl font-bold text-indigo-300 font-mono">
                      {lastMetrics.correlation !== null ? lastMetrics.correlation.toFixed(2) : '—'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950">
                    <div className="text-[11px] text-slate-400">Ошибка RMSE</div>
                    <div className="text-xl font-bold text-amber-300 font-mono">
                      {(lastMetrics.rmseNorm * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950">
                    <div className="text-[11px] text-slate-400">Сдвиг по Y</div>
                    <div className="text-xl font-bold text-cyan-300 font-mono">
                      {lastMetrics.verticalBias >= 0 ? '+' : ''}
                      {(lastMetrics.verticalBias * 100).toFixed(0)}%
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-950">
                    <div className="text-[11px] text-slate-400">Время ответа</div>
                    <div className="text-xl font-bold text-slate-200 font-mono">
                      {formatSec(lastResult.recallTimeMs)}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Action bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              {phase === 'viewing' && (
                <>
                  <div className="text-xs text-slate-400">
                    Подсказка: нажмите <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">Space</kbd>, когда запомните форму.
                  </div>
                  <button
                    onClick={() => hideFunctionAndAdvance(true)}
                    className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg transition flex items-center space-x-2"
                  >
                    <EyeOff className="w-4 h-4" />
                    <span>{isRecognition ? 'Я запомнил, к выбору!' : 'Я запомнил, рисовать!'}</span>
                  </button>
                </>
              )}

              {phase === 'delay' && (
                <div className="w-full text-center text-xs text-slate-400 py-1">
                  Не отвлекайтесь — удерживайте образ функции до начала воспроизведения...
                </div>
              )}

              {phase === 'recall' && !isRecognition && (
                <>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={handleUndoDrawing}
                      disabled={!canUndo}
                      className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-sm font-medium transition flex items-center space-x-1.5"
                      title="Отменить (Ctrl+Z)"
                    >
                      <Undo2 className="w-4 h-4" />
                      <span>Отменить</span>
                    </button>
                    <button
                      onClick={handleClearDrawing}
                      className="px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium transition flex items-center space-x-1.5"
                      title="Очистить (R)"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Очистить</span>
                    </button>
                    <span className="hidden md:inline text-xs text-slate-500 ml-2">
                      {config.drawStyle === 'control-points'
                        ? 'Клик — точка, перетаскивание — правка, двойной клик — удалить'
                        : 'Ведите курсором или пальцем вдоль оси X'}
                    </span>
                  </div>

                  <button
                    onClick={submitDrawingEvaluation}
                    disabled={coveragePct < 15}
                    className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-lg transition flex items-center space-x-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{coveragePct < 15 ? 'Нарисуйте кривую' : 'Проверить'}</span>
                  </button>
                </>
              )}

              {phase === 'recall' && isRecognition && (
                <div className="w-full text-center text-xs text-slate-400">
                  Кликните по подходящей карточке или нажмите клавиши{' '}
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">1</kbd>–
                  <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">4</kbd>.
                </div>
              )}

              {phase === 'feedback' && (
                <>
                  <div className="text-xs text-slate-400">
                    Нажмите <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">Space</kbd> или{' '}
                    <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">Enter</kbd> для продолжения.
                  </div>
                  <button
                    onClick={handleNext}
                    className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl shadow-lg transition"
                  >
                    {trialIndex + 1 >= config.trialCount ? 'Показать итоги →' : 'Следующая функция →'}
                  </button>
                </>
              )}
            </div>
          </div>
        )}

      {/* SUMMARY PHASE */}
      {phase === 'summary' && summary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 md:p-8 shadow-2xl space-y-8">
          <div className="text-center">
            <div className="w-16 h-16 bg-indigo-500/20 text-indigo-400 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Award className="w-8 h-8" />
            </div>
            <h2 className="text-3xl font-extrabold text-white mb-2">Тест завершён!</h2>
            <p className="text-slate-400 text-sm">
              На сервер отправлены только результирующие и промежуточные метрики без координат кривых.
            </p>
            <div className="mt-3 flex items-center justify-center">
              {syncState === 'saving' && (
                <span className="text-xs text-slate-400">Сохранение результатов...</span>
              )}
              {syncState === 'saved' && (
                <span className="inline-flex items-center space-x-1.5 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-3 py-1 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Результаты сохранены</span>
                </span>
              )}
              {syncState === 'error' && (
                <div className="inline-flex items-center space-x-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 px-3 py-1.5 rounded-full">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{syncError}</span>
                  <button
                    onClick={() =>
                      lastSubmissionPayloadRef.current &&
                      sendPayloadToServer(lastSubmissionPayloadRef.current)
                    }
                    className="underline font-semibold hover:text-white"
                  >
                    Повторить
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className={`p-5 rounded-2xl border text-center ${scoreBgClass(summary.meanScore)}`}>
              <div className="text-xs text-slate-400 mb-1">Средняя точность</div>
              <div className={`text-3xl font-extrabold ${scoreColorClass(summary.meanScore)}`}>
                {summary.meanScore}%
              </div>
            </div>
            <div className="p-5 rounded-2xl border border-slate-800 bg-slate-950 text-center">
              <div className="text-xs text-slate-400 mb-1">Зачтено раундов</div>
              <div className="text-3xl font-bold text-emerald-400">
                {summary.passedTrials} / {summary.totalTrials}
              </div>
            </div>
            <div className="p-5 rounded-2xl border border-slate-800 bg-slate-950 text-center">
              <div className="text-xs text-slate-400 mb-1">Ср. корреляция</div>
              <div className="text-3xl font-bold text-indigo-400 font-mono">
                {summary.meanCorrelation !== null ? summary.meanCorrelation.toFixed(2) : '—'}
              </div>
            </div>
            <div className="p-5 rounded-2xl border border-slate-800 bg-slate-950 text-center">
              <div className="text-xs text-slate-400 mb-1">Ср. время ответа</div>
              <div className="text-3xl font-bold text-cyan-400 font-mono">
                {formatSec(summary.meanRecallTimeMs)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-400">Лучший раунд</div>
              <div className="text-lg font-bold text-emerald-300">{summary.bestTrialScore}%</div>
            </div>
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-400">Худший раунд</div>
              <div className="text-lg font-bold text-rose-300">{summary.worstTrialScore}%</div>
            </div>
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-400">Ср. RMSE / MAE</div>
              <div className="text-sm font-bold text-amber-300 font-mono mt-1">
                {(summary.meanRmseNorm * 100).toFixed(1)}% / {(summary.meanMaeNorm * 100).toFixed(1)}%
              </div>
            </div>
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
              <div className="text-[11px] text-slate-400">Ср. время запоминания</div>
              <div className="text-lg font-bold text-indigo-300 font-mono">
                {formatSec(summary.meanViewTimeMs)}
              </div>
            </div>
          </div>

          {/* Breakdown by family */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
              Результаты по типам функций
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(Object.entries(summary.byFamily) as Array<[FunctionFamily, FamilyStats]>).map(
                ([family, st]) => (
                  <div
                    key={family}
                    className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        {FAMILY_META[family].title}{' '}
                        <span className="text-slate-500 font-mono">({st.count})</span>
                      </span>
                      <span className={`font-bold ${scoreColorClass(st.meanScore)}`}>
                        {st.meanScore}%
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-900 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-indigo-500 rounded-full"
                        style={{ width: `${st.meanScore}%` }}
                      />
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Per-trial scalar table */}
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">
              Сводка раундов
            </h3>
            <div className="overflow-x-auto rounded-2xl border border-slate-800">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-950 text-xs text-slate-400 uppercase">
                  <tr>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Тип функции</th>
                    <th className="px-4 py-3">Точность</th>
                    <th className="px-4 py-3">RMSE</th>
                    <th className="px-4 py-3">Корр. (r)</th>
                    <th className="px-4 py-3">Показ</th>
                    <th className="px-4 py-3">Ответ</th>
                    <th className="px-4 py-3">Статус</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 bg-slate-900/60">
                  {summary.trials.map((t) => (
                    <tr key={t.trialIndex} className="hover:bg-slate-800/40 transition">
                      <td className="px-4 py-2.5 font-mono text-slate-400">{t.trialIndex + 1}</td>
                      <td className="px-4 py-2.5 text-slate-200">{FAMILY_META[t.family].title}</td>
                      <td className={`px-4 py-2.5 font-bold font-mono ${scoreColorClass(t.score)}`}>
                        {t.score}%
                      </td>
                      <td className="px-4 py-2.5 font-mono text-amber-300">
                        {(t.rmseNorm * 100).toFixed(1)}%
                      </td>
                      <td className="px-4 py-2.5 font-mono text-indigo-300">
                        {t.correlation !== null ? t.correlation.toFixed(2) : '—'}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-400">
                        {formatSec(t.viewTimeMs)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">
                        {formatSec(t.recallTimeMs)}
                      </td>
                      <td className="px-4 py-2.5">
                        {t.hit ? (
                          <span className="text-emerald-400 text-xs font-semibold">Зачёт</span>
                        ) : (
                          <span className="text-rose-400 text-xs font-semibold">Мимо</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <button
              onClick={startSession}
              className="px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold rounded-xl shadow-lg transition flex items-center space-x-2"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Пройти снова</span>
            </button>
            <button
              onClick={() => setPhase('config')}
              className="px-6 py-3 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-xl transition flex items-center space-x-2"
            >
              <Settings2 className="w-4 h-4" />
              <span>Настройки</span>
            </button>
            <button
              onClick={onBack}
              className="px-6 py-3 bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 font-semibold rounded-xl transition"
            >
              В каталог
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
