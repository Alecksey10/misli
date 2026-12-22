import type { Point } from './generator';

export const calculateTrialMetrics = (
  userStroke: Point[],
  hiddenSegment: Point[],
  fullPath: Point[],
  durationMs: number
) => {
  if (userStroke.length === 0) {
    return {
      errorScore: 100,
      accuracy: 0,
      jitter: 0,
      userStrokeLength: 0,
      trueLength: getPathLength(hiddenSegment),
      durationMs,
    };
  }

  // 1. Calculate path lengths
  const userLen = getPathLength(userStroke);
  const trueLen = getPathLength(hiddenSegment);

  // 2. Mean distance from user points to hidden segment points
  let totalDist = 0;
  for (const up of userStroke) {
    let minDist = Infinity;
    for (const hp of hiddenSegment) {
      const d = Math.hypot(up.x - hp.x, up.y - hp.y);
      if (d < minDist) minDist = d;
    }
    totalDist += minDist;
  }
  const meanDist = totalDist / userStroke.length;

  // 3. Over-drawing penalty (heavy penalty if user draws much more than needed)
  const lengthRatio = trueLen > 0 ? userLen / trueLen : 1;
  const overdrawExcess = Math.max(0, lengthRatio - 1.2); // allow 20% tolerance
  const penaltyFactor = 1 + overdrawExcess * 3.5; // heavy penalty weight

  const errorScore = Math.min(200, Math.round(meanDist * penaltyFactor));
  const accuracy = Math.max(0, Number((100 - errorScore).toFixed(1)));

  // 4. Jitter calculation (RMS of high-frequency normal variation / consecutive angle changes)
  let jitterSum = 0;
  for (let i = 2; i < userStroke.length; i++) {
    const p0 = userStroke[i - 2];
    const p1 = userStroke[i - 1];
    const p2 = userStroke[i];
    // Angle change between consecutive segments
    const v1x = p1.x - p0.x;
    const v1y = p1.y - p0.y;
    const v2x = p2.x - p1.x;
    const v2y = p2.y - p1.y;
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    const lenProduct = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (lenProduct > 0) {
      jitterSum += cross / lenProduct;
    }
  }
  const jitter = userStroke.length > 2 ? Number((jitterSum / (userStroke.length - 2)).toFixed(3)) : 0;

  return {
    errorScore,
    accuracy,
    jitter,
    userStrokeLength: Math.round(userLen),
    trueLength: Math.round(trueLen),
    durationMs,
  };
};

const getPathLength = (points: Point[]): number => {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
};
