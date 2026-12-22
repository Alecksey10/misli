export type Point = { x: number; y: number };

export type ShapeKind = 'circle' | 'ellipse' | 'square' | 'polygon' | 'flower' | 'star';
export type GraphKind = 'sin' | 'cos' | 'polynomial';
export type ItemKind = ShapeKind | GraphKind;

export const CANVAS_WIDTH = 800;
export const CANVAS_HEIGHT = 500;
export const CANVAS_CENTER: Point = { x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2 };

export const MIN_OCCLUSION_RATIO = 0.2;
export const MAX_OCCLUSION_RATIO = 0.4;
// Slight cap below 0.40 when sampling targets so floating-point precision never exceeds 40%.
const TARGET_MAX_OCCLUSION_RATIO = 0.38;
const GRAPH_EDGE_MARGIN_RATIO = 0.14;

export const SHAPE_KINDS: readonly ShapeKind[] = [
  'circle',
  'ellipse',
  'square',
  'polygon',
  'flower',
  'star',
];

export const GRAPH_KINDS: readonly GraphKind[] = ['sin', 'cos', 'polynomial'];

export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  circle: 'Круг',
  ellipse: 'Эллипс',
  square: 'Квадрат',
  polygon: 'Правильный многоугольник',
  flower: 'Цветок (розетка)',
  star: 'Звезда',
  sin: 'Синусоида',
  cos: 'Косинусоида',
  polynomial: 'Полином',
};

export interface GraphMeta {
  xMin: number;
  xMax: number;
  yAxisX: number;
  xAxisY: number;
  yScale: number;
}

export interface TestItem {
  id: string;
  type: 'shape' | 'graph';
  kind: ItemKind;
  isClosed: boolean;
  title: string;
  details?: string; // Shown only in post-test reveal (e.g. formula or parameters)
  fullPath: Point[]; // Complete true contour (NEVER rendered during execution)
  visibleSegments: Point[][]; // Context segments shown during execution (>= 60% of length)
  hiddenSegment: Point[]; // Exact contiguous occluded segment to reconstruct (<= 40% of length)
  anchors: [Point, Point]; // Exact boundary points where hiddenSegment connects to visibleSegments
  occlusionRatio: number; // Exact hiddenLength / totalLength in (0, 0.40]
  totalLength: number;
  hiddenLength: number;
  graphMeta?: GraphMeta;
}

export type Rng = () => number;

const randRange = (rng: Rng, min: number, max: number): number => min + rng() * (max - min);
const randInt = (rng: Rng, min: number, max: number): number =>
  Math.floor(randRange(rng, min, max + 0.999999));

const shuffle = <T,>(items: readonly T[], rng: Rng): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

/** Build a deterministic PRNG (mulberry32) useful for tests and reproducible runs. */
export const createSeededRng = (seed: number): Rng => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const computeCumulativeLengths = (points: Point[]): number[] => {
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  }
  return cum;
};

const interpolateAtDistance = (points: Point[], cum: number[], dist: number): Point => {
  const total = cum[cum.length - 1];
  if (dist <= 0) return { x: points[0].x, y: points[0].y };
  if (dist >= total) return { x: points[points.length - 1].x, y: points[points.length - 1].y };

  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= dist) lo = mid;
    else hi = mid;
  }

  const segLen = cum[hi] - cum[lo];
  const t = segLen > 0 ? (dist - cum[lo]) / segLen : 0;
  return {
    x: points[lo].x + (points[hi].x - points[lo].x) * t,
    y: points[lo].y + (points[hi].y - points[lo].y) * t,
  };
};

const pushDistinct = (arr: Point[], pt: Point): void => {
  const prev = arr[arr.length - 1];
  if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-6) {
    arr.push(pt);
  }
};

/** Extract contiguous sub-polyline on [fromDist, toDist] without wrapping. */
const sliceLinearRange = (points: Point[], cum: number[], fromDist: number, toDist: number): Point[] => {
  const out: Point[] = [];
  pushDistinct(out, interpolateAtDistance(points, cum, fromDist));
  for (let i = 1; i < points.length - 1; i++) {
    if (cum[i] > fromDist + 1e-6 && cum[i] < toDist - 1e-6) {
      pushDistinct(out, { x: points[i].x, y: points[i].y });
    }
  }
  pushDistinct(out, interpolateAtDistance(points, cum, toDist));
  return out;
};

