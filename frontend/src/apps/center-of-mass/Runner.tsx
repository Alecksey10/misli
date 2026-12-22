import React, { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Play, RotateCcw, Award, CheckCircle2, AlertTriangle, Scale, Target } from 'lucide-react';
import { createClientSessionId, submitSession } from '../../api';
import type { AppRunnerProps, SessionEvent } from '../contract';

// --- Centroid & Center of Mass Physics ---

interface Point2D {
  x: number;
  y: number;
}

interface MassElement {
  type: 'polygon' | 'circle';
  points?: Point2D[]; // For polygon
  center?: Point2D;   // For circle
  radius?: number;
  density: number;    // Relative density multiplier (e.g. 1.0 for wood, 6.0 for iron)
}

interface PhysicsBody {
  id: string;
  title: string;
  description: string;
  elements: MassElement[];
  hint: string;
}

// Polygon signed area and centroid calculation
function polygonCentroidAndArea(pts: Point2D[]): { area: number; cx: number; cy: number } {
  let area = 0;
  let cx = 0;
  let cy = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const factor = pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    area += factor;
    cx += (pts[i].x + pts[j].x) * factor;
    cy += (pts[i].y + pts[j].y) * factor;
  }
  area = area * 0.5;
  if (Math.abs(area) < 1e-6) {
    return { area: 0, cx: pts[0].x, cy: pts[0].y };
  }
  cx = cx / (6 * area);
  cy = cy / (6 * area);
  return { area: Math.abs(area), cx, cy };
}

// Calculate true center of mass of composite body
function calculateCenterOfMass(body: PhysicsBody): Point2D {
  let totalMass = 0;
  let sumX = 0;
  let sumY = 0;

  for (const el of body.elements) {
    if (el.type === 'polygon' && el.points) {
      const { area, cx, cy } = polygonCentroidAndArea(el.points);
      const mass = area * el.density;
      totalMass += mass;
      sumX += cx * mass;
      sumY += cy * mass;
    } else if (el.type === 'circle' && el.center && el.radius) {
      const area = Math.PI * el.radius * el.radius;
      const mass = area * el.density;
      totalMass += mass;
      sumX += el.center.x * mass;
      sumY += el.center.y * mass;
    }
  }

  if (totalMass === 0) return { x: 300, y: 200 };
  return {
    x: Math.round((sumX / totalMass) * 10) / 10,
    y: Math.round((sumY / totalMass) * 10) / 10,
  };
}

const SCHEMA_VERSION = '1.0.0';

