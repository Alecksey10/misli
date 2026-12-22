import type { ItemKind, Point, TestItem } from './generator';

export const COVERAGE_TOLERANCE_PX = 18;
export const OVERDRAW_TOLERANCE_RATIO = 1.2;
export const OVERDRAW_PENALTY_WEIGHT = 3.5;

export interface TrialMetrics {
  hasDrawing: boolean;
  errorScore: number; // Weighted error score (0 = exact, capped at 200)
  accuracy: number; // 0..100 %
  meanUserToTruePx: number; // Precision: avg distance from user stroke to true hidden contour
  meanTrueToUserPx: number; // Recall: avg distance from true hidden contour to user stroke
  symmetricErrorPx: number; // max(meanUserToTruePx, meanTrueToUserPx) — penalizes tiny dots & scribbles
  maxDeviationPx: number; // Peak deviation from either direction
  coverage: number; // Fraction [0..1] of hidden contour points within COVERAGE_TOLERANCE_PX of user stroke
  lengthRatio: number; // userStrokeLength / trueLength
  overdrawPenaltyFactor: number; // >= 1.0 anti-overdrawing penalty multiplier
  jitter: number; // RMS/mean turning angle rate on arc-length-resampled strokes
  userStrokeLength: number;
  trueLength: number;
  durationMs: number;
}

export interface TrialRecord extends TrialMetrics {
  trialIndex: number;
  item: TestItem;
  userStrokes: Point[][];
  skipped: boolean;
  timedOut: boolean;
}

export interface SessionAggregateMetrics {
  totalTrials: number;
  completedTrials: number;
  skippedTrials: number;
  timedOutTrials: number;
  meanAccuracy: number; // 0..100
  hitRate: number; // 0..1 (meanAccuracy / 100)
  meanErrorScore: number;
  meanErrorPx: number; // mean symmetricErrorPx across drawn trials (0 if none)
  meanCoverage: number; // 0..1
  meanJitter: number;
  meanTrialTimeMs: number;
  meanOcclusionRatio: number; // 0..0.40
  totalErrors: number; // trials with errorScore > 50 or skipped
  byKind: Partial<Record<ItemKind, { count: number; meanAccuracy: number; meanErrorPx: number }>>;
}

export const getPathLength = (points: Point[]): number => {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
};

export const getTotalStrokesLength = (strokes: Point[][]): number => {
  let total = 0;
  for (const stroke of strokes) {
    total += getPathLength(stroke);
  }
  return total;
};

export const pointToSegmentDistance = (p: Point, a: Point, b: Point): number => {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  const projX = a.x + t * vx;
  const projY = a.y + t * vy;
  return Math.hypot(p.x - projX, p.y - projY);
};

export const distancePointToPolylines = (p: Point, polylines: Point[][]): number => {
  let minDist = Infinity;
  for (const line of polylines) {
    if (line.length === 0) continue;
    if (line.length === 1) {
      const d = Math.hypot(p.x - line[0].x, p.y - line[0].y);
      if (d < minDist) minDist = d;
      continue;
    }
    for (let i = 1; i < line.length; i++) {
      const d = pointToSegmentDistance(p, line[i - 1], line[i]);
      if (d < minDist) minDist = d;
    }
  }
  return minDist;
};

/** Resample a single polyline at uniform arc-length intervals. */
export const resamplePolyline = (points: Point[], spacingPx = 5): Point[] => {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ x: points[0].x, y: points[0].y }];

  const totalLen = getPathLength(points);
  if (totalLen <= 1e-6) return [{ x: points[0].x, y: points[0].y }];

  const step = Math.max(0.5, spacingPx);
  const count = Math.max(2, Math.ceil(totalLen / step) + 1);
  const actualStep = totalLen / (count - 1);

  const out: Point[] = [{ x: points[0].x, y: points[0].y }];
  let segIdx = 0;
  let segStartDist = 0;

  for (let i = 1; i < count - 1; i++) {
    const target = i * actualStep;
    while (segIdx < points.length - 2) {
      const segLen = Math.hypot(
        points[segIdx + 1].x - points[segIdx].x,
        points[segIdx + 1].y - points[segIdx].y
      );
      if (segStartDist + segLen >= target) break;
      segStartDist += segLen;
      segIdx++;
    }
    const a = points[segIdx];
    const b = points[segIdx + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const localT = segLen > 1e-9 ? Math.max(0, Math.min(1, (target - segStartDist) / segLen)) : 0;
    out.push({
      x: a.x + (b.x - a.x) * localT,
      y: a.y + (b.y - a.y) * localT,
    });
  }

  const last = points[points.length - 1];
  out.push({ x: last.x, y: last.y });
  return out;
};