/** Extract contiguous sub-polyline on [fromDist, fromDist + span], wrapping if closed. */
const sliceSubPath = (
  points: Point[],
  cum: number[],
  fromDist: number,
  span: number,
  closed: boolean
): Point[] => {
  const total = cum[cum.length - 1];
  if (total <= 0 || span <= 0) return [];

  if (!closed) {
    const start = Math.max(0, fromDist);
    const end = Math.min(total, fromDist + span);
    return sliceLinearRange(points, cum, start, end);
  }

  const start = ((fromDist % total) + total) % total;
  const clampedSpan = Math.min(total, span);
  const end = start + clampedSpan;

  if (end <= total) {
    return sliceLinearRange(points, cum, start, end);
  }

  const partA = sliceLinearRange(points, cum, start, total);
  const partB = sliceLinearRange(points, cum, 0, end - total);
  for (const pt of partB) {
    pushDistinct(partA, pt);
  }
  return partA;
};

const polylineLength = (points: Point[]): number => {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
};

/** Subdivide a closed polygon's edges so vertices are smooth & dense. */
const subdividePolygon = (vertices: Point[], samplesPerEdge = 16): Point[] => {
  const pts: Point[] = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    for (let s = 0; s < samplesPerEdge; s++) {
      const t = s / samplesPerEdge;
      pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  if (pts.length > 0) {
    pts.push({ x: pts[0].x, y: pts[0].y });
  }
  return pts;
};

/** Keep any generated shape centered inside safe canvas margins. */
const clampAndCenterPoints = (points: Point[], targetCx: number, targetCy: number, padX = 80, padY = 60): Point[] => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const maxW = CANVAS_WIDTH - padX * 2;
  const maxH = CANVAS_HEIGHT - padY * 2;
  const scale = Math.min(1, w > 0 ? maxW / w : 1, h > 0 ? maxH / h : 1);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const maxShiftX = Math.max(0, (maxW - w * scale) / 2);
  const maxShiftY = Math.max(0, (maxH - h * scale) / 2);
  const clampedCx = Math.max(CANVAS_CENTER.x - maxShiftX, Math.min(CANVAS_CENTER.x + maxShiftX, targetCx));
  const clampedCy = Math.max(CANVAS_CENTER.y - maxShiftY, Math.min(CANVAS_CENTER.y + maxShiftY, targetCy));

  return points.map(p => ({
    x: clampedCx + (p.x - midX) * scale,
    y: clampedCy + (p.y - midY) * scale,
  }));
};

const applyFloatingOcclusion = (
  fullPath: Point[],
  isClosed: boolean,
  rng: Rng,
  requestedRatio?: number
): Pick<TestItem, 'visibleSegments' | 'hiddenSegment' | 'anchors' | 'occlusionRatio' | 'totalLength' | 'hiddenLength'> => {
  const cum = computeCumulativeLengths(fullPath);
  const totalLength = cum[cum.length - 1];

  const rawRatio =
    requestedRatio !== undefined
      ? requestedRatio
      : randRange(rng, MIN_OCCLUSION_RATIO, TARGET_MAX_OCCLUSION_RATIO);
  const ratio = Math.max(0.05, Math.min(MAX_OCCLUSION_RATIO, rawRatio));
  const targetHiddenLength = totalLength * ratio;

  let startDist: number;
  if (isClosed) {
    startDist = randRange(rng, 0, totalLength);
  } else {
    const margin = totalLength * GRAPH_EDGE_MARGIN_RATIO;
    const maxStart = Math.max(margin, totalLength - margin - targetHiddenLength);
    startDist = randRange(rng, margin, maxStart);
  }

  const hiddenSegment = sliceSubPath(fullPath, cum, startDist, targetHiddenLength, isClosed);
  const actualHiddenLength = polylineLength(hiddenSegment);

  let visibleSegments: Point[][];
  if (isClosed) {
    const endDist = (startDist + targetHiddenLength) % totalLength;
    const visibleSpan = totalLength - targetHiddenLength;
    visibleSegments = [sliceSubPath(fullPath, cum, endDist, visibleSpan, true)];
  } else {
    const left = sliceSubPath(fullPath, cum, 0, startDist, false);
    const right = sliceSubPath(fullPath, cum, startDist + targetHiddenLength, totalLength - (startDist + targetHiddenLength), false);
    visibleSegments = [left, right].filter(seg => seg.length >= 2);
  }

  const anchors: [Point, Point] = [
    hiddenSegment[0],
    hiddenSegment[hiddenSegment.length - 1],
  ];

  const occlusionRatio = totalLength > 0 ? actualHiddenLength / totalLength : 0;

  return {
    visibleSegments,
    hiddenSegment,
    anchors,
    occlusionRatio,
    totalLength,
    hiddenLength: actualHiddenLength,
  };
};

const buildCirclePoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const radius = randRange(rng, 105, 160);
  const steps = 180;
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  const cx = CANVAS_CENTER.x + randRange(rng, -35, 35);
  const cy = CANVAS_CENTER.y + randRange(rng, -20, 20);
  return {
    points: clampAndCenterPoints(pts, cx, cy),
    title: 'Фигура: Круг',
    details: `R ≈ ${Math.round(radius)} px`,
  };
};

const buildEllipsePoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const rx = randRange(rng, 130, 210);
  const ry = randRange(rng, 75, 130);
  const rot = randRange(rng, 0, Math.PI);
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const steps = 200;
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const lx = Math.cos(a) * rx;
    const ly = Math.sin(a) * ry;
    pts.push({
      x: lx * cosR - ly * sinR,
      y: lx * sinR + ly * cosR,
    });
  }
  const cx = CANVAS_CENTER.x + randRange(rng, -25, 25);
  const cy = CANVAS_CENTER.y + randRange(rng, -15, 15);
  return {
    points: clampAndCenterPoints(pts, cx, cy),
    title: 'Фигура: Эллипс',
    details: `a ≈ ${Math.round(rx)}, b ≈ ${Math.round(ry)}, поворот ${Math.round((rot * 180) / Math.PI)}°`,
  };
};

const buildSquarePoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const side = randRange(rng, 170, 250);
  const half = side / 2;
  const rot = randRange(rng, 0, Math.PI / 2);
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const base: Point[] = [
    { x: -half, y: -half },
    { x: half, y: -half },
    { x: half, y: half },
    { x: -half, y: half },
  ].map(p => ({
    x: p.x * cosR - p.y * sinR,
    y: p.x * sinR + p.y * cosR,
  }));
  const cx = CANVAS_CENTER.x + randRange(rng, -30, 30);
  const cy = CANVAS_CENTER.y + randRange(rng, -15, 15);
  return {
    points: clampAndCenterPoints(subdividePolygon(base, 24), cx, cy),
    title: 'Фигура: Квадрат',
    details: `Сторона ≈ ${Math.round(side)} px, поворот ${Math.round((rot * 180) / Math.PI)}°`,
  };
};

const buildPolygonPoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const choices = [3, 5, 6, 7, 8];
  const sides = choices[randInt(rng, 0, choices.length - 1)];
  const radius = randRange(rng, 120, 175);
  const rot = randRange(rng, 0, (Math.PI * 2) / sides);
  const verts: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    verts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  const cx = CANVAS_CENTER.x + randRange(rng, -25, 25);
  const cy = CANVAS_CENTER.y + randRange(rng, -15, 15);
  return {
    points: clampAndCenterPoints(subdividePolygon(verts, 20), cx, cy),
    title: `Фигура: ${sides}-угольник`,
    details: `Правильный ${sides}-угольник, R ≈ ${Math.round(radius)} px`,
  };
};

const buildFlowerPoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const petals = randInt(rng, 4, 8);
  const baseRadius = randRange(rng, 110, 138);
  const modulation = randRange(rng, 0.24, 0.4);
  const phase = randRange(rng, 0, Math.PI * 2);
  const steps = 240;
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r = baseRadius * (1 + modulation * Math.cos(petals * a + phase));
    pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  const cx = CANVAS_CENTER.x + randRange(rng, -20, 20);
  const cy = CANVAS_CENTER.y + randRange(rng, -12, 12);
  return {
    points: clampAndCenterPoints(pts, cx, cy),
    title: `Фигура: Цветок (${petals} леп.)`,
    details: `Розетка: r(θ) = R(1 + ${modulation.toFixed(2)}·cos(${petals}θ))`,
  };
};

