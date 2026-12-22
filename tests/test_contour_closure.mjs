import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  GRAPH_KINDS,
  MAX_OCCLUSION_RATIO,
  SHAPE_KINDS,
  createSeededRng,
  generateGraphItem,
  generateShapeItem,
  generateTestItems,
} from '../frontend/src/apps/contour-closure/generator.ts';
import {
  aggregateSessionMetrics,
  calculateTrialMetrics,
  getPathLength,
  pointToSegmentDistance,
} from '../frontend/src/apps/contour-closure/math.ts';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('generator produces all 6 shape kinds and all 3 graph kinds without early repeats', () => {
  const rng = createSeededRng(42);

  const shapes = generateTestItems(SHAPE_KINDS.length, 'symmetric-shapes', rng);
  const shapeKindsSeen = new Set(shapes.map(s => s.kind));
  assert.deepEqual([...shapeKindsSeen].sort(), [...SHAPE_KINDS].sort());
  assert.ok(shapes.every(s => s.type === 'shape' && s.isClosed === true));

  const graphs = generateTestItems(GRAPH_KINDS.length, 'function-graphs', rng);
  const graphKindsSeen = new Set(graphs.map(g => g.kind));
  assert.deepEqual([...graphKindsSeen].sort(), [...GRAPH_KINDS].sort());
  assert.ok(graphs.every(g => g.type === 'graph' && g.isClosed === false && Boolean(g.graphMeta)));

  const mixed = generateTestItems(12, 'standard', createSeededRng(7));
  assert.equal(mixed.filter(i => i.type === 'shape').length, 6);
  assert.equal(mixed.filter(i => i.type === 'graph').length, 6);
  assert.deepEqual(
    [...new Set(mixed.filter(i => i.type === 'shape').map(i => i.kind))].sort(),
    [...SHAPE_KINDS].sort()
  );
  assert.deepEqual(
    [...new Set(mixed.filter(i => i.type === 'graph').map(i => i.kind))].sort(),
    [...GRAPH_KINDS].sort()
  );
});

test('all generated shapes & graphs obey <= 40% floating occlusion, bounds, and continuity invariants', () => {
  const rng = createSeededRng(1337);

  for (let trial = 0; trial < 30; trial++) {
    for (const kind of SHAPE_KINDS) {
      const item = generateShapeItem(trial, kind, rng);
      const hiddenLen = getPathLength(item.hiddenSegment);
      const visibleLen = item.visibleSegments.reduce((s, seg) => s + getPathLength(seg), 0);
      const fullLen = getPathLength(item.fullPath);

      assert.ok(item.occlusionRatio > 0 && item.occlusionRatio <= MAX_OCCLUSION_RATIO,
        `${kind} occlusionRatio ${item.occlusionRatio} must be in (0, 0.40]`);
      assert.ok(hiddenLen / fullLen <= MAX_OCCLUSION_RATIO + 1e-6,
        `${kind} hiddenLen/fullLen exceeded 0.40: ${hiddenLen / fullLen}`);
      assert.ok(Math.abs(hiddenLen + visibleLen - fullLen) < 1.5,
        `${kind} arc length conservation failed: ${hiddenLen} + ${visibleLen} vs ${fullLen}`);

      // Closed shape leaves 1 continuous visible contour connected at anchors
      assert.equal(item.visibleSegments.length, 1);
      const vis = item.visibleSegments[0];
      assert.ok(dist(item.anchors[0], item.hiddenSegment[0]) < 1e-3);
      assert.ok(dist(item.anchors[1], item.hiddenSegment[item.hiddenSegment.length - 1]) < 1e-3);
      assert.ok(dist(vis[0], item.anchors[1]) < 1e-2);
      assert.ok(dist(vis[vis.length - 1], item.anchors[0]) < 1e-2);

      // Inside canvas bounds
      for (const p of item.fullPath) {
        assert.ok(p.x >= 0 && p.x <= CANVAS_WIDTH, `${kind} x out of bounds: ${p.x}`);
        assert.ok(p.y >= 0 && p.y <= CANVAS_HEIGHT, `${kind} y out of bounds: ${p.y}`);
      }
    }

    for (const kind of GRAPH_KINDS) {
      const item = generateGraphItem(trial, kind, rng);
      const hiddenLen = getPathLength(item.hiddenSegment);
      const visibleLen = item.visibleSegments.reduce((s, seg) => s + getPathLength(seg), 0);
      const fullLen = getPathLength(item.fullPath);

      assert.ok(item.occlusionRatio > 0 && item.occlusionRatio <= MAX_OCCLUSION_RATIO,
        `${kind} occlusionRatio ${item.occlusionRatio} must be in (0, 0.40]`);
      assert.ok(hiddenLen / fullLen <= MAX_OCCLUSION_RATIO + 1e-6,
        `${kind} hiddenLen/fullLen exceeded 0.40: ${hiddenLen / fullLen}`);
      assert.ok(Math.abs(hiddenLen + visibleLen - fullLen) < 1.5,
        `${kind} arc length conservation failed: ${hiddenLen} + ${visibleLen} vs ${fullLen}`);

      // Open graph floating interior gap leaves 2 flanking anchor segments
      assert.equal(item.visibleSegments.length, 2);
      const [left, right] = item.visibleSegments;
      assert.ok(getPathLength(left) > fullLen * 0.1, `${kind} left anchor too small`);
      assert.ok(getPathLength(right) > fullLen * 0.1, `${kind} right anchor too small`);
      assert.ok(dist(left[left.length - 1], item.anchors[0]) < 1e-2);
      assert.ok(dist(right[0], item.anchors[1]) < 1e-2);
      assert.ok(item.details && item.details.length > 0);

      for (const p of item.fullPath) {
        assert.ok(p.x >= 0 && p.x <= CANVAS_WIDTH, `${kind} x out of bounds: ${p.x}`);
        assert.ok(p.y >= 0 && p.y <= CANVAS_HEIGHT, `${kind} y out of bounds: ${p.y}`);
      }
    }
  }
});