const computeJitterForStrokes = (strokes: Point[][], sampleSpacing = 7): number => {
  let jitterSum = 0;
  let samples = 0;

  for (const stroke of strokes) {
    if (stroke.length < 3) continue;
    const resampled = resamplePolyline(stroke, sampleSpacing);
    for (let i = 2; i < resampled.length; i++) {
      const p0 = resampled[i - 2];
      const p1 = resampled[i - 1];
      const p2 = resampled[i];
      const v1x = p1.x - p0.x;
      const v1y = p1.y - p0.y;
      const v2x = p2.x - p1.x;
      const v2y = p2.y - p1.y;
      const lenProduct = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
      if (lenProduct > 1e-6) {
        const cross = Math.abs(v1x * v2y - v1y * v2x);
        jitterSum += cross / lenProduct;
        samples++;
      }
    }
  }

  return samples > 0 ? Number((jitterSum / samples).toFixed(3)) : 0;
};

const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;

export const calculateTrialMetrics = (
  rawUserStrokes: Point[][],
  hiddenSegment: Point[],
  durationMs: number
): TrialMetrics => {
  const userStrokes = rawUserStrokes.filter(s => s.length > 0);
  const trueLen = getPathLength(hiddenSegment);

  if (userStrokes.length === 0 || hiddenSegment.length === 0) {
    return {
      hasDrawing: false,
      errorScore: 200,
      accuracy: 0,
      meanUserToTruePx: 0,
      meanTrueToUserPx: round1(trueLen),
      symmetricErrorPx: round1(trueLen),
      maxDeviationPx: round1(trueLen),
      coverage: 0,
      lengthRatio: 0,
      overdrawPenaltyFactor: 1,
      jitter: 0,
      userStrokeLength: 0,
      trueLength: Math.round(trueLen),
      durationMs: Math.max(0, Math.round(durationMs)),
    };
  }

  const userLen = getTotalStrokesLength(userStrokes);
  const sampledTrue = resamplePolyline(hiddenSegment, 4);
  const sampledUserPoints: Point[] = [];
  for (const stroke of userStrokes) {
    const rs = resamplePolyline(stroke, 4);
    for (const pt of rs) sampledUserPoints.push(pt);
  }

  // 1. User -> True distance (precision)
  let sumU2T = 0;
  let maxU2T = 0;
  for (const up of sampledUserPoints) {
    const d = distancePointToPolylines(up, [hiddenSegment]);
    sumU2T += d;
    if (d > maxU2T) maxU2T = d;
  }
  const meanUserToTruePx = sampledUserPoints.length > 0 ? sumU2T / sampledUserPoints.length : 0;

  // 2. True -> User distance (recall / completeness) & coverage
  let sumT2U = 0;
  let maxT2U = 0;
  let coveredCount = 0;
  for (const hp of sampledTrue) {
    const d = distancePointToPolylines(hp, userStrokes);
    sumT2U += d;
    if (d > maxT2U) maxT2U = d;
    if (d <= COVERAGE_TOLERANCE_PX) coveredCount++;
  }
  const meanTrueToUserPx = sampledTrue.length > 0 ? sumT2U / sampledTrue.length : 0;
  const coverage = sampledTrue.length > 0 ? coveredCount / sampledTrue.length : 0;

  // Use max(precision, recall) so neither tiny dots nor stray scribbles score high.
  const symmetricErrorPx = Math.max(meanUserToTruePx, meanTrueToUserPx);
  const maxDeviationPx = Math.max(maxU2T, maxT2U);

  // 3. Anti-overdrawing penalty
  const lengthRatio = trueLen > 0 ? userLen / trueLen : 1;
  const overdrawExcess = Math.max(0, lengthRatio - OVERDRAW_TOLERANCE_RATIO);
  const overdrawPenaltyFactor = 1 + overdrawExcess * OVERDRAW_PENALTY_WEIGHT;

  const weightedError = symmetricErrorPx * overdrawPenaltyFactor;
  const errorScore = Math.min(200, round1(weightedError));
  const accuracy = Math.max(0, Math.min(100, round1(100 - errorScore)));

  // 4. Motor jitter (high-frequency directional variance across resampled strokes)
  const jitter = computeJitterForStrokes(userStrokes, 7);

  return {
    hasDrawing: true,
    errorScore,
    accuracy,
    meanUserToTruePx: round1(meanUserToTruePx),
    meanTrueToUserPx: round1(meanTrueToUserPx),
    symmetricErrorPx: round1(symmetricErrorPx),
    maxDeviationPx: round1(maxDeviationPx),
    coverage: round2(coverage),
    lengthRatio: round2(lengthRatio),
    overdrawPenaltyFactor: round2(overdrawPenaltyFactor),
    jitter,
    userStrokeLength: Math.round(userLen),
    trueLength: Math.round(trueLen),
    durationMs: Math.max(0, Math.round(durationMs)),
  };
};