const buildStarPoints = (rng: Rng): { points: Point[]; title: string; details: string } => {
  const spikes = randInt(rng, 5, 8);
  const outerR = randRange(rng, 135, 180);
  const innerRatio = randRange(rng, 0.4, 0.56);
  const innerR = outerR * innerRatio;
  const rot = randRange(rng, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2) / spikes);
  const verts: Point[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rot + (i / (spikes * 2)) * Math.PI * 2;
    verts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  const cx = CANVAS_CENTER.x + randRange(rng, -25, 25);
  const cy = CANVAS_CENTER.y + randRange(rng, -12, 12);
  return {
    points: clampAndCenterPoints(subdividePolygon(verts, 14), cx, cy),
    title: `Фигура: Звезда (${spikes} луч.)`,
    details: `R_внеш ≈ ${Math.round(outerR)}, R_внутр/R_внеш = ${innerRatio.toFixed(2)}`,
  };
};

export const generateShapeItem = (
  index: number,
  kind: ShapeKind,
  rng: Rng = Math.random,
  occlusionRatioOverride?: number
): TestItem => {
  let built: { points: Point[]; title: string; details: string };
  switch (kind) {
    case 'circle':
      built = buildCirclePoints(rng);
      break;
    case 'ellipse':
      built = buildEllipsePoints(rng);
      break;
    case 'square':
      built = buildSquarePoints(rng);
      break;
    case 'polygon':
      built = buildPolygonPoints(rng);
      break;
    case 'flower':
      built = buildFlowerPoints(rng);
      break;
    case 'star':
      built = buildStarPoints(rng);
      break;
  }

  const sliced = applyFloatingOcclusion(built.points, true, rng, occlusionRatioOverride);
  return {
    id: `shape-${kind}-${index}`,
    type: 'shape',
    kind,
    isClosed: true,
    title: built.title,
    details: built.details,
    fullPath: built.points,
    ...sliced,
  };
};

const buildGraphDomain = (pointsY: number[]): { points: Point[]; graphMeta: GraphMeta } => {
  const startX = 75;
  const endX = CANVAS_WIDTH - 75;
  const width = endX - startX;
  const n = pointsY.length;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const y of pointsY) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const rawSpan = Math.max(maxY - minY, 1e-4);
  const usableHalfH = 145;
  const targetSpan = usableHalfH * 2;
  const scale = targetSpan / rawSpan;
  const midY = (minY + maxY) / 2;

  const points: Point[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const x = startX + t * width;
    const y = CANVAS_CENTER.y - (pointsY[i] - midY) * scale;
    points.push({ x, y });
  }

  const xAxisY = Math.max(70, Math.min(CANVAS_HEIGHT - 70, CANVAS_CENTER.y + midY * scale));
  return {
    points,
    graphMeta: {
      xMin: startX,
      xMax: endX,
      yAxisX: CANVAS_CENTER.x,
      xAxisY,
      yScale: scale,
    },
  };
};

const formatSigned = (n: number): string => {
  const rounded = Math.round(n * 100) / 100;
  return rounded >= 0 ? `+ ${rounded.toFixed(2)}` : `- ${Math.abs(rounded).toFixed(2)}`;
};