test('requested occlusion ratio > 0.40 is strictly clamped to <= 0.40', () => {
  const rng = createSeededRng(99);
  const shape = generateShapeItem(0, 'star', rng, 0.85);
  const graph = generateGraphItem(0, 'polynomial', rng, 0.75);
  assert.ok(shape.occlusionRatio <= MAX_OCCLUSION_RATIO + 1e-6);
  assert.ok(graph.occlusionRatio <= MAX_OCCLUSION_RATIO + 1e-6);
});

test('floating occlusion position genuinely varies across trials', () => {
  const rng = createSeededRng(2026);
  const shapeAnchorsX = [];
  const graphAnchorsX = [];
  for (let i = 0; i < 20; i++) {
    shapeAnchorsX.push(generateShapeItem(i, 'circle', rng).anchors[0].x);
    graphAnchorsX.push(generateGraphItem(i, 'sin', rng).anchors[0].x);
  }
  const span = arr => Math.max(...arr) - Math.min(...arr);
  assert.ok(span(shapeAnchorsX) > 150, `Shape gap did not float enough: span=${span(shapeAnchorsX)}`);
  assert.ok(span(graphAnchorsX) > 120, `Graph gap did not float enough: span=${span(graphAnchorsX)}`);
});

test('pointToSegmentDistance and calculateTrialMetrics evaluate accuracy, dot exploit, overdrawing, multi-stroke, and jitter', () => {
  assert.equal(pointToSegmentDistance({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 3);
  assert.equal(pointToSegmentDistance({ x: -4, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 4);

  const item = generateGraphItem(0, 'sin', createSeededRng(123));
  const trueSeg = item.hiddenSegment;

  // 1. Exact stroke
  const exact = calculateTrialMetrics([trueSeg], trueSeg, 1500);
  assert.equal(exact.hasDrawing, true);
  assert.equal(exact.accuracy, 100);
  assert.equal(exact.symmetricErrorPx, 0);
  assert.equal(exact.coverage, 1);
  assert.equal(exact.overdrawPenaltyFactor, 1);

  // 2. Empty stroke
  const empty = calculateTrialMetrics([], trueSeg, 800);
  assert.equal(empty.hasDrawing, false);
  assert.equal(empty.accuracy, 0);
  assert.equal(empty.errorScore, 200);
  assert.equal(empty.coverage, 0);

  // 3. Single dot on start anchor must NOT get high accuracy
  const dot = calculateTrialMetrics([[trueSeg[0]]], trueSeg, 600);
  assert.ok(dot.accuracy < 20, `Single dot exploit returned accuracy=${dot.accuracy}`);
  assert.ok(dot.coverage < 0.2, `Single dot coverage too high: ${dot.coverage}`);

  // 4. Split multi-stroke matching true curve should score high with no jump penalty
  const mid = Math.floor(trueSeg.length / 2);
  const split = calculateTrialMetrics([trueSeg.slice(0, mid + 1), trueSeg.slice(mid)], trueSeg, 2000);
  assert.ok(split.accuracy > 98, `Split multi-stroke accuracy too low: ${split.accuracy}`);
  assert.ok(Math.abs(split.lengthRatio - 1) < 0.05);

  // 5. Overdrawing (multiple overlapping passes with realistic offset) triggers heavy penalty
  const shifted = trueSeg.map(p => ({ x: p.x, y: p.y + 8 }));
  const singleShifted = calculateTrialMetrics([shifted], trueSeg, 1500);
  const overdrawn = [...shifted, ...[...shifted].reverse(), ...shifted];
  const over = calculateTrialMetrics([overdrawn], trueSeg, 3000);
  assert.ok(over.overdrawPenaltyFactor > 5, `Expected strong overdraw penalty, got ${over.overdrawPenaltyFactor}`);
  assert.ok(over.errorScore > singleShifted.errorScore * 5,
    `Overdrawing error (${over.errorScore}) should be strongly amplified vs single stroke (${singleShifted.errorScore})`);
  assert.ok(over.accuracy < singleShifted.accuracy - 20,
    `Overdrawing (${over.accuracy}) should be sharply lower than single stroke (${singleShifted.accuracy})`);

  // 6. Smooth line vs shaky zigzag jitter
  const smoothLine = Array.from({ length: 40 }, (_, i) => ({ x: 100 + i * 5, y: 200 }));
  const shakyLine = Array.from({ length: 40 }, (_, i) => ({
    x: 100 + i * 5,
    y: 200 + (i % 2 === 0 ? 10 : -10),
  }));
  const smoothM = calculateTrialMetrics([smoothLine], smoothLine, 1000);
  const shakyM = calculateTrialMetrics([shakyLine], smoothLine, 1000);
  assert.ok(shakyM.jitter > smoothM.jitter * 5, `Expected shaky jitter (${shakyM.jitter}) >> smooth (${smoothM.jitter})`);
});

test('aggregateSessionMetrics summarizes drawn, skipped, and timed-out trials accurately', () => {
  const rng = createSeededRng(55);
  const circle = generateShapeItem(0, 'circle', rng);
  const sinItem = generateGraphItem(1, 'sin', rng);

  const exactRec = {
    trialIndex: 0,
    item: circle,
    userStrokes: [circle.hiddenSegment],
    skipped: false,
    timedOut: false,
    ...calculateTrialMetrics([circle.hiddenSegment], circle.hiddenSegment, 2000),
  };
  const skippedRec = {
    trialIndex: 1,
    item: sinItem,
    userStrokes: [],
    skipped: true,
    timedOut: false,
    ...calculateTrialMetrics([], sinItem.hiddenSegment, 500),
  };

  const agg = aggregateSessionMetrics([exactRec, skippedRec]);
  assert.equal(agg.totalTrials, 2);
  assert.equal(agg.completedTrials, 1);
  assert.equal(agg.skippedTrials, 1);
  assert.equal(agg.meanAccuracy, 50);
  assert.equal(agg.hitRate, 0.5);
  assert.equal(agg.totalErrors, 1);
  assert.ok(agg.meanOcclusionRatio > 0 && agg.meanOcclusionRatio <= MAX_OCCLUSION_RATIO);
  assert.equal(agg.byKind.circle.meanAccuracy, 100);
  assert.equal(agg.byKind.sin.meanAccuracy, 0);

  const emptyAgg = aggregateSessionMetrics([]);
  assert.equal(emptyAgg.totalTrials, 0);
  assert.equal(emptyAgg.meanAccuracy, 0);
});