export const aggregateSessionMetrics = (results: TrialRecord[]): SessionAggregateMetrics => {
  const totalTrials = results.length;
  if (totalTrials === 0) {
    return {
      totalTrials: 0,
      completedTrials: 0,
      skippedTrials: 0,
      timedOutTrials: 0,
      meanAccuracy: 0,
      hitRate: 0,
      meanErrorScore: 200,
      meanErrorPx: 0,
      meanCoverage: 0,
      meanJitter: 0,
      meanTrialTimeMs: 0,
      meanOcclusionRatio: 0,
      totalErrors: 0,
      byKind: {},
    };
  }

  const skippedTrials = results.filter(r => r.skipped).length;
  const timedOutTrials = results.filter(r => r.timedOut).length;
  const drawn = results.filter(r => !r.skipped && r.hasDrawing);
  const completedTrials = drawn.length;

  const meanAccuracy = round1(results.reduce((s, r) => s + r.accuracy, 0) / totalTrials);
  const meanErrorScore = round1(results.reduce((s, r) => s + r.errorScore, 0) / totalTrials);
  const meanErrorPx =
    drawn.length > 0 ? round1(drawn.reduce((s, r) => s + r.symmetricErrorPx, 0) / drawn.length) : 0;
  const meanCoverage = round2(results.reduce((s, r) => s + r.coverage, 0) / totalTrials);
  const meanJitter =
    drawn.length > 0
      ? Number((drawn.reduce((s, r) => s + r.jitter, 0) / drawn.length).toFixed(3))
      : 0;
  const meanTrialTimeMs = Math.round(results.reduce((s, r) => s + r.durationMs, 0) / totalTrials);
  const meanOcclusionRatio = Number(
    (results.reduce((s, r) => s + r.item.occlusionRatio, 0) / totalTrials).toFixed(3)
  );
  const totalErrors = results.filter(r => r.skipped || r.errorScore > 50).length;

  const byKindAcc: Partial<Record<ItemKind, { count: number; accSum: number; errSum: number; drawnCount: number }>> = {};
  for (const r of results) {
    const kind = r.item.kind;
    if (!byKindAcc[kind]) {
      byKindAcc[kind] = { count: 0, accSum: 0, errSum: 0, drawnCount: 0 };
    }
    const bucket = byKindAcc[kind]!;
    bucket.count += 1;
    bucket.accSum += r.accuracy;
    if (!r.skipped && r.hasDrawing) {
      bucket.errSum += r.symmetricErrorPx;
      bucket.drawnCount += 1;
    }
  }

  const byKind: SessionAggregateMetrics['byKind'] = {};
  for (const [kind, b] of Object.entries(byKindAcc) as Array<
    [ItemKind, { count: number; accSum: number; errSum: number; drawnCount: number }]
  >) {
    byKind[kind] = {
      count: b.count,
      meanAccuracy: round1(b.accSum / b.count),
      meanErrorPx: b.drawnCount > 0 ? round1(b.errSum / b.drawnCount) : 0,
    };
  }

  return {
    totalTrials,
    completedTrials,
    skippedTrials,
    timedOutTrials,
    meanAccuracy,
    hitRate: Number((meanAccuracy / 100).toFixed(3)),
    meanErrorScore,
    meanErrorPx,
    meanCoverage,
    meanJitter,
    meanTrialTimeMs,
    meanOcclusionRatio,
    totalErrors,
    byKind,
  };
};