export const generateGraphItem = (
  index: number,
  kind: GraphKind,
  rng: Rng = Math.random,
  occlusionRatioOverride?: number
): TestItem => {
  const steps = 200;
  const ys: number[] = [];
  let title = '';
  let details = '';

  if (kind === 'sin') {
    const freq = randRange(rng, 1.25, 2.5);
    const phase = randRange(rng, 0, Math.PI * 2);
    const amp = randRange(rng, 0.85, 1.25);
    const offset = randRange(rng, -0.2, 0.2);
    for (let i = 0; i < steps; i++) {
      const u = -1 + (2 * i) / (steps - 1); // [-1, 1]
      ys.push(amp * Math.sin(Math.PI * freq * u + phase) + offset);
    }
    title = 'График: Синусоида';
    details = `f(x) = ${amp.toFixed(2)}·sin(${freq.toFixed(2)}πx ${formatSigned(phase)}) ${formatSigned(offset)}`;
  } else if (kind === 'cos') {
    const freq = randRange(rng, 1.25, 2.6);
    const phase = randRange(rng, 0, Math.PI * 2);
    const amp = randRange(rng, 0.85, 1.25);
    const offset = randRange(rng, -0.2, 0.2);
    for (let i = 0; i < steps; i++) {
      const u = -1 + (2 * i) / (steps - 1);
      ys.push(amp * Math.cos(Math.PI * freq * u + phase) + offset);
    }
    title = 'График: Косинусоида';
    details = `f(x) = ${amp.toFixed(2)}·cos(${freq.toFixed(2)}πx ${formatSigned(phase)}) ${formatSigned(offset)}`;
  } else {
    const degree = [2, 3, 4][randInt(rng, 0, 2)];
    const sign = rng() < 0.5 ? -1 : 1;
    if (degree === 2) {
      const a = sign * randRange(rng, 0.8, 1.4);
      const b = randRange(rng, -0.5, 0.5);
      const c = randRange(rng, -0.4, 0.4);
      for (let i = 0; i < steps; i++) {
        const u = -1 + (2 * i) / (steps - 1);
        ys.push(a * u * u + b * u + c);
      }
      title = 'График: Полином (степень 2)';
      details = `f(x) = ${a.toFixed(2)}x² ${formatSigned(b)}x ${formatSigned(c)}`;
    } else if (degree === 3) {
      const a = sign * randRange(rng, 1.0, 1.6);
      const b = randRange(rng, -0.45, 0.45);
      const c = -sign * randRange(rng, 0.45, 0.95);
      const d = randRange(rng, -0.25, 0.25);
      for (let i = 0; i < steps; i++) {
        const u = -1 + (2 * i) / (steps - 1);
        ys.push(a * u * u * u + b * u * u + c * u + d);
      }
      title = 'График: Полином (степень 3)';
      details = `f(x) = ${a.toFixed(2)}x³ ${formatSigned(b)}x² ${formatSigned(c)}x ${formatSigned(d)}`;
    } else {
      const a = sign * randRange(rng, 1.2, 1.8);
      const b = randRange(rng, -0.22, 0.22);
      const c = -sign * randRange(rng, 0.9, 1.35);
      const d = randRange(rng, -0.18, 0.18);
      for (let i = 0; i < steps; i++) {
        const u = -1 + (2 * i) / (steps - 1);
        ys.push(a * u * u * u * u + b * u * u * u + c * u * u + d * u);
      }
      title = 'График: Полином (степень 4)';
      details = `f(x) = ${a.toFixed(2)}x⁴ ${formatSigned(b)}x³ ${formatSigned(c)}x² ${formatSigned(d)}x`;
    }
  }

  const { points, graphMeta } = buildGraphDomain(ys);
  const sliced = applyFloatingOcclusion(points, false, rng, occlusionRatioOverride);
  return {
    id: `graph-${kind}-${index}`,
    type: 'graph',
    kind,
    isClosed: false,
    title,
    details,
    fullPath: points,
    graphMeta,
    ...sliced,
  };
};

export const generateTestItems = (
  count: number,
  modeId: string,
  rng: Rng = Math.random
): TestItem[] => {
  const safeCount = Math.max(1, Math.floor(count));
  const items: TestItem[] = [];

  let shapeQueue: ShapeKind[] = [];
  let graphQueue: GraphKind[] = [];

  const nextShape = (): ShapeKind => {
    if (shapeQueue.length === 0) {
      shapeQueue = shuffle(SHAPE_KINDS, rng);
    }
    return shapeQueue.pop()!;
  };

  const nextGraph = (): GraphKind => {
    if (graphQueue.length === 0) {
      graphQueue = shuffle(GRAPH_KINDS, rng);
    }
    return graphQueue.pop()!;
  };

  for (let i = 0; i < safeCount; i++) {
    if (modeId === 'symmetric-shapes') {
      items.push(generateShapeItem(i, nextShape(), rng));
    } else if (modeId === 'function-graphs') {
      items.push(generateGraphItem(i, nextGraph(), rng));
    } else {
      // standard & timed-challenge: alternate geometric shapes and function graphs
      if (i % 2 === 0) {
        items.push(generateShapeItem(i, nextShape(), rng));
      } else {
        items.push(generateGraphItem(i, nextGraph(), rng));
      }
    }
  }

  return items;
};