const PHYSICS_BODIES: PhysicsBody[] = [
  {
    id: 'triangle',
    title: '1. Прямоугольный треугольник',
    description: 'Однородный треугольник. Где точка пересечения медиан (центр тяжести)?',
    hint: 'Центр масс треугольника находится на 1/3 высоты от каждого катета.',
    elements: [
      {
        type: 'polygon',
        points: [{ x: 180, y: 280 }, { x: 440, y: 280 }, { x: 180, y: 100 }],
        density: 1.0,
      },
    ],
  },
  {
    id: 'l-shape',
    title: '2. Г-образный плоский рычаг',
    description: 'Однородная фигура с угловым вырезом. Центр масс смещён к внутреннему углу.',
    hint: 'Внутренний вырез тянет центр масс наружу к длинным сторонам.',
    elements: [
      {
        type: 'polygon',
        points: [
          { x: 200, y: 290 },
          { x: 420, y: 290 },
          { x: 420, y: 230 },
          { x: 270, y: 230 },
          { x: 270, y: 100 },
          { x: 200, y: 100 },
        ],
        density: 1.0,
      },
    ],
  },
  {
    id: 'hammer',
    title: '3. Тяжёлый кузнечный молот',
    description: 'Лёгкая деревянная рукоять и массивный железный боёк (в 6 раз плотнее дерева!).',
    hint: 'Железный боёк перетягивает центр тяжести почти целиком к себе.',
    elements: [
      {
        type: 'polygon', // Рукоять
        points: [{ x: 140, y: 195 }, { x: 380, y: 195 }, { x: 380, y: 225 }, { x: 140, y: 225 }],
        density: 0.8,
      },
      {
        type: 'polygon', // Железный боёк
        points: [{ x: 380, y: 140 }, { x: 460, y: 140 }, { x: 460, y: 280 }, { x: 380, y: 280 }],
        density: 6.5,
      },
    ],
  },
  {
    id: 'horseshoe',
    title: '4. Подкова (пустота в центре)',
    description: 'Симметричная изогнутая U-образная скоба. Центр масс может находиться в ПУСТОТЕ!',
    hint: 'Центр масс физического тела вовсе не обязан лежать внутри самого материала.',
    elements: [
      {
        type: 'polygon',
        points: [
          { x: 220, y: 100 },
          { x: 270, y: 100 },
          { x: 270, y: 240 },
          { x: 370, y: 240 },
          { x: 370, y: 100 },
          { x: 420, y: 100 },
          { x: 420, y: 290 },
          { x: 220, y: 290 },
        ],
        density: 1.0,
      },
    ],
  },
  {
    id: 'asymmetric-dumbbell',
    title: '5. Неравная гантель',
    description: 'Два шара на тонком стержне: большой шар весит в 4 раза больше малого.',
    hint: 'Центр тяжести находится гораздо ближе к более тяжёлому шару.',
    elements: [
      {
        type: 'polygon', // Стержень
        points: [{ x: 200, y: 205 }, { x: 420, y: 205 }, { x: 420, y: 215 }, { x: 200, y: 215 }],
        density: 0.5,
      },
      {
        type: 'circle', // Малый шар
        center: { x: 190, y: 210 },
        radius: 30,
        density: 1.0,
      },
      {
        type: 'circle', // Большой шар
        center: { x: 430, y: 210 },
        radius: 60,
        density: 1.0,
      },
    ],
  },
  {
    id: 'boomerang',
    title: '6. Аэродинамический бумеранг',
    description: 'Два изогнутых крыла сходятся под тупым углом. Центр масс парит в воздухе между крыльями!',
    hint: 'У бумеранга точка баланса находится в открытом воздухе во внутреннем створе.',
    elements: [
      {
        type: 'polygon',
        points: [
          { x: 170, y: 140 },
          { x: 320, y: 250 },
          { x: 460, y: 140 },
          { x: 430, y: 120 },
          { x: 320, y: 210 },
          { x: 200, y: 120 },
        ],
        density: 1.2,
      },
    ],
  },
  {
    id: 't-beam',
    title: '7. Тавровая балка (Т-профиль)',
    description: 'Вертикальная стойка и широкая горизонтальная полка наверху.',
    hint: 'Массивная верхняя перекладина приподнимает центр тяжести вверх.',
    elements: [
      {
        type: 'polygon', // Полка
        points: [{ x: 180, y: 110 }, { x: 460, y: 110 }, { x: 460, y: 160 }, { x: 180, y: 160 }],
        density: 1.2,
      },
      {
        type: 'polygon', // Стенка
        points: [{ x: 295, y: 160 }, { x: 345, y: 160 }, { x: 345, y: 290 }, { x: 295, y: 290 }],
        density: 1.0,
      },
    ],
  },
  {
    id: 'complex-bracket',
    title: '8. Сложная составная деталь',
    description: 'Несимметричный фигурный профиль с разной толщиной стенок и скосами.',
    hint: 'Учитывайте площадь каждого сегмента детали.',
    elements: [
      {
        type: 'polygon',
        points: [
          { x: 180, y: 140 },
          { x: 320, y: 140 },
          { x: 440, y: 220 },
          { x: 440, y: 290 },
          { x: 340, y: 290 },
          { x: 280, y: 220 },
          { x: 180, y: 220 },
        ],
        density: 1.0,
      },
    ],
  },
];

