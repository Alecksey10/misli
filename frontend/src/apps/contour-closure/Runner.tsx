import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, RotateCcw, ZoomIn, ZoomOut, SkipForward, CheckCircle2, Award, Clock } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import { SessionEventCollector, type AppRunnerProps } from '../contract';
import { generateTestItems, type TestItem, type Point } from './generator';
import { calculateTrialMetrics } from './math';

export const ContourClosureRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  // Stages: 'select-mode' | 'executing' | 'summary'
  const [stage, setStage] = useState<'select-mode' | 'executing' | 'summary'>('select-mode');
  const [selectedModeId, setSelectedModeId] = useState<string>('standard');
  const [isTimed, setIsTimed] = useState<boolean>(false);
  const [timeLimitSec, setTimeLimitSec] = useState<number>(45);

  // Execution state
  const [items, setItems] = useState<TestItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [strokes, setStrokes] = useState<Point[][]>([[]]);
  const [isDrawing, setIsDrawing] = useState<boolean>(false);

  // Zoom & Pan state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const panStartRef = useRef<Point>({ x: 0, y: 0 });

  // Timer & Metrics state
  const [timeLeft, setTimeLeft] = useState<number>(45);
  const startTimeRef = useRef<number>(Date.now());
  const trialStartTimeRef = useRef<number>(Date.now());
  const trialResultsRef = useRef<any[]>([]);
  const eventCollectorRef = useRef<SessionEventCollector>(new SessionEventCollector());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Start Session
  const handleStartSession = (modeId: string, timed: boolean) => {
    setSelectedModeId(modeId);
    setIsTimed(timed);
    const count = 6;
    const generated = generateTestItems(count, modeId);
    setItems(generated);
    setCurrentIndex(0);
    trialResultsRef.current = [];
    eventCollectorRef.current.start();
    eventCollectorRef.current.record('session_start', { modeId, timed });

    startTimeRef.current = Date.now();
    trialStartTimeRef.current = Date.now();
    setStage('executing');
    if (timed) {
      setTimeLeft(timeLimitSec);
    }
  };

  // Timer Effect
  useEffect(() => {
    if (stage !== 'executing' || !isTimed) return;
    const timer = setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timer);
          handleFinishTestDueToTime();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [stage, isTimed, currentIndex]);

  const handleFinishTestDueToTime = () => {
    finalizeAndSubmit();
  };

  // Canvas Drawing Handlers
  const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;
    // Account for zoom and pan
    const x = (clientX - rect.width / 2 - pan.x) / zoom + 400;
    const y = (clientY - rect.height / 2 - pan.y) / zoom + 250;
    return { x, y };
  };

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || e.shiftKey) {
      setIsPanning(true);
      panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
      return;
    }
    setIsDrawing(true);
    const pt = getCanvasPoint(e);
    setStrokes(prev => [...prev, [pt]]);
    eventCollectorRef.current.record('stroke_start', { trialIndex: currentIndex, point: pt });
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isPanning) {
      setPan({ x: e.clientX - panStartRef.current.x, y: e.clientY - panStartRef.current.y });
      return;
    }
    if (!isDrawing) return;
    const pt = getCanvasPoint(e);
    setStrokes(prev => {
      const updated = [...prev];
      const currentStroke = [...updated[updated.length - 1], pt];
      updated[updated.length - 1] = currentStroke;
      return updated;
    });
  };

  const stopDrawing = () => {
    if (isPanning) {
      setIsPanning(false);
      return;
    }
    if (isDrawing) {
      setIsDrawing(false);
      eventCollectorRef.current.record('stroke_end', { trialIndex: currentIndex, strokesCount: strokes.length });
    }
  };

  // Runtime Controls
  const handleUndo = () => {
    setStrokes(prev => (prev.length > 1 ? prev.slice(0, prev.length - 1) : [[]]));
    eventCollectorRef.current.record('undo', { trialIndex: currentIndex });
  };

  const handleSkip = () => {
    recordCurrentTrial(true);
    advanceOrFinish();
  };

  const recordCurrentTrial = (skipped = false) => {
    const item = items[currentIndex];
    const duration = Date.now() - trialStartTimeRef.current;
    const flatStrokes = strokes.flat();
    const metrics = skipped
      ? { errorScore: 200, accuracy: 0, jitter: 0, userStrokeLength: 0, trueLength: 100, durationMs: duration }
      : calculateTrialMetrics(flatStrokes, item.hiddenSegment, item.fullPath, duration);

    trialResultsRef.current.push({
      trialIndex: currentIndex,
      itemId: item.id,
      skipped,
      ...metrics,
    });
    eventCollectorRef.current.record('trial_complete', { trialIndex: currentIndex, skipped, ...metrics });
  };

  const advanceOrFinish = () => {
    if (currentIndex + 1 < items.length) {
      setCurrentIndex(prev => prev + 1);
      setStrokes([[]]);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      trialStartTimeRef.current = Date.now();
    } else {
      finalizeAndSubmit();
    }
  };

  const handleNextTrial = () => {
    recordCurrentTrial(false);
    advanceOrFinish();
  };

  const finalizeAndSubmit = () => {
    setStage('summary');
    eventCollectorRef.current.record('session_summary', { totalTrials: trialResultsRef.current.length });
    
    const results = trialResultsRef.current;
    const meanAccuracy = results.length ? results.reduce((acc, r) => acc + r.accuracy, 0) / results.length : 0;
    const meanJitter = results.length ? results.reduce((acc, r) => acc + r.jitter, 0) / results.length : 0;
    const meanDuration = results.length ? results.reduce((acc, r) => acc + r.durationMs, 0) / results.length : 0;

    submitSession({
      app_id: appManifest.app_id,
      mode_id: selectedModeId,
      config: { isTimed, timeLimitSec },
      events: eventCollectorRef.current.getEvents(),
      summary: {
        hitRate: Number((meanAccuracy / 100).toFixed(2)),
        meanTrialTimeMs: Math.round(meanDuration),
        totalErrors: results.filter(r => r.errorScore > 50).length,
        meanJitter: Number(meanJitter.toFixed(3)),
      },
      client_session_id: createClientSessionId(),
      started_at: new Date(startTimeRef.current || Date.now()).toISOString(),
      finished_at: new Date().toISOString(),
    }).catch(err => console.error('Failed to submit session:', err));
  };

  // Render Canvas effect
  useEffect(() => {
    if (stage !== 'executing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const item = items[currentIndex];
    if (!item) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2 + pan.x, canvas.height / 2 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-400, -250);

    // 1. Draw full true path
    ctx.beginPath();
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 3;
    item.fullPath.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();

    // 2. Draw visible segments
    ctx.beginPath();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 4;
    item.fullPath.forEach((pt, idx) => {
      const inMask = pt.x >= item.maskRegion.startX && pt.x <= item.maskRegion.endX;
      if (!inMask) {
        if (idx === 0 || (item.fullPath[idx - 1] && item.fullPath[idx - 1].x >= item.maskRegion.startX)) {
          ctx.moveTo(pt.x, pt.y);
        } else {
          ctx.lineTo(pt.x, pt.y);
        }
      }
    });
    ctx.stroke();

    // 3. Draw semi-transparent occlusion mask
    ctx.fillStyle = 'rgba(59, 130, 246, 0.12)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.fillRect(
      item.maskRegion.startX,
      item.maskRegion.startY,
      item.maskRegion.endX - item.maskRegion.startX,
      item.maskRegion.endY - item.maskRegion.startY
    );
    ctx.strokeRect(
      item.maskRegion.startX,
      item.maskRegion.startY,
      item.maskRegion.endX - item.maskRegion.startX,
      item.maskRegion.endY - item.maskRegion.startY
    );
    ctx.setLineDash([]);

    ctx.fillStyle = '#dc2626';
    ctx.font = '12px sans-serif';
    ctx.fillText('Зона реконструкции (восстановите контур)', item.maskRegion.startX + 5, item.maskRegion.startY + 20);

    // 4. Draw user strokes
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    strokes.forEach(stroke => {
      if (stroke.length === 0) return;
      ctx.beginPath();
      stroke.forEach((pt, i) => {
        if (i === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    });

    ctx.restore();
  }, [stage, currentIndex, items, strokes, zoom, pan]);

  // Render Select Mode Stage
  if (stage === 'select-mode') {
    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 p-6 flex flex-col items-center">
        <div className="w-full max-w-2xl bg-slate-800 rounded-xl p-6 shadow-xl border border-slate-700">
          <button onClick={onBack} className="flex items-center text-slate-400 hover:text-white mb-4 transition">
            <ArrowLeft className="w-5 h-5 mr-2" /> Назад в каталог
          </button>
          <h1 className="text-2xl font-bold mb-2">Восстановление контура и графиков</h1>
          <p className="text-slate-400 text-sm mb-6">{appManifest.description}</p>

          <div className="space-y-4 mb-6">
            <h3 className="font-semibold text-slate-200">Выберите режим теста:</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {appManifest.modes.map(mode => (
                <button
                  key={mode.mode_id}
                  onClick={() => setSelectedModeId(mode.mode_id)}
                  className={`p-4 rounded-lg border text-left transition ${
                    selectedModeId === mode.mode_id
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-slate-700/50 border-slate-600 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <div className="font-semibold">{mode.title}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between bg-slate-700/30 p-4 rounded-lg border border-slate-700 mb-6">
            <div>
              <span className="font-medium text-slate-200">Режим на время</span>
              <p className="text-xs text-slate-400">Ограничение по таймеру на прохождение всей серии</p>
            </div>
            <input
              type="checkbox"
              checked={isTimed}
              onChange={e => setIsTimed(e.target.checked)}
              className="w-5 h-5 accent-blue-600 cursor-pointer"
            />
          </div>

          <button
            onClick={() => handleStartSession(selectedModeId, isTimed)}
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold py-3 rounded-lg flex items-center justify-center space-x-2 transition shadow-lg"
          >
            <Play className="w-5 h-5" /> <span>Начать тестирование</span>
          </button>
        </div>
      </div>
    );
  }

  // Render Summary Stage
  if (stage === 'summary') {
    const results = trialResultsRef.current;
    const meanAcc = results.length ? Math.round(results.reduce((a, b) => a + b.accuracy, 0) / results.length) : 0;
    const meanJitter = results.length ? (results.reduce((a, b) => a + b.jitter, 0) / results.length).toFixed(3) : 0;

    return (
      <div className="min-h-screen bg-slate-900 text-slate-100 p-6 flex flex-col items-center">
        <div className="w-full max-w-xl bg-slate-800 rounded-xl p-6 shadow-xl border border-slate-700 text-center">
          <Award className="w-16 h-16 text-yellow-400 mx-auto mb-4" />
          <h2 className="text-2xl font-bold mb-2">Итоги тестирования</h2>
          <p className="text-slate-400 text-sm mb-6">Данные успешно переданы на сервер платформы Misli.</p>

          <div className="grid grid-cols-2 gap-4 mb-6">
            <div className="bg-slate-700/50 p-4 rounded-lg border border-slate-600">
              <div className="text-sm text-slate-400">Средняя точность</div>
              <div className="text-2xl font-bold text-emerald-400">{meanAcc}%</div>
            </div>
            <div className="bg-slate-700/50 p-4 rounded-lg border border-slate-600">
              <div className="text-sm text-slate-400">Дрожжание руки (Jitter)</div>
              <div className="text-2xl font-bold text-blue-400">{meanJitter}</div>
            </div>
          </div>

          <button
            onClick={onBack}
            className="w-full bg-blue-600 hover:bg-blue-500 text-white font-semibold py-3 rounded-lg transition"
          >
            Вернуться в главное меню
          </button>
        </div>
      </div>
    );
  }

  // Render Executing Stage
  const currentItem = items[currentIndex];

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col select-none">
      <div className="bg-slate-800 border-b border-slate-700 px-6 py-3 flex items-center justify-between">
        <button onClick={onBack} className="flex items-center text-slate-400 hover:text-white transition">
          <ArrowLeft className="w-5 h-5 mr-2" /> Выход
        </button>
        <div className="font-semibold text-slate-200">
          Задание {currentIndex + 1} из {items.length} : {currentItem?.title}
        </div>
        {isTimed && (
          <div className="flex items-center text-amber-400 font-mono font-bold">
            <Clock className="w-4 h-4 mr-1" /> {timeLeft}с
          </div>
        )}
      </div>

      <div className="flex-1 flex flex-col items-center justify-center p-4">
        <div className="flex items-center space-x-3 mb-4 bg-slate-800/80 backdrop-blur px-4 py-2 rounded-lg border border-slate-700 shadow-md">
          <button
            onClick={handleUndo}
            className="flex items-center space-x-1 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded text-sm transition"
            title="Отменить последний штрих"
          >
            <RotateCcw className="w-4 h-4" /> <span>Отменить</span>
          </button>
          <button
            onClick={() => setZoom(z => Math.min(3, z + 0.25))}
            className="p-2 bg-slate-700 hover:bg-slate-600 rounded transition"
            title="Приблизить"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            onClick={() => setZoom(z => Math.max(1, z - 0.25))}
            className="p-2 bg-slate-700 hover:bg-slate-600 rounded transition"
            title="Отдалить"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            onClick={handleSkip}
            className="flex items-center space-x-1 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded text-sm transition text-amber-300"
            title="Пропустить тест"
          >
            <SkipForward className="w-4 h-4" /> <span>Пропустить</span>
          </button>
          <button
            onClick={handleNextTrial}
            className="flex items-center space-x-1 px-4 py-1.5 bg-blue-600 hover:bg-blue-500 rounded text-sm font-semibold transition"
          >
            <CheckCircle2 className="w-4 h-4" /> <span>Готово / Далее</span>
          </button>
        </div>

        <div className="bg-slate-950 rounded-xl border border-slate-800 shadow-2xl overflow-hidden relative cursor-crosshair">
          <canvas
            ref={canvasRef}
            width={800}
            height={500}
            onMouseDown={startDrawing}
            onMouseMove={draw}
            onMouseUp={stopDrawing}
            onMouseLeave={stopDrawing}
            className="block"
          />
          <div className="absolute bottom-3 left-3 text-xs text-slate-500 bg-slate-900/80 px-2 py-1 rounded">
            Зум: {zoom.toFixed(2)}x | Зажмите Shift/Среднюю кнопку мыши для панорамирования
          </div>
        </div>
      </div>
    </div>
  );
};
