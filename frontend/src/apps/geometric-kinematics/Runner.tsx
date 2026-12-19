import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, RotateCcw, Award, CheckCircle2, AlertTriangle, Compass } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import type { AppRunnerProps, SessionEvent } from '../contract';

// --- Geometric & Kinematics Data Structures ---

interface LocalPoint {
  x: number; // +x = right from pivot
  y: number; // +y = up from pivot
}

interface StickShape {
  id: string;
  title: string;
  description: string;
  // Segments defining the rigid body outline
  segments: [LocalPoint, LocalPoint][];
  // Key vertices that can hit the floor
  contactVertices: LocalPoint[];
  // The designated target vertex whose landing position the user predicts
  targetVertex: LocalPoint;
  targetName: string;
}

// Predefined set of varied geometric shapes
const SHAPES: StickShape[] = [
  {
    id: 'straight-vertical',
    title: '1. Прямой вертикальный стержень',
    description: 'Обычная прямая палка высотой 220 px. Опрокидывается вправо вокруг нижнего шарнира.',
    segments: [
      [{ x: 0, y: 0 }, { x: 0, y: 220 }]
    ],
    contactVertices: [{ x: 0, y: 220 }],
    targetVertex: { x: 0, y: 220 },
    targetName: 'Верхний конец стержня'
  },
  {
    id: 'tilted-straight',
    title: '2. Наклонённый прямой стержень',
    description: 'Стержень длиной 240 px, изначально наклоненный вправо под углом 20°. Где приземлится верхушка?',
    segments: [
      [{ x: 0, y: 0 }, { x: 240 * Math.sin(0.35), y: 240 * Math.cos(0.35) }]
    ],
    contactVertices: [{ x: 240 * Math.sin(0.35), y: 240 * Math.cos(0.35) }],
    targetVertex: { x: 240 * Math.sin(0.35), y: 240 * Math.cos(0.35) },
    targetName: 'Верхний конец'
  },
  {
    id: 'l-bracket-right',
    title: '3. Г-образная палка с правым уголком',
    description: 'Вертикальная стойка высотой 180 px с горизонтальной перекладиной вправо длиной 100 px. Правый угол ударится о пол первым!',
    segments: [
      [{ x: 0, y: 0 }, { x: 0, y: 180 }],
      [{ x: 0, y: 180 }, { x: 100, y: 180 }]
    ],
    contactVertices: [{ x: 0, y: 180 }, { x: 100, y: 180 }],
    targetVertex: { x: 100, y: 180 },
    targetName: 'Правый внешний угол перекладины'
  },
  {
    id: 'l-bracket-stem-tip',
    title: '4. Г-образный кронштейн (вершина стойки)',
    description: 'Та же Г-образная палка, но угадать нужно, где окажется излом стойки, когда правый отросток ударится о пол!',
    segments: [
      [{ x: 0, y: 0 }, { x: 0, y: 190 }],
      [{ x: 0, y: 190 }, { x: 120, y: 190 }]
    ],
    contactVertices: [{ x: 0, y: 190 }, { x: 120, y: 190 }],
    targetVertex: { x: 0, y: 190 },
    targetName: 'Верхний угол стойки (излом)'
  },
  {
    id: 't-bracket',
    title: '5. Т-образный флюгер',
    description: 'Вертикальный стержень 170 px с Т-образной поперечиной (-60 px влево, +80 px вправо).',
    segments: [
      [{ x: 0, y: 0 }, { x: 0, y: 170 }],
      [{ x: -60, y: 170 }, { x: 80, y: 170 }]
    ],
    contactVertices: [{ x: 80, y: 170 }, { x: -60, y: 170 }],
    targetVertex: { x: 80, y: 170 },
    targetName: 'Правый край поперечины'
  },
  {
    id: 'hook-arc',
    title: '6. Изогнутый серп (крюк)',
    description: 'Криволинейный стержень в форме дуги. Контакт с землей происходит в промежуточной выпуклой точке дуги.',
    segments: [
      [{ x: 0, y: 0 }, { x: 30, y: 80 }],
      [{ x: 30, y: 80 }, { x: 90, y: 150 }],
      [{ x: 90, y: 150 }, { x: 140, y: 170 }],
      [{ x: 140, y: 170 }, { x: 120, y: 120 }]
    ],
    contactVertices: [
      { x: 30, y: 80 },
      { x: 90, y: 150 },
      { x: 140, y: 170 },
      { x: 120, y: 120 }
    ],
    targetVertex: { x: 120, y: 120 },
    targetName: 'Острие крюка'
  },
  {
    id: 'zigzag-lever',
    title: '7. Зигзагообразный рычаг',
    description: 'Двухколенный шарнирный профиль: наклон вправо, затем изгиб влево и наконечник.',
    segments: [
      [{ x: 0, y: 0 }, { x: 70, y: 90 }],
      [{ x: 70, y: 90 }, { x: 20, y: 160 }],
      [{ x: 20, y: 160 }, { x: 90, y: 200 }]
    ],
    contactVertices: [
      { x: 70, y: 90 },
      { x: 20, y: 160 },
      { x: 90, y: 200 }
    ],
    targetVertex: { x: 90, y: 200 },
    targetName: 'Крайний наконечник'
  },
  {
    id: 'tall-asymmetric-bracket',
    title: '8. Сложная составная ферма',
    description: 'Асимметричная консоль высотой 210 px с косым вылетом. Задача максимальной сложности!',
    segments: [
      [{ x: 0, y: 0 }, { x: 0, y: 130 }],
      [{ x: 0, y: 130 }, { x: 110, y: 180 }],
      [{ x: 110, y: 180 }, { x: 70, y: 210 }]
    ],
    contactVertices: [
      { x: 0, y: 130 },
      { x: 110, y: 180 },
      { x: 70, y: 210 }
    ],
    targetVertex: { x: 70, y: 210 },
    targetName: 'Верхний гребень фермы'
  }
];

