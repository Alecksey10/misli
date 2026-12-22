import { SAMPLE_COUNT, type ControlPoint, clamp } from './math';

export const CANVAS_LOGICAL_W = 800;
export const CANVAS_LOGICAL_H = 400;

export const PLOT_PAD = {
  left: 52,
  right: 26,
  top: 24,
  bottom: 38,
};

export const PLOT_W = CANVAS_LOGICAL_W - PLOT_PAD.left - PLOT_PAD.right;
export const PLOT_H = CANVAS_LOGICAL_H - PLOT_PAD.top - PLOT_PAD.bottom;

export function normToCanvas(nx: number, ny: number): { cx: number; cy: number } {
  return {
    cx: PLOT_PAD.left + nx * PLOT_W,
    cy: PLOT_PAD.top + ((1 - ny) * 0.5) * PLOT_H,
  };
}

export function clientToNorm(
  clientX: number,
  clientY: number,
  canvas: HTMLCanvasElement
): ControlPoint {
  const rect = canvas.getBoundingClientRect();
  const cx = ((clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_LOGICAL_W;
  const cy = ((clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_LOGICAL_H;
  return {
    x: clamp((cx - PLOT_PAD.left) / PLOT_W, 0, 1),
    y: clamp(1 - ((cy - PLOT_PAD.top) / PLOT_H) * 2, -1, 1),
  };
}

export interface DrawCanvasOptions {
  targetSamples?: number[] | null;
  userSamples?: Array<number | null> | null;
  cueSamples?: number[] | null;
  cueCutoffIdx?: number;
  showTarget: boolean;
  showErrorOverlay: boolean;
  showGrid: boolean;
  showAxes: boolean;
  showAxisLabels: boolean;
  showKeyPoints: boolean;
  controlPoints?: ControlPoint[];
  hoveredPointIdx?: number | null;
  hoverNorm?: ControlPoint | null;
  showCursorGuide?: boolean;
  targetColor?: string;
  userColor?: string;
  isBlankDelay?: boolean;
  delayLabel?: string;
}

function setupHiDpi(
  canvas: HTMLCanvasElement,
  logicalW: number,
  logicalH: number
): CanvasRenderingContext2D | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(logicalW * dpr);
  const targetH = Math.round(logicalH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function strokeContinuousSamples(
  ctx: CanvasRenderingContext2D,
  samples: number[],
  fromIdx = 0,
  toIdx = samples.length - 1,
  color = '#818cf8',
  lineWidth = 3.2,
  dashed = false,
  glow = false
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([8, 6]);
  if (glow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
  }
  ctx.beginPath();
  for (let i = fromIdx; i <= toIdx; i++) {
    const nx = i / (SAMPLE_COUNT - 1);
    const { cx, cy } = normToCanvas(nx, samples[i]);
    if (i === fromIdx) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  }
  ctx.stroke();
  ctx.restore();
}

function strokeSparseSamples(
  ctx: CanvasRenderingContext2D,
  samples: Array<number | null>,
  color = '#34d399',
  lineWidth = 3.2,
  fromIdx = 0,
  toIdx = samples.length - 1
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  let penDown = false;
  for (let i = fromIdx; i <= toIdx; i++) {
    const val = samples[i];
    if (val === null || val === undefined) {
      penDown = false;
      continue;
    }
    const nx = i / (SAMPLE_COUNT - 1);
    const { cx, cy } = normToCanvas(nx, val);
    if (!penDown) {
      ctx.moveTo(cx, cy);
      penDown = true;
    } else {
      ctx.lineTo(cx, cy);
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function drawFunctionCanvas(canvas: HTMLCanvasElement, opts: DrawCanvasOptions): void {
  const ctx = setupHiDpi(canvas, CANVAS_LOGICAL_W, CANVAS_LOGICAL_H);
  if (!ctx) return;

  const bg = ctx.createLinearGradient(0, 0, 0, CANVAS_LOGICAL_H);
  bg.addColorStop(0, '#0f172a');
  bg.addColorStop(1, '#020617');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CANVAS_LOGICAL_W, CANVAS_LOGICAL_H);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(PLOT_PAD.left, PLOT_PAD.top, PLOT_W, PLOT_H);

  if (opts.cueSamples && opts.cueCutoffIdx !== undefined && opts.cueCutoffIdx > 0) {
    const cutoffX = normToCanvas(opts.cueCutoffIdx / (SAMPLE_COUNT - 1), 0).cx;
    ctx.fillStyle = 'rgba(99, 102, 241, 0.08)';
    ctx.fillRect(PLOT_PAD.left, PLOT_PAD.top, cutoffX - PLOT_PAD.left, PLOT_H);

    ctx.save();
    ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(165, 180, 252, 0.7)';
    ctx.textAlign = 'left';
    ctx.fillText('ПОДСКАЗКА', PLOT_PAD.left + 10, PLOT_PAD.top + 18);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.fillText('ВОСПРОИЗВЕДИТЕ ЗДЕСЬ →', cutoffX + 10, PLOT_PAD.top + 18);
    ctx.restore();
  }

  if (opts.showGrid) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 8; i++) {
      const { cx } = normToCanvas(i / 8, 0);
      ctx.beginPath();
      ctx.moveTo(cx, PLOT_PAD.top);
      ctx.lineTo(cx, PLOT_PAD.top + PLOT_H);
      ctx.stroke();
    }
    for (let j = 0; j <= 4; j++) {
      const ny = -1 + j * 0.5;
      const { cy } = normToCanvas(0, ny);
      ctx.beginPath();
      ctx.moveTo(PLOT_PAD.left, cy);
      ctx.lineTo(PLOT_PAD.left + PLOT_W, cy);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.showAxes) {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.lineWidth = 1.5;

    const { cy: zeroY } = normToCanvas(0, 0);
    ctx.beginPath();
    ctx.moveTo(PLOT_PAD.left, zeroY);
    ctx.lineTo(PLOT_PAD.left + PLOT_W, zeroY);
    ctx.stroke();

    const { cx: zeroX } = normToCanvas(0.5, 0);
    ctx.beginPath();
    ctx.moveTo(zeroX, PLOT_PAD.top);
    ctx.lineTo(zeroX, PLOT_PAD.top + PLOT_H);
    ctx.stroke();

    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.beginPath();
    ctx.moveTo(PLOT_PAD.left + PLOT_W + 7, zeroY);
    ctx.lineTo(PLOT_PAD.left + PLOT_W - 1, zeroY - 4);
    ctx.lineTo(PLOT_PAD.left + PLOT_W - 1, zeroY + 4);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(zeroX, PLOT_PAD.top - 7);
    ctx.lineTo(zeroX - 4, PLOT_PAD.top + 1);
    ctx.lineTo(zeroX + 4, PLOT_PAD.top + 1);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(71, 85, 105, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(PLOT_PAD.left, PLOT_PAD.top, PLOT_W, PLOT_H);

  if (opts.showAxisLabels) {
    ctx.save();
    ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.78)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= 8; i += 2) {
      const label = `${i - 4}`;
      const { cx } = normToCanvas(i / 8, 0);
      ctx.fillText(label, cx, PLOT_PAD.top + PLOT_H + 8);
    }

    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const yLabels = [
      { ny: 1, text: '+2' },
      { ny: 0.5, text: '+1' },
      { ny: 0, text: '0' },
      { ny: -0.5, text: '-1' },
      { ny: -1, text: '-2' },
    ];
    for (const yl of yLabels) {
      const { cy } = normToCanvas(0, yl.ny);
      ctx.fillText(yl.text, PLOT_PAD.left - 10, cy);
    }

    ctx.font = 'italic 600 11px ui-serif, Georgia, serif';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('x', PLOT_PAD.left + PLOT_W + 10, normToCanvas(0, 0).cy + 4);
    ctx.textAlign = 'center';
    ctx.fillText('y', normToCanvas(0.5, 0).cx + 12, PLOT_PAD.top + 2);
    ctx.restore();
  }

  if (opts.isBlankDelay) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(PLOT_PAD.left, PLOT_PAD.top, PLOT_W, PLOT_H);

    const cx = PLOT_PAD.left + PLOT_W / 2;
    const cy = PLOT_PAD.top + PLOT_H / 2;
    ctx.strokeStyle = 'rgba(99, 102, 241, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 34, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 15px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.delayLabel || 'Удерживайте график в памяти...', cx, cy + 56);

    ctx.fillStyle = '#818cf8';
    ctx.font = '700 22px ui-monospace, monospace';
    ctx.fillText('•', cx, cy);
    ctx.restore();
    return;
  }

  if (opts.cueSamples && opts.cueCutoffIdx !== undefined && opts.cueCutoffIdx > 0) {
    const cutoffX = normToCanvas(opts.cueCutoffIdx / (SAMPLE_COUNT - 1), 0).cx;
    ctx.save();
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.65)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(cutoffX, PLOT_PAD.top);
    ctx.lineTo(cutoffX, PLOT_PAD.top + PLOT_H);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(PLOT_PAD.left, PLOT_PAD.top, PLOT_W, PLOT_H);
  ctx.clip();

  if (opts.showErrorOverlay && opts.targetSamples && opts.userSamples) {
    const startIdx = opts.cueCutoffIdx ?? 0;
    for (let i = startIdx; i < SAMPLE_COUNT - 1; i++) {
      const u0 = opts.userSamples[i];
      const u1 = opts.userSamples[i + 1];
      if (u0 === null || u1 === null || u0 === undefined || u1 === undefined) continue;
      const t0 = opts.targetSamples[i];
      const t1 = opts.targetSamples[i + 1];
      const err = (Math.abs(u0 - t0) + Math.abs(u1 - t1)) * 0.5;
      const pT0 = normToCanvas(i / (SAMPLE_COUNT - 1), t0);
      const pT1 = normToCanvas((i + 1) / (SAMPLE_COUNT - 1), t1);
      const pU0 = normToCanvas(i / (SAMPLE_COUNT - 1), u0);
      const pU1 = normToCanvas((i + 1) / (SAMPLE_COUNT - 1), u1);

      ctx.fillStyle =
        err < 0.16
          ? 'rgba(52, 211, 153, 0.24)'
          : err < 0.34
            ? 'rgba(251, 191, 36, 0.25)'
            : 'rgba(244, 63, 94, 0.28)';
      ctx.beginPath();
      ctx.moveTo(pT0.cx, pT0.cy);
      ctx.lineTo(pT1.cx, pT1.cy);
      ctx.lineTo(pU1.cx, pU1.cy);
      ctx.lineTo(pU0.cx, pU0.cy);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (opts.showCursorGuide && opts.hoverNorm) {
    const { cx, cy } = normToCanvas(opts.hoverNorm.x, opts.hoverNorm.y);
    ctx.save();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, PLOT_PAD.top);
    ctx.lineTo(cx, PLOT_PAD.top + PLOT_H);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(PLOT_PAD.left, cy);
    ctx.lineTo(PLOT_PAD.left + PLOT_W, cy);
    ctx.stroke();
    ctx.restore();
  }

  if (opts.showTarget && opts.targetSamples) {
    if (!opts.showErrorOverlay) {
      ctx.save();
      const grad = ctx.createLinearGradient(0, PLOT_PAD.top, 0, PLOT_PAD.top + PLOT_H);
      grad.addColorStop(0, 'rgba(99, 102, 241, 0.20)');
      grad.addColorStop(0.5, 'rgba(99, 102, 241, 0.02)');
      grad.addColorStop(1, 'rgba(99, 102, 241, 0.20)');
      ctx.fillStyle = grad;
      const zeroY = normToCanvas(0, 0).cy;
      ctx.beginPath();
      const first = normToCanvas(0, opts.targetSamples[0]);
      ctx.moveTo(first.cx, zeroY);
      for (let i = 0; i < opts.targetSamples.length; i++) {
        const pt = normToCanvas(i / (SAMPLE_COUNT - 1), opts.targetSamples[i]);
        ctx.lineTo(pt.cx, pt.cy);
      }
      const last = normToCanvas(1, opts.targetSamples[opts.targetSamples.length - 1]);
      ctx.lineTo(last.cx, zeroY);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    strokeContinuousSamples(
      ctx,
      opts.targetSamples,
      0,
      opts.targetSamples.length - 1,
      opts.targetColor ?? '#818cf8',
      opts.showErrorOverlay ? 2.6 : 3.4,
      opts.showErrorOverlay,
      !opts.showErrorOverlay
    );
  }

  if (opts.cueSamples && opts.cueCutoffIdx !== undefined && opts.cueCutoffIdx > 0) {
    strokeContinuousSamples(
      ctx,
      opts.cueSamples,
      0,
      opts.cueCutoffIdx,
      '#818cf8',
      3.5,
      false,
      true
    );

    const anchor = normToCanvas(
      opts.cueCutoffIdx / (SAMPLE_COUNT - 1),
      opts.cueSamples[opts.cueCutoffIdx]
    );
    ctx.save();
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#a5b4fc';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(anchor.cx, anchor.cy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (opts.userSamples) {
    const startIdx = opts.cueCutoffIdx ?? 0;
    strokeSparseSamples(
      ctx,
      opts.userSamples,
      opts.userColor ?? '#34d399',
      3.3,
      startIdx,
      SAMPLE_COUNT - 1
    );
  }

  if (opts.showKeyPoints && opts.targetSamples) {
    const anchors = [0, SAMPLE_COUNT - 1];
    for (const idx of anchors) {
      if (opts.cueCutoffIdx && idx === 0) continue;
      const pt = normToCanvas(idx / (SAMPLE_COUNT - 1), opts.targetSamples[idx]);
      ctx.save();
      ctx.fillStyle = '#fbbf24';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.cx, pt.cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  if (opts.controlPoints && opts.controlPoints.length > 0) {
    for (let i = 0; i < opts.controlPoints.length; i++) {
      const cp = opts.controlPoints[i];
      const { cx, cy } = normToCanvas(cp.x, cp.y);
      const hovered = opts.hoveredPointIdx === i;
      ctx.save();
      ctx.fillStyle = hovered ? '#6ee7b7' : '#34d399';
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, hovered ? 8 : 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

export function drawMiniThumbnail(
  canvas: HTMLCanvasElement,
  samples: number[],
  opts?: {
    overlaySamples?: number[];
    strokeColor?: string;
    overlayColor?: string;
    showGrid?: boolean;
  }
): void {
  const W = 320;
  const H = 150;
  const ctx = setupHiDpi(canvas, W, H);
  if (!ctx) return;

  const padX = 14;
  const padY = 14;
  const plotW = W - padX * 2;
  const plotH = H - padY * 2;

  ctx.fillStyle = '#091022';
  ctx.fillRect(0, 0, W, H);

  if (opts?.showGrid !== false) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const x = padX + (plotW * i) / 4;
      ctx.beginPath();
      ctx.moveTo(x, padY);
      ctx.lineTo(x, H - padY);
      ctx.stroke();
    }
    for (let j = 0; j <= 4; j++) {
      const y = padY + (plotH * j) / 4;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(W - padX, y);
      ctx.stroke();
    }
  }

  const zeroY = padY + plotH * 0.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, zeroY);
  ctx.lineTo(W - padX, zeroY);
  ctx.stroke();

  const zeroX = padX + plotW * 0.5;
  ctx.beginPath();
  ctx.moveTo(zeroX, padY);
  ctx.lineTo(zeroX, H - padY);
  ctx.stroke();

  const drawLine = (arr: number[], color: string, width: number, dashed = false) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i < arr.length; i++) {
      const x = padX + (i / (arr.length - 1)) * plotW;
      const y = padY + ((1 - arr[i]) * 0.5) * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (opts?.overlaySamples) {
    drawLine(opts.overlaySamples, opts.overlayColor ?? '#818cf8', 2.2, true);
  }
  drawLine(samples, opts?.strokeColor ?? '#a5b4fc', 2.6, false);
}