export const CenterOfMassRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const [phase, setPhase] = useState<'config' | 'playing' | 'summary'>('config');
  const [currentTrialIdx, setCurrentTrialIdx] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pinPos, setPinPos] = useState<Point2D>({ x: 300, y: 200 });
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simulationRevealed, setSimulationRevealed] = useState<boolean>(false);
  const [lastErrorPx, setLastErrorPx] = useState<number | null>(null);
  const [isBalanced, setIsBalanced] = useState<boolean>(false);

  const [trialHistory, setTrialHistory] = useState<any[]>([]);
  const [finalSummary, setFinalSummary] = useState<any>(null);

  const eventsBufferRef = useRef<SessionEvent[]>([]);
  const trialStartPerfRef = useRef<number>(0);
  const clientSessionIdRef = useRef<string>('');
  const startedAtRef = useRef<string>('');

  const animAngleRef = useRef<number>(0);
  const animFrameIdRef = useRef<number | null>(null);

  const currentBody = PHYSICS_BODIES[currentTrialIdx] || PHYSICS_BODIES[0];
  const trueCenter = calculateCenterOfMass(currentBody);

  const [activeBodies, setActiveBodies] = useState<PhysicsBody[]>([]);

  const startSession = () => {
    clientSessionIdRef.current = createClientSessionId();
    startedAtRef.current = new Date().toISOString();
    eventsBufferRef.current = [];
    setTrialHistory([]);
    setFinalSummary(null);
    setPhase('playing');
    
    // Select 4 random unique bodies
    const shuffled = [...PHYSICS_BODIES].sort(() => 0.5 - Math.random());
    const selected = shuffled.slice(0, 4);
    setActiveBodies(selected);
    initTrial(0, selected);
  };

  const initTrial = (idx: number, bodies: PhysicsBody[]) => {
    if (idx >= bodies.length) {
      finishGame([...trialHistory], bodies.length);
      return;
    }
    const currentBody = bodies[idx];
    const trueCenter = calculateCenterOfMass(currentBody);

    setCurrentTrialIdx(idx);
    setIsSimulating(false);
    setSimulationRevealed(false);
    setLastErrorPx(null);
    setIsBalanced(false);
    animAngleRef.current = 0;

    // Start pin in general center of canvas
    setPinPos({ x: 310, y: 200 });
    trialStartPerfRef.current = performance.now();

    const ev: SessionEvent = {
      event_type: 'trial_shown',
      t_ms: 0,
      payload: {
        trial_index: idx,
        body_id: currentBody.id,
        true_cx: trueCenter.x,
        true_cy: trueCenter.y,
      },
    };
    eventsBufferRef.current.push(ev);
  };

  // Canvas Drawing
  const drawScene = (tiltAngle: number, revealTarget: boolean, tiltOffset: Point2D) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);

    // 1. Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 35) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 35) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // 2. Needle Fulcrum Stand
    const fulcrumBaseX = pinPos.x;
    const fulcrumTipY = pinPos.y;
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(fulcrumBaseX, fulcrumTipY);
    ctx.lineTo(fulcrumBaseX - 14, height - 10);
    ctx.lineTo(fulcrumBaseX + 14, height - 10);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(fulcrumBaseX, fulcrumTipY);
    ctx.lineTo(fulcrumBaseX, height - 10);
    ctx.stroke();

    // Fulcrum base plate
    ctx.fillStyle = '#334155';
    ctx.fillRect(fulcrumBaseX - 25, height - 10, 50, 10);

    // 3. Body Transformation (Rotated around pinPos)
    ctx.save();
    ctx.translate(pinPos.x + tiltOffset.x, pinPos.y + tiltOffset.y);
    ctx.rotate(tiltAngle);
    ctx.translate(-pinPos.x, -pinPos.y);

    // Draw Body Elements
    for (const el of currentBody.elements) {
      ctx.fillStyle = el.density > 2.0 ? '#38bdf8' : (el.density < 0.9 ? '#fbbf24' : '#6366f1');
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.5;

      if (el.type === 'polygon' && el.points) {
        ctx.beginPath();
        ctx.moveTo(el.points[0].x, el.points[0].y);
        for (let i = 1; i < el.points.length; i++) {
          ctx.lineTo(el.points[i].x, el.points[i].y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (el.type === 'circle' && el.center && el.radius) {
        ctx.beginPath();
        ctx.arc(el.center.x, el.center.y, el.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 4. If revealed, draw True Center of Mass inside the body coordinate space
    if (revealTarget) {
      // Golden Target Reticle
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(trueCenter.x, trueCenter.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Crosshairs
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(trueCenter.x - 14, trueCenter.y);
      ctx.lineTo(trueCenter.x + 14, trueCenter.y);
      ctx.moveTo(trueCenter.x, trueCenter.y - 14);
      ctx.lineTo(trueCenter.x, trueCenter.y + 14);
      ctx.stroke();

      // Outer golden circle
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.6)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(trueCenter.x, trueCenter.y, 14, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();

    // 5. User Pin Marker (Needle Tip)
    ctx.fillStyle = isBalanced ? '#10b981' : '#ef4444';
    ctx.beginPath();
    ctx.arc(pinPos.x, pinPos.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 6. Distance line if revealed
    if (revealTarget) {
      const err = Math.hypot(pinPos.x - trueCenter.x, pinPos.y - trueCenter.y);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pinPos.x, pinPos.y);
      ctx.lineTo(trueCenter.x, trueCenter.y);
      ctx.stroke();
      ctx.setLineDash([]);

      const midX = (pinPos.x + trueCenter.x) / 2;
      const midY = (pinPos.y + trueCenter.y) / 2;
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(`Δ: ${Math.round(err)} px`, midX + 8, midY - 6);
    }
  };

  useEffect(() => {
    drawScene(animAngleRef.current, simulationRevealed, { x: 0, y: 0 });
  }, [currentTrialIdx, pinPos, simulationRevealed, isBalanced]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isSimulating || simulationRevealed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = Math.round(e.clientX - rect.left);
    const clickY = Math.round(e.clientY - rect.top);
    if (clickX > 40 && clickX < canvas.width - 40 && clickY > 40 && clickY < canvas.height - 40) {
      setPinPos({ x: clickX, y: clickY });
    }
  };

  const handleTestBalance = () => {
    if (isSimulating || simulationRevealed) return;
    setIsSimulating(true);

    const rtMs = Math.round(performance.now() - trialStartPerfRef.current);
    const dx = trueCenter.x - pinPos.x;
    const dy = trueCenter.y - pinPos.y;
    const distPx = Math.hypot(dx, dy);

    // Tolerance for perfect balance: 14 pixels (approx 4% of scale)
    const balanced = distPx <= 14;
    setIsBalanced(balanced);
    setLastErrorPx(Math.round(distPx));

    let frame = 0;
    let angle = 0;
    let angularVel = 0;
    let dropY = 0;

    // Direction of torque: if true center is to the right (dx > 0), body rotates clockwise (+angle)
    const torqueDir = dx >= 0 ? 1 : -1;
    // Усилена физика опрокидывания
    const torqueMagnitude = Math.min(0.08, Math.max(0.015, Math.abs(dx) * 0.0012));

    const animate = () => {
      frame++;

      if (balanced) {
        // Damped harmonic wobble: stays balanced on the tip!
        angle = 0.08 * Math.sin(frame * 0.15) * Math.exp(-frame * 0.03);
        animAngleRef.current = angle;
        drawScene(angle, false, { x: 0, y: 0 });

        if (frame >= 70) {
          setIsSimulating(false);
          setSimulationRevealed(true);
          resolveTrial(distPx, balanced, rtMs);
          drawScene(0, true, { x: 0, y: 0 });
          return;
        }
      } else {
        // Unbalanced: tips and slides off the needle!
        angularVel += torqueDir * torqueMagnitude;
        angle += angularVel;
        if (Math.abs(angle) > 0.45) {
          dropY += 4.5; // Falls off needle
        }
        animAngleRef.current = angle;
        drawScene(angle, false, { x: 0, y: dropY });

        if (Math.abs(angle) > 1.2 || frame >= 60) {
          setIsSimulating(false);
          setSimulationRevealed(true);
          resolveTrial(distPx, balanced, rtMs);
          drawScene(0, true, { x: 0, y: 0 });
          return;
        }
      }

      animFrameIdRef.current = requestAnimationFrame(animate);
    };

    animFrameIdRef.current = requestAnimationFrame(animate);
  };

  const resolveTrial = (distPx: number, balanced: boolean, rtMs: number) => {
    const errorNorm = parseFloat((distPx / 300).toFixed(3));
    const trialResult = {
      trialIndex: currentTrialIdx,
      bodyId: currentBody.id,
      pinX: pinPos.x,
      pinY: pinPos.y,
      trueX: trueCenter.x,
      trueY: trueCenter.y,
      distPx: Math.round(distPx),
      errorNorm,
      balanced,
      reactionTimeMs: rtMs,
    };

    const updatedHistory = [...trialHistory, trialResult];
    setTrialHistory(updatedHistory);

    eventsBufferRef.current.push({
      event_type: 'balance_tested',
      t_ms: rtMs,
      payload: trialResult,
    });
  };

  const handleNext = () => {
    if (currentTrialIdx + 1 >= activeBodies.length) {
      finishGame(trialHistory, activeBodies.length);
    } else {
      initTrial(currentTrialIdx + 1, activeBodies);
    }
  };

  const finishGame = async (history: any[], totalBodies: number) => {
    setPhase('summary');
    const total = history.length || 1;
    const balancedCount = history.filter(h => h.balanced).length;
    const hitRate = parseFloat((balancedCount / total).toFixed(2));
    const meanDistPx = Math.round(history.reduce((acc, h) => acc + h.distPx, 0) / total);
    const meanRt = Math.round(history.reduce((acc, h) => acc + h.reactionTimeMs, 0) / total);

    // Score out of 1000
    const physicsScore = Math.max(0, Math.round(1000 - meanDistPx * 12));

    const summary = {
      schema_version: SCHEMA_VERSION,
      hitRate,
      balancedCount,
      meanDistanceErrorPx: meanDistPx,
      meanTrialTimeMs: meanRt,
      physicsIntuitionScore: physicsScore,
      totalTrials: total,
    };

    setFinalSummary(summary);

    const events = [...eventsBufferRef.current];
    eventsBufferRef.current = [];

    try {
      await submitSession({
        app_id: appManifest.app_id,
        mode_id: 'polygon-centroid-balance',
        config: { bodies_count: totalBodies },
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
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl">
          <div className="flex items-center space-x-3 mb-4">
            <span className="px-3 py-1 bg-cyan-500/20 text-cyan-300 rounded-full text-xs font-semibold">
              {appManifest.category_title}
            </span>
            <span className="text-xs text-slate-400">Версия {appManifest.version}</span>
          </div>

          <h1 className="text-3xl font-extrabold text-white mb-3">{appManifest.title}</h1>
          <p className="text-slate-300 text-lg mb-8 leading-relaxed">
            Интерактивный тест физической интуиции и чувства равновесия. Кликните в точку, где, по вашему мнению, находится центр тяжести тела.
            Если вы угадаете точно — тело удержится на острие иглы! Если ошибётесь — опрокидывающий момент опрокинет его.
          </p>

          <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800 mb-8 space-y-3">
            <div className="flex items-center space-x-3 text-cyan-400 font-semibold">
              <Scale className="w-5 h-5" />
              <span>Физические нюансы:</span>
            </div>
            <ul className="text-sm text-slate-400 space-y-2 list-disc list-inside">
              <li>Кликайте прямо по холсту, чтобы установить иглу опоры.</li>
              <li>Цвета показывают плотность: жёлтый — лёгкое дерево, синий/фиолетовый — плотный металл.</li>
              <li>У подковы, бумеранга и невыпуклых тел центр тяжести может находиться в воздухе вне тела!</li>
            </ul>
          </div>

          <button
            onClick={startSession}
            className="w-full py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-2xl shadow-xl transition flex items-center justify-center space-x-2 text-lg"
          >
            <Play className="w-6 h-6" />
            <span>Начать тест центра масс</span>
          </button>
        </div>
      )}

      {phase === 'playing' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl">
          <div className="flex items-center justify-between mb-4 pb-4 border-b border-slate-800">
            <div>
              <span className="text-xs text-indigo-400 font-semibold uppercase tracking-wider">
                Задача {currentTrialIdx + 1} из {PHYSICS_BODIES.length}
              </span>
              <h3 className="text-lg font-bold text-white">{currentBody.title}</h3>
              <p className="text-xs text-slate-400 mt-1">{currentBody.description}</p>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-400 block">Положение иглы:</span>
              <span className="text-sm font-mono font-bold text-cyan-300">({pinPos.x}, {pinPos.y}) px</span>
            </div>
          </div>

          {/* Canvas Area */}
          <div className="relative bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden shadow-inner flex flex-col items-center">
            <canvas
              ref={canvasRef}
              width={640}
              height={360}
              onClick={handleCanvasClick}
              className={`w-full max-w-[640px] h-[360px] ${!simulationRevealed && !isSimulating ? 'cursor-crosshair' : 'cursor-default'}`}
            />
          </div>

          {/* Controls */}
          <div className="mt-6 space-y-4">
            {!simulationRevealed ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Кликните в любую точку холста, чтобы поставить остриё иглы:</span>
                  <span className="text-cyan-400 italic">{currentBody.hint}</span>
                </div>
                <button
                  onClick={handleTestBalance}
                  disabled={isSimulating}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl shadow-lg transition flex items-center justify-center space-x-2"
                >
                  <Target className="w-5 h-5" />
                  <span>{isSimulating ? 'Проверка равновесия...' : 'Проверить баланс на игле'}</span>
                </button>
              </div>
            ) : (
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="text-sm">
                  <div className="font-semibold text-white mb-1 flex items-center space-x-2">
                    {isBalanced ? (
                      <span className="text-emerald-400 flex items-center space-x-1">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Идеальный баланс! Тело удержалось на острие (отклонение {lastErrorPx} px)</span>
                      </span>
                    ) : (
                      <span className="text-amber-400 flex items-center space-x-1">
                        <AlertTriangle className="w-4 h-4" />
                        <span>Опрокидывание! Ошибка: {lastErrorPx} px от истинного центра</span>
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">
                    Золотой маркер с перекрестьем указывает истинный центр тяжести тела.
                  </div>
                </div>

                <button
                  onClick={handleNext}
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded-xl shadow transition whitespace-nowrap"
                >
                  {currentTrialIdx + 1 >= PHYSICS_BODIES.length ? 'Завершить тест' : 'Следующее тело →'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {phase === 'summary' && finalSummary && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center">
          <div className="w-16 h-16 bg-cyan-500/20 text-cyan-400 rounded-2xl flex items-center justify-center mx-auto mb-6">
            <Award className="w-8 h-8" />
          </div>

          <h2 className="text-3xl font-extrabold text-white mb-2">Тест физической интуиции завершён!</h2>
          <p className="text-slate-400 mb-8">
            Метрики балансировки и поиска центра масс сохранены на сервере в одном пакете.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-8">
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Оценка физической интуиции</div>
              <div className="text-3xl font-bold text-indigo-400">{finalSummary.physicsIntuitionScore} / 1000</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Успешных балансировок</div>
              <div className="text-3xl font-bold text-emerald-400">{finalSummary.balancedCount} / {finalSummary.totalTrials}</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Ср. отклонение</div>
              <div className="text-3xl font-bold text-amber-400">{finalSummary.meanDistanceErrorPx} px</div>
            </div>
            <div className="bg-slate-950 p-6 rounded-2xl border border-slate-800">
              <div className="text-xs text-slate-400 mb-1">Ср. время на форму</div>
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
