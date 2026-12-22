import React, { useEffect, useRef, useState } from 'react';
import { AppRunnerProps, SessionEventCollector } from '../contract';
import { generateShape, Point, ShapeData } from './generator';
import { submitSession } from '../../api';

export const PatternGeneratorRunner: React.FC<AppRunnerProps> = ({ appManifest, onBack }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const collector = useRef(new SessionEventCollector());
  const [shape, setShape] = useState<ShapeData | null>(null);
  const [userPath, setUserPath] = useState<Point[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    collector.current.start();
    setShape(generateShape(Date.now()));
  }, []);

  useEffect(() => {
    if (!shape) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Рисуем идеальный путь (бледно-серый)
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    shape.fullPath.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * 600, p.y * 600) : ctx.lineTo(p.x * 600, p.y * 600));
    ctx.stroke();

    // Рисуем путь пользователя
    if (userPath.length > 0) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        userPath.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * 600, p.y * 600) : ctx.lineTo(p.x * 600, p.y * 600));
        ctx.stroke();
    }

    // Если закончено, визуализируем ошибки
    if (finished) {
        ctx.strokeStyle = 'red';
        ctx.lineWidth = 1;
        userPath.forEach((p, i) => {
            const target = shape.fullPath[Math.min(i, shape.fullPath.length - 1)];
            ctx.beginPath();
            ctx.moveTo(p.x * 600, p.y * 600);
            ctx.lineTo(target.x * 600, target.y * 600);
            ctx.stroke();
        });
    }
  }, [shape, userPath, finished]);

  const handlePointerDown = (e: React.PointerEvent) => { if(!finished) { setIsDrawing(true); setUserPath([]); } };
  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDrawing) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    setUserPath(prev => [...prev, { x: (e.clientX - rect.left) / 600, y: (e.clientY - rect.top) / 600 }]);
  };
  const handlePointerUp = () => setIsDrawing(false);

  const handleFinish = async () => {
    setFinished(true);
    let totalDist = 0;
    userPath.forEach((p, i) => {
        const target = shape!.fullPath[Math.min(i, shape!.fullPath.length - 1)];
        totalDist += Math.sqrt((p.x - target.x)**2 + (p.y - target.y)**2);
    });
    
    await submitSession({
        app_id: 'pattern-generator',
        mode_id: 'task',
        config: {},
        events: collector.current.flush(),
        summary: { score: totalDist / (userPath.length || 1) }
    });
  };

  return (
    <div style={{ padding: '20px', maxWidth: '800px', margin: '0 auto' }}>
      <h1>{shape?.name || 'Рисуйте...'}</h1>
      <canvas 
        ref={canvasRef} 
        width={600} height={600} 
        style={{ border: '1px solid #334', cursor: 'crosshair', background: '#020617' }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      />
      <div style={{ marginTop: '10px' }}>
        <button onClick={handleFinish} disabled={finished}>Завершить</button>
        <button onClick={onBack}>Назад</button>
      </div>
    </div>
  );
};