// Helper: computes collision angle and final tip coordinates
function calculateImpact(shape: StickShape, pivotX: number, groundY: number): { stopAngle: number; finalTargetX: number; finalTargetY: number; contactVertex: LocalPoint } {
  // Rotate clockwise from theta = 0 to theta = PI/2 (90 deg)
  // Step theta finely to find exact first collision with ground
  let minTheta = Math.PI / 2;
  let firstContactVertex = shape.contactVertices[0];

  for (const v of shape.contactVertices) {
    // Vertex local coordinates (x = right, y = up)
    // After rotation by theta clockwise:
    // Y_screen(theta) = groundY - ( -x * sin(theta) + y * cos(theta) ) = groundY + x * sin(theta) - y * cos(theta)
    // Collision condition: Y_screen >= groundY <=> x * sin(theta) - y * cos(theta) >= 0
    // => x * sin(theta) >= y * cos(theta)
    if (v.y <= 0 && v.x <= 0) continue;

    // Angle theta where this vertex hits the floor:
    // tan(theta) = y / x
    let thetaHit = Math.atan2(v.y, v.x);
    if (thetaHit > 0 && thetaHit < minTheta) {
      minTheta = thetaHit;
      firstContactVertex = v;
    }
  }

  // At minTheta, compute targetVertex screen position
  const tv = shape.targetVertex;
  const targetXScreen = pivotX + (tv.x * Math.cos(minTheta) + tv.y * Math.sin(minTheta));
  const targetYScreen = groundY - (-tv.x * Math.sin(minTheta) + tv.y * Math.cos(minTheta));

  return {
    stopAngle: minTheta,
    finalTargetX: targetXScreen,
    finalTargetY: targetYScreen,
    contactVertex: firstContactVertex
  };
}

