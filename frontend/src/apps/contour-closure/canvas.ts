import { CANVAS_CENTER, CANVAS_HEIGHT, CANVAS_WIDTH, type GraphMeta, type Point } from './generator';

const drawGraphGridAndAxes = (ctx: CanvasRenderingContext2D, graphMeta?: GraphMeta): void => {
  ctx.save();

  // Subtle background grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
  ctx.lineWidth = 1;
  const gridStep = 40;
  ctx.beginPath();
  for (let x = gridStep; x < CANVAS_WIDTH; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
  }
  for (let y = gridStep; y < CANVAS_HEIGHT; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
  }
  ctx.stroke();

  if (graphMeta) {
    // Primary X and Y coordinate axes
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(40, graphMeta.xAxisY);
    ctx.lineTo(CANVAS_WIDTH - 40, graphMeta.xAxisY);
    ctx.moveTo(graphMeta.yAxisX, 30);
    ctx.lineTo(graphMeta.yAxisX, CANVAS_HEIGHT - 30);
    ctx.stroke();

    // Axis ticks & labels
    ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('x', CANVAS_WIDTH - 34, graphMeta.xAxisY - 6);
    ctx.fillText('y', graphMeta.yAxisX + 8, 40);
  }

  ctx.restore();
};

const drawShapeReferenceGuides = (ctx: CanvasRenderingContext2D): void => {
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1;
  const gridStep = 50;
  ctx.beginPath();
  for (let x = gridStep; x < CANVAS_WIDTH; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
  }
  for (let y = gridStep; y < CANVAS_HEIGHT; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
  }
  ctx.stroke();
  ctx.restore();
};

const strokePolyline = (
  ctx: CanvasRenderingContext2D,
  points: Point[],
  color: string,
  lineWidth: number,
  dash: number[] = []
): void => {
  if (points.length === 0) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);

  if (points.length === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, Math.max(1.5, lineWidth / 2), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();
  }

  ctx.restore();
};

const drawAnchorDots = (ctx: CanvasRenderingContext2D, anchors: [Point, Point]): void => {
  for (const pt of anchors) {
    ctx.save();
    // Outer soft halo to highlight gap boundary without revealing hidden trajectory
    ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
};

export interface ExecutionRenderParams {
  type: 'shape' | 'graph';
  visibleSegments: Point[][];
  anchors: [Point, Point];
  userStrokes: Point[][];
  graphMeta?: GraphMeta;
  zoom: number;
  pan: Point;
}

/**
 * Render the active execution canvas.
 * Intentionally accepts ONLY visibleSegments and anchors — never fullPath or hiddenSegment —
 * so the occluded contour can never leak during test execution.
 */
export const renderExecutionCanvas = (
  ctx: CanvasRenderingContext2D,
  params: ExecutionRenderParams
): void => {
  const { type, visibleSegments, anchors, userStrokes, graphMeta, zoom, pan } = params;

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  ctx.save();
  ctx.translate(CANVAS_WIDTH / 2 + pan.x, CANVAS_HEIGHT / 2 + pan.y);
  ctx.scale(zoom, zoom);
  ctx.translate(-CANVAS_CENTER.x, -CANVAS_CENTER.y);

  // Subtle background reference grid (axes for function graphs)
  if (type === 'graph') {
    drawGraphGridAndAxes(ctx, graphMeta);
  } else {
    drawShapeReferenceGuides(ctx);
  }

  // Visible context contour only (>= 60% of shape/graph)
  for (const seg of visibleSegments) {
    strokePolyline(ctx, seg, '#38bdf8', 4);
  }

  // User reconstruction strokes
  for (const stroke of userStrokes) {
    strokePolyline(ctx, stroke, '#10b981', 3.5);
  }

  // Crisp boundary markers showing where to connect the missing contour
  drawAnchorDots(ctx, anchors);

  ctx.restore();
};

export interface RevealRenderParams {
  type: 'shape' | 'graph';
  visibleSegments: Point[][];
  hiddenSegment: Point[];
  anchors: [Point, Point];
  userStrokes: Point[][];
  graphMeta?: GraphMeta;
  focusOnGap: boolean;
}

/**
 * Compute transform to zoom smoothly into the occluded segment + user strokes bounding box.
 */
const computeGapFocusTransform = (
  hiddenSegment: Point[],
  userStrokes: Point[][]
): { cx: number; cy: number; scale: number } => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const include = (p: Point) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };

  for (const p of hiddenSegment) include(p);
  for (const stroke of userStrokes) {
    for (const p of stroke) include(p);
  }

  if (!Number.isFinite(minX)) {
    return { cx: CANVAS_CENTER.x, cy: CANVAS_CENTER.y, scale: 1 };
  }

  const padding = 55;
  const w = Math.max(80, maxX - minX + padding * 2);
  const h = Math.max(80, maxY - minY + padding * 2);
  const scale = Math.max(1, Math.min(3.0, Math.min(CANVAS_WIDTH / w, CANVAS_HEIGHT / h)));
  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    scale,
  };
};

/**
 * Render the post-test summary overlay showing:
 * - Visible context contour (sky blue solid)
 * - True hidden contour revealed (amber/rose dashed)
 * - User's drawn strokes (emerald solid)
 * - Anchor endpoints
 */
export const renderRevealCanvas = (
  ctx: CanvasRenderingContext2D,
  params: RevealRenderParams
): void => {
  const { type, visibleSegments, hiddenSegment, anchors, userStrokes, graphMeta, focusOnGap } = params;

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  ctx.fillStyle = '#020617';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  ctx.save();
  if (focusOnGap) {
    const { cx, cy, scale } = computeGapFocusTransform(hiddenSegment, userStrokes);
    ctx.translate(CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -cy);
  }

  if (type === 'graph') {
    drawGraphGridAndAxes(ctx, graphMeta);
  } else {
    drawShapeReferenceGuides(ctx);
  }

  // 1. Visible context contour (dimmed slightly so reveal + user stroke stand out)
  for (const seg of visibleSegments) {
    strokePolyline(ctx, seg, 'rgba(56, 189, 248, 0.55)', 3.5);
  }

  // 2. True hidden contour revealed as bold dashed coral/amber line
  strokePolyline(ctx, hiddenSegment, 'rgba(244, 63, 94, 0.3)', 9);
  strokePolyline(ctx, hiddenSegment, '#fb7185', 3.5, [10, 7]);

  // 3. User's drawn strokes overlaid on top
  for (const stroke of userStrokes) {
    strokePolyline(ctx, stroke, '#10b981', 3.5);
  }

  // 4. Gap anchor dots
  drawAnchorDots(ctx, anchors);

  ctx.restore();
};