export const GeometricKinematicsRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [phase, setPhase] = useState<'config' | 'playing' | 'summary'>('config');
  const [currentTrialIdx, setCurrentTrialIdx] = useState(0);

  // Canvas & layout state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [predictedX, setPredictedX] = useState<number>(300);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simulationRevealed, setSimulationRevealed] = useState<boolean>(false);
  const [lastErrorPx, setLastErrorPx] = useState<number | null>(null);

  const [trialHistory, setTrialHistory] = useState<any[]>([]);
  const [finalSummary, setFinalSummary] = useState<any>(null);

  const eventsBufferRef = useRef<SessionEvent[]>([]);
  const trialStartPerfRef = useRef<number>(0);
  const clientSessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');

  // Animation refs
  const currentAngleRef = useRef<number>(0);
  const animFrameIdRef = useRef<number | null>(null);

  const currentShape = SHAPES[currentTrialIdx] || SHAPES[0];
  const PIVOT_X = 140;
  const GROUND_Y = 320;

  const startSession = () => {
    clientSessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    eventsBufferRef.current = [];
    setTrialHistory([]);
    setFinalSummary(null);
    setPhase('playing');
    initTrial(0);
  };

  const initTrial = (idx: number) => {
    if (idx >= SHAPES.length) {
      finishGame([...trialHistory]);
      return;
    }
    setCurrentTrialIdx(idx);
    setIsSimulating(false);
    setSimulationRevealed(false);
    setLastErrorPx(null);
    currentAngleRef.current = 0;

    // Set initial prediction roughly in the middle of ground
    setPredictedX(PIVOT_X + 180);
    trialStartPerfRef.current = performance.now();

    const ev: SessionEvent = {
      event_type: 'trial_shown',
      t_ms: 0,
      payload: {
        trial_index: idx,
        shape_id: SHAPES[idx].id,
        target_name: SHAPES[idx].targetName
      }
    };
    eventsBufferRef.current.push(ev);
  };

  // Render Canvas Scene
  const drawScene = (theta: number, revealTarget = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);

    // 1. Draw Background grid & ground plane
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Ground floor
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(20, GROUND_Y);
    ctx.lineTo(width - 20, GROUND_Y);
    ctx.stroke();

    // Ground hatch lines
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    for (let x = 30; x < width - 20; x += 15) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y);
      ctx.lineTo(x - 8, GROUND_Y + 12);
      ctx.stroke();
    }

    // Ruler ticks on ground
    ctx.fillStyle = '#64748b';
    ctx.font = '10px monospace';
    for (let dist = 50; dist <= 450; dist += 50) {
      const rx = PIVOT_X + dist;
      if (rx < width - 20) {
        ctx.beginPath();
        ctx.moveTo(rx, GROUND_Y - 4);
        ctx.lineTo(rx, GROUND_Y + 4);
        ctx.stroke();
        ctx.fillText(`+${dist}`, rx - 10, GROUND_Y + 18);
      }
    }

    // 2. Draw Pivot point P
    ctx.fillStyle = '#6366f1';
    ctx.beginPath();
    ctx.arc(PIVOT_X, GROUND_Y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Pivot triangle stand
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(PIVOT_X, GROUND_Y);
    ctx.lineTo(PIVOT_X - 10, GROUND_Y + 12);
    ctx.lineTo(PIVOT_X + 10, GROUND_Y + 12);
    ctx.closePath();
    ctx.fill();

    // 3. Transform and draw Rigid Body at angle theta
    const transformPoint = (p: LocalPoint) => {
      const xRot = p.x * Math.cos(theta) + p.y * Math.sin(theta);
      const yRot = -p.x * Math.sin(theta) + p.y * Math.cos(theta);
      return {
        x: PIVOT_X + xRot,
        y: GROUND_Y - yRot
      };
    };

    // Draw rigid body segments
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const [p1, p2] of currentShape.segments) {
      const sp1 = transformPoint(p1);
      const sp2 = transformPoint(p2);
      ctx.beginPath();
      ctx.moveTo(sp1.x, sp1.y);
      ctx.lineTo(sp2.x, sp2.y);
      ctx.stroke();
    }

    // Inner highlight line
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    for (const [p1, p2] of currentShape.segments) {
      const sp1 = transformPoint(p1);
      const sp2 = transformPoint(p2);
      ctx.beginPath();
      ctx.moveTo(sp1.x, sp1.y);
      ctx.lineTo(sp2.x, sp2.y);
      ctx.stroke();
    }

    // Draw Target Beacon on current position
    const curTargetPos = transformPoint(currentShape.targetVertex);
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(curTargetPos.x, curTargetPos.y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Pulsing target beacon halo
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.4)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(curTargetPos.x, curTargetPos.y, 14, 0, Math.PI * 2);
    ctx.stroke();

    // 4. Draw Prediction Marker (User Flag)
    ctx.strokeStyle = '#818cf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(predictedX, GROUND_Y - 50);
    ctx.lineTo(predictedX, GROUND_Y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Flag Pin
    ctx.fillStyle = '#6366f1';
    ctx.beginPath();
    ctx.arc(predictedX, GROUND_Y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Flag Banner
    ctx.fillStyle = '#4f46e5';
    ctx.beginPath();
    ctx.moveTo(predictedX, GROUND_Y - 50);
    ctx.lineTo(predictedX + 30, GROUND_Y - 40);
    ctx.lineTo(predictedX, GROUND_Y - 30);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('ВАШ ВЫБОР', predictedX + 2, GROUND_Y - 37);

    // 5. If revealed, draw True Landing Point and Error Bar
    if (revealTarget) {
      const impact = calculateImpact(currentShape, PIVOT_X, GROUND_Y);
      const trueX = impact.finalTargetX;

      // True landing flag (Green)
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trueX, GROUND_Y - 70);
      ctx.lineTo(trueX, GROUND_Y);
      ctx.stroke();

      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(trueX, GROUND_Y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      // True banner
      ctx.fillStyle = '#059669';
      ctx.beginPath();
      ctx.moveTo(trueX, GROUND_Y - 70);
      ctx.lineTo(trueX + 38, GROUND_Y - 58);
      ctx.lineTo(trueX, GROUND_Y - 46);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText('ИСТИНА', trueX + 4, GROUND_Y - 55);

      // Distance error connector
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(predictedX, GROUND_Y - 15);
      ctx.lineTo(trueX, GROUND_Y - 15);
      ctx.stroke();

      const midX = (predictedX + trueX) / 2;
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`Δ: ${Math.round(Math.abs(predictedX - trueX))} px`, midX - 20, GROUND_Y - 20);
    }
  };

  useEffect(() => {
    drawScene(currentAngleRef.current, simulationRevealed);
  }, [currentTrialIdx, predictedX, simulationRevealed]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isSimulating || simulationRevealed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = Math.round(e.clientX - rect.left);
    if (clickX > PIVOT_X + 20 && clickX < canvas.width - 20) {
      setPredictedX(clickX);
    }
  };

  const handleRelease = () => {
    if (isSimulating || simulationRevealed) return;
    setIsSimulating(true);

    const impact = calculateImpact(currentShape, PIVOT_X, GROUND_Y);
    const targetAngle = impact.stopAngle;
    const rtMs = Math.round(performance.now() - trialStartPerfRef.current);

    let angle = 0;
    let velocity = 0.005;
    const gravityAccel = 0.0028;

    const animate = () => {
      velocity += gravityAccel * Math.sin(Math.max(0.1, angle));
      angle += velocity;

      if (angle >= targetAngle) {
        angle = targetAngle;
        currentAngleRef.current = angle;
        setIsSimulating(false);
        setSimulationRevealed(true);

        const errorPx = Math.round(Math.abs(predictedX - impact.finalTargetX));
        const totalHeight = Math.max(...currentShape.contactVertices.map(v => v.y));
        const errorPct = parseFloat(((errorPx / totalHeight) * 100).toFixed(1));
        const hit = errorPct <= 7.0; // Within 7% margin is considered a hit

        setLastErrorPx(errorPx);

        const trialResult = {
          trialIndex: currentTrialIdx,
          shapeId: currentShape.id,
          predictedX,
          trueX: Math.round(impact.finalTargetX),
          errorPx,
          errorPct,
          hit,
          reactionTimeMs: rtMs,
          impactAngleDeg: Math.round((targetAngle * 180) / Math.PI)
        };

        const updatedHistory = [...trialHistory, trialResult];
        setTrialHistory(updatedHistory);

        eventsBufferRef.current.push({
          event_type: 'stick_fall_resolved',
          t_ms: rtMs,
          payload: trialResult
        });

        drawScene(angle, true);
        return;
      }

      currentAngleRef.current = angle;
      drawScene(angle, false);
      animFrameIdRef.current = requestAnimationFrame(animate);
    };

    animFrameIdRef.current = requestAnimationFrame(animate);
  };

  const handleNext = () => {
    if (currentTrialIdx + 1 >= SHAPES.length) {
      finishGame(trialHistory);
    } else {
      initTrial(currentTrialIdx + 1);
    }
  };

  const finishGame = async (history: any[]) => {
    setPhase('summary');
    const total = history.length || 1;
    const hits = history.filter(h => h.hit).length;
    const hitRate = parseFloat((hits / total).toFixed(2));
    const meanErrorPx = Math.round(history.reduce((acc, h) => acc + h.errorPx, 0) / total);
    const meanErrorPct = parseFloat((history.reduce((acc, h) => acc + h.errorPct, 0) / total).toFixed(1));
    const meanRt = Math.round(history.reduce((acc, h) => acc + h.reactionTimeMs, 0) / total);

    // Score out of 1000: accuracy penalized by mean percentage error
    const intuitionScore = Math.max(0, Math.round(1000 - meanErrorPct * 35));

    const summary = {
      hitRate,
      meanErrorPx,
      meanErrorPct,
      meanTrialTimeMs: meanRt,
      intuitionScore,
      totalTrials: total
    };

    setFinalSummary(summary);

    const events = [...eventsBufferRef.current];
    eventsBufferRef.current = [];

    try {
      await submitSession({
        app_id: appManifest.app_id,
        mode_id: 'falling-rod-kinematics',
        config: { shapes_count: SHAPES.length },
        events,
        summary,
        client_session_id: clientSessionIdRef.current || undefined,
        started_at: startedAtRef.current || undefined,
        finished_at: new Date().toISOString()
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
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl">
          <div className="flex items-center space-x-3 mb-4">
            <span className="px-3 py-1 bg-amber-500/20 text-amber-300 rounded-full text-xs font-semibold">
              {appManifest.category_title}
            </span>
            <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
          </div>

          <h1 className="text-3xl font-extrabold text-white mb-3">{appManifest.title}</h1>
          <p className="text-slate-300 text-lg mb-8 leading-relaxed">
            Интерактивный тест кинематической и геометрической интуиции. Если опора опрокинется вправо, где окажется целевая вершина?
            Учтите, что выступы и изломы ударяются о пол раньше полной укладки палки!
          </p>

          <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800 mb-8 space-y-3">
            <div className="flex items-center space-x-3 text-indigo-400 font-semibold">
              <Compass className="w-5 h-5" />
              <span>Правила тестирования:</span>
            </div>
            <ul className="text-sm text-slate-400 space-y-2 list-disc list-inside">
              <li>Кликните на полу (или перемещайте слайдер), чтобы установить синий флаг в прогнозируемое место касания.</li>
              <li>Красный маячок показывает точку на теле, координаты которой вы предсказываете.</li>
              <li>Нажмите «Опрокинуть стержень», чтобы запустить физическое падение твердого тела.</li>
              <li>Точность оценивается по отклонению в пикселях и процентах от общей высоты тела.</li>
            </ul>
          </div>

          <button
            onClick={startSession}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-2xl shadow-xl transition flex items-center justify-center space-x-2 text-lg"
          >
            <Play className="w-6 h-6" />
            <span>Начать геометрический тест</span>
          </button>
        </div>
      )}

      {phase === 'playing' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl">
          <div className="flex items-center justify-between mb-4 pb-4 border-b border-slate-800">
            <div>
              <span className="text-xs text-indigo-400 font-semibold uppercase tracking-wider">
                Задача {currentTrialIdx + 1} из {SHAPES.length}
              </span>
              <h3 className="text-lg font-bold text-white">{currentShape.title}</h3>
              <p className="text-xs text-slate-400 mt-1">
                Цель: <span className="text-red-400 font-semibold">{currentShape.targetName}</span> (красный маркер).
              </p>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-400 block">Ваш прогноз:</span>
              <span className="text-sm font-mono font-bold text-indigo-300">+{predictedX - PIVOT_X} px от опоры</span>
            </div>
          </div>

          {/* Canvas Area */}
          <div className="relative bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden shadow-inner flex flex-col items-center">
            <canvas
              ref={canvasRef}
              width={700}
              height={360}
              onClick={handleCanvasClick}
              className={`w-full max-w-[700px] h-[360px] ${!simulationRevealed && !isSimulating ? 'cursor-crosshair' : 'cursor-default'}`}
            />
          </div>

          {/* Slider & Actions */}
          <div className="mt-6 space-y-4">
            {!simulationRevealed ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Передвигайте ползунок или кликайте прямо по полу на холсте:</span>
                  <span className="font-mono text-indigo-400 font-semibold">{predictedX} px</span>
                </div>
                <input
                  type="range"
                  min={PIVOT_X + 20}
                  max={650}
                  value={predictedX}
                  disabled={isSimulating}
                  onChange={e => setPredictedX(parseInt(e.target.value, 10))}
                  className="w-full h-2 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
                />
                <button
                  onClick={handleRelease}
                  disabled={isSimulating}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg transition flex items-center justify-center space-x-2"
                >
                  <Play className="w-5 h-5" />
                  <span>{isSimulating ? 'Падение стержня...' : 'Опрокинуть стержень (Проверить гипотезу)'}</span>
                </button>
              </div>
            ) : (
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="text-sm">
                  <div className="font-semibold text-white mb-1 flex items-center space-x-2">
                    {lastErrorPx !== null && lastErrorPx <= 15 ? (
                      <span className="text-emerald-400 flex items-center space-x-1">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Великолепная точность! Погрешность: {lastErrorPx} px</span>
                      </span>
                    ) : (
                      <span className="text-amber-400 flex items-center space-x-1">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Отклонение: {lastErrorPx} px</span>
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    Угол остановки: {Math.round((calculateImpact(currentShape, PIVOT_X, GROUND_Y).stopAngle * 180) / Math.PI)}°.
                    Зелёный флаг показывает реальную точку контакта с полом.
                  </div>
                </div>

                <button
                  onClick={handleNext}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl shadow transition whitespace-nowrap"
                >
                  {currentTrialIdx + 1 >= SHAPES.length ? 'Завершить тест' : 'Следующая фигура →'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {phase === 'summary' && finalSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center">
          <div className="w-16 h-16 bg-indigo-500/20 text-indigo-400 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <Award className="w-8 h-8" />
          </div>

          <h2 className="text-3xl font-extrabold text-white mb-2">Геометрический тест завершён!</h2>
          <p className="text-slate-400 mb-8">
            Кинематические прогнозы сохранены на сервере в одном пакете телеметрии.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Оценка интуиции</div>
              <div className="text-3xl font-bold text-indigo-400">{finalSummary.intuitionScore} / 1000</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Точность (&lt; 7%)</div>
              <div className="text-3xl font-bold text-emerald-400">{(finalSummary.hitRate * 100).toFixed(0)}%</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Ср. ошибка (%)</div>
              <div className="text-3xl font-bold text-amber-400">{finalSummary.meanErrorPct}%</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Ср. ошибка (px)</div>
              <div className="text-3xl font-bold text-cyan-400">{finalSummary.meanErrorPx} px</div>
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
