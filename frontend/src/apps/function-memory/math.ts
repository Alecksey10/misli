export const SAMPLE_COUNT = 200;
export const CUE_FRACTION_DEFAULT = 0.35;

export type AppModeId = 'memory-draw' | 'continuation' | 'recognition';
export type DifficultyId = 'easy' | 'medium' | 'hard' | 'expert';
export type FunctionFamily =
  | 'sinusoid'
  | 'polynomial'
  | 'composite'
  | 'step_wave'
  | 'gaussian'
  | 'exp_decay';
export type DrawStyle = 'overwrite' | 'freehand' | 'control-points';
export type DistractorType =
  | 'target'
  | 'frequency'
  | 'phase'
  | 'amplitude'
  | 'shift'
  | 'mirror_y'
  | 'mirror_x'
  | 'local_warp';

export interface ControlPoint {
  x: number; // normalized 0..1
  y: number; // normalized -1..1
}

export interface Stroke {
  points: ControlPoint[];
}

export interface GeneratedFunction {
  family: FunctionFamily;
  label: string; // e.g. "Синусоида", "Полином 3-й ст." (does NOT leak coordinates)
  complexity: number; // 1..4
  samples: number[]; // length SAMPLE_COUNT, normalized y in [-1, 1] — local ONLY, never sent to server!
}

export interface RecognitionOption {
  id: number;
  samples: number[]; // local ONLY
  distractorType: DistractorType;
  label: string;
}

export interface EvaluationMetrics {
  score: number; // 0..100 integer
  hit: boolean;
  maeNorm: number; // 0..2
  rmseNorm: number; // 0..2
  maxErrorNorm: number; // 0..2
  correlation: number | null; // -1..1
  coverage: number; // 0..1
  verticalBias: number; // mean(user - target), -2..2
  amplitudeRatio: number | null; // std(user)/std(target)
}

export interface TrialResultRecord {
  trialIndex: number;
  family: FunctionFamily;
  complexity: number;
  score: number;
  hit: boolean;
  maeNorm: number;
  rmseNorm: number;
  maxErrorNorm: number;
  correlation: number | null;
  coverage: number;
  verticalBias: number;
  amplitudeRatio: number | null;
  viewTimeMs: number;
  recallTimeMs: number;
  strokeCount: number;
  clearedCount: number;
  undoCount: number;
  distractorType?: DistractorType;
}

export interface DifficultyConfig {
  id: DifficultyId;
  title: string;
  subtitle: string;
  complexity: number;
  passThreshold: number;
  rmseScale: number;
  distractorStrength: number; // lower = harder (closer distractors)
  minCoverage: number;
  badgeColor: string;
}

export const DIFFICULTY_CONFIGS: Record<DifficultyId, DifficultyConfig> = {
  easy: {
    id: 'easy',
    title: 'Лёгкий',
    subtitle: 'Плавные кривые, 1–2 перегиба',
    complexity: 1,
    passThreshold: 60,
    rmseScale: 0.56,
    distractorStrength: 1.0,
    minCoverage: 0.5,
    badgeColor: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
  },
  medium: {
    id: 'medium',
    title: 'Средний',
    subtitle: 'Умеренная сложность, 2–3 перегиба',
    complexity: 2,
    passThreshold: 65,
    rmseScale: 0.44,
    distractorStrength: 0.78,
    minCoverage: 0.55,
    badgeColor: 'text-sky-300 bg-sky-500/15 border-sky-500/30',
  },
  hard: {
    id: 'hard',
    title: 'Сложный',
    subtitle: 'Комбинации и 3–5 экстремумов',
    complexity: 3,
    passThreshold: 70,
    rmseScale: 0.35,
    distractorStrength: 0.58,
    minCoverage: 0.6,
    badgeColor: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
  },
  expert: {
    id: 'expert',
    title: 'Эксперт',
    subtitle: 'Сложные гармоники, строгая оценка',
    complexity: 4,
    passThreshold: 75,
    rmseScale: 0.28,
    distractorStrength: 0.44,
    minCoverage: 0.65,
    badgeColor: 'text-rose-300 bg-rose-500/15 border-rose-500/30',
  },
};

export const FAMILY_META: Record<
  FunctionFamily,
  { title: string; short: string; description: string }
> = {
  sinusoid: {
    title: 'Синусоида',
    short: 'sin',
    description: 'Периодические волны разной частоты и фазы',
  },
  polynomial: {
    title: 'Полином',
    short: 'xⁿ',
    description: 'Параболы, кубические и S-образные кривые',
  },
  composite: {
    title: 'Гармоники',
    short: 'Σsin',
    description: 'Сумма нескольких колебаний и биения',
  },
  step_wave: {
    title: 'Ломаная',
    short: '∧∨',
    description: 'Кусочно-линейные профили и импульсы',
  },
  gaussian: {
    title: 'Пики (Гаусс)',
    short: 'e⁻ˣ²',
    description: 'Локальные максимумы и провалы',
  },
  exp_decay: {
    title: 'Экспонента',
    short: 'e⁻ˣ',
    description: 'Затухающие волны, сигмоиды и всплески',
  },
};

export const DISTRACTOR_LABELS: Record<DistractorType, string> = {
  target: 'Точный оригинал',
  frequency: 'Искажена частота',
  phase: 'Сдвиг по оси X',
  amplitude: 'Искажена амплитуда',
  shift: 'Сдвиг по оси Y',
  mirror_y: 'Отражение по Y',
  mirror_x: 'Отражение по X',
  local_warp: 'Локальное искажение',
};

export const ALL_FAMILIES: FunctionFamily[] = [
  'sinusoid',
  'polynomial',
  'composite',
  'step_wave',
  'gaussian',
  'exp_decay',
];

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function randInt(min: number, max: number): number {
  return Math.floor(rand(min, max + 1));
}

function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function round(v: number, digits = 3): number {
  const m = 10 ** digits;
  return Math.round(v * m) / m;
}

function normalizeSamples(raw: number[], targetAmp = 0.78, keepCenter = false): number[] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of raw) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = max - min;
  if (span < 1e-6) {
    return raw.map(() => 0);
  }
  const mid = (max + min) * 0.5;
  if (keepCenter) {
    const absMax = Math.max(Math.abs(min), Math.abs(max));
    const scale = targetAmp / (absMax || 1);
    return raw.map((v) => clamp(v * scale, -0.92, 0.92));
  }
  const scale = (targetAmp * 2) / span;
  const maxOffset = Math.max(0, 0.86 - targetAmp);
  const offset = rand(-maxOffset * 0.6, maxOffset * 0.6);
  return raw.map((v) => clamp((v - mid) * scale + offset, -0.92, 0.92));
}

function evalDomain(fn: (t: number) => number): number[] {
  const arr = new Array<number>(SAMPLE_COUNT);
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    arr[i] = fn(i / (SAMPLE_COUNT - 1));
  }
  return arr;
}

function genSinusoid(diff: DifficultyId): GeneratedFunction {
  const cyclesRange: Record<DifficultyId, [number, number]> = {
    easy: [0.85, 1.35],
    medium: [1.4, 2.3],
    hard: [2.2, 3.2],
    expert: [3.0, 4.2],
  };
  const [cMin, cMax] = cyclesRange[diff];
  const cycles = rand(cMin, cMax);
  const phase = rand(0, Math.PI * 2);
  const amp = rand(0.58, 0.82);
  const sign = Math.random() < 0.5 ? 1 : -1;
  const raw = evalDomain((t) => sign * Math.sin(t * cycles * Math.PI * 2 + phase));
  const samples = normalizeSamples(raw, amp);
  return {
    family: 'sinusoid',
    label: `Синусоида (~${cycles.toFixed(1)} пер.)`,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples,
  };
}

function genPolynomial(diff: DifficultyId): GeneratedFunction {
  const degreeMap: Record<DifficultyId, number> = {
    easy: 2,
    medium: 3,
    hard: 4,
    expert: 5,
  };
  const degree = degreeMap[diff];
  let raw: number[];
  if (degree === 2) {
    const h = rand(0.22, 0.78);
    const sign = Math.random() < 0.5 ? 1 : -1;
    raw = evalDomain((t) => sign * (t - h) * (t - h));
  } else {
    const roots: number[] = [];
    const step = 0.84 / degree;
    for (let i = 0; i < degree; i++) {
      roots.push(0.08 + step * (i + 0.5) + rand(-step * 0.28, step * 0.28));
    }
    const sign = Math.random() < 0.5 ? 1 : -1;
    raw = evalDomain((t) => {
      let val = sign;
      for (const r of roots) val *= t - r;
      return val;
    });
  }
  const amp = rand(0.68, 0.84);
  return {
    family: 'polynomial',
    label: `Полином ${degree}-й степени`,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples: normalizeSamples(raw, amp),
  };
}

function genComposite(diff: DifficultyId): GeneratedFunction {
  const terms: Array<{ freq: number; amp: number; phase: number }> = [];
  if (diff === 'easy') {
    terms.push({ freq: rand(0.9, 1.3), amp: 1.0, phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(1.8, 2.6), amp: rand(0.32, 0.48), phase: rand(0, Math.PI * 2) });
  } else if (diff === 'medium') {
    terms.push({ freq: rand(1.0, 1.6), amp: 1.0, phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(2.3, 3.6), amp: rand(0.45, 0.72), phase: rand(0, Math.PI * 2) });
  } else if (diff === 'hard') {
    terms.push({ freq: rand(1.0, 1.7), amp: 1.0, phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(2.4, 3.8), amp: rand(0.55, 0.8), phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(4.0, 5.5), amp: rand(0.28, 0.45), phase: rand(0, Math.PI * 2) });
  } else {
    terms.push({ freq: rand(1.2, 2.0), amp: 1.0, phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(2.7, 4.3), amp: rand(0.65, 0.9), phase: rand(0, Math.PI * 2) });
    terms.push({ freq: rand(4.8, 6.8), amp: rand(0.35, 0.55), phase: rand(0, Math.PI * 2) });
  }

  const raw = evalDomain((t) => {
    let sum = 0;
    for (const term of terms) {
      sum += term.amp * Math.sin(t * term.freq * Math.PI * 2 + term.phase);
    }
    return sum;
  });

  return {
    family: 'composite',
    label: `Гармоника (${terms.length} сост.)`,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples: normalizeSamples(raw, rand(0.7, 0.85)),
  };
}

function genStepWave(diff: DifficultyId): GeneratedFunction {
  const segMap: Record<DifficultyId, [number, number]> = {
    easy: [3, 4],
    medium: [4, 5],
    hard: [6, 7],
    expert: [7, 9],
  };
  const [sMin, sMax] = segMap[diff];
  const segments = randInt(sMin, sMax);
  const xs: number[] = [0];
  for (let i = 1; i < segments; i++) {
    const base = i / segments;
    xs.push(base + rand(-0.22 / segments, 0.22 / segments));
  }
  xs.push(1);

  const ys: number[] = [];
  let dir = Math.random() < 0.5 ? 1 : -1;
  let prev = rand(-0.55, 0.55);
  ys.push(prev);
  for (let i = 1; i <= segments; i++) {
    const delta = rand(0.45, 1.1) * dir;
    let next = clamp(prev + delta, -0.9, 0.9);
    if (Math.abs(next - prev) < 0.35) {
      next = clamp(prev - delta, -0.9, 0.9);
    }
    ys.push(next);
    prev = next;
    dir *= Math.random() < 0.78 ? -1 : 1;
  }

  const raw = evalDomain((t) => {
    for (let i = 0; i < segments; i++) {
      if (t >= xs[i] && t <= xs[i + 1]) {
        const local = (t - xs[i]) / Math.max(1e-6, xs[i + 1] - xs[i]);
        return ys[i] + (ys[i + 1] - ys[i]) * local;
      }
    }
    return ys[segments];
  });

  return {
    family: 'step_wave',
    label: `Ломаная (${segments} отр.)`,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples: normalizeSamples(raw, rand(0.68, 0.84)),
  };
}

function genGaussian(diff: DifficultyId): GeneratedFunction {
  const peakMap: Record<DifficultyId, [number, number]> = {
    easy: [1, 1],
    medium: [2, 2],
    hard: [2, 3],
    expert: [3, 4],
  };
  const [pMin, pMax] = peakMap[diff];
  const peakCount = randInt(pMin, pMax);
  const peaks: Array<{ mu: number; sigma: number; amp: number }> = [];
  const step = 0.78 / peakCount;

  for (let i = 0; i < peakCount; i++) {
    const mu = 0.11 + step * (i + 0.5) + rand(-step * 0.25, step * 0.25);
    const sigma =
      peakCount === 1 ? rand(0.11, 0.19) : rand(0.055, Math.min(0.12, step * 0.48));
    const sign = peakCount === 1 ? (Math.random() < 0.5 ? 1 : -1) : i % 2 === 0 ? 1 : -1;
    const flipped = Math.random() < 0.3 ? -sign : sign;
    peaks.push({ mu, sigma, amp: flipped * rand(0.65, 1.0) });
  }

  const raw = evalDomain((t) => {
    let val = 0;
    for (const p of peaks) {
      const z = (t - p.mu) / p.sigma;
      val += p.amp * Math.exp(-0.5 * z * z);
    }
    return val;
  });

  return {
    family: 'gaussian',
    label: `Гауссиана (${peakCount} пик.)`,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples: normalizeSamples(raw, rand(0.68, 0.84)),
  };
}

function genExpDecay(diff: DifficultyId): GeneratedFunction {
  const reverse = Math.random() < 0.5;
  const sign = Math.random() < 0.5 ? 1 : -1;
  let label = 'Экспонента';
  let raw: number[];

  if (diff === 'easy') {
    if (Math.random() < 0.5) {
      const k = rand(7, 13);
      const mid = rand(0.32, 0.68);
      raw = evalDomain((t) => sign / (1 + Math.exp(-k * (t - mid))));
      label = 'Сигмоида';
    } else {
      const rate = rand(2.5, 4.8);
      raw = evalDomain((t) => {
        const u = reverse ? 1 - t : t;
        return sign * Math.exp(-rate * u);
      });
      label = 'Экспонента';
    }
  } else {
    const wavesMap: Record<DifficultyId, [number, number]> = {
      easy: [1, 1.5],
      medium: [1.6, 2.5],
      hard: [2.4, 3.6],
      expert: [3.4, 5.0],
    };
    const [wMin, wMax] = wavesMap[diff];
    const waves = rand(wMin, wMax);
    const decay = rand(2.1, 3.8);
    const phase = rand(0, Math.PI * 2);
    const chirp = diff === 'expert' ? rand(0.4, 1.3) : 0;

    raw = evalDomain((t) => {
      const u = reverse ? 1 - t : t;
      return sign * Math.exp(-decay * u) * Math.sin(u * (waves + chirp * u) * Math.PI * 2 + phase);
    });
    label = reverse ? 'Нарастающее колебание' : 'Затухающее колебание';
  }

  return {
    family: 'exp_decay',
    label,
    complexity: DIFFICULTY_CONFIGS[diff].complexity,
    samples: normalizeSamples(raw, rand(0.7, 0.85)),
  };
}

export function generateFunction(
  families: FunctionFamily[],
  difficulty: DifficultyId
): GeneratedFunction {
  const pool = families.length > 0 ? families : ALL_FAMILIES;
  const family = pick(pool);
  switch (family) {
    case 'sinusoid':
      return genSinusoid(difficulty);
    case 'polynomial':
      return genPolynomial(difficulty);
    case 'composite':
      return genComposite(difficulty);
    case 'step_wave':
      return genStepWave(difficulty);
    case 'gaussian':
      return genGaussian(difficulty);
    case 'exp_decay':
      return genExpDecay(difficulty);
  }
}

function sampleAt(samples: number[], t: number): number {
  const x = clamp(t, 0, 1) * (samples.length - 1);
  const i0 = Math.floor(x);
  const i1 = Math.min(samples.length - 1, i0 + 1);
  const frac = x - i0;
  return samples[i0] + (samples[i1] - samples[i0]) * frac;
}

function curveRmse(a: number[], b: number[]): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / Math.max(1, n));
}

function makeDistractor(
  base: number[],
  type: DistractorType,
  strength: number
): number[] {
  const n = base.length;
  const out = new Array<number>(n);

  switch (type) {
    case 'frequency': {
      const factor = Math.random() < 0.5 ? 1 + 0.34 * strength : 1 - 0.28 * strength;
      const anchor = 0.5;
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const src = anchor + (t - anchor) * factor;
        out[i] = sampleAt(base, src);
      }
      return out;
    }
    case 'phase': {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const shift = dir * (0.14 + 0.08 * strength);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        let src = t + shift;
        if (src < 0) src = -src;
        if (src > 1) src = 2 - src;
        out[i] = sampleAt(base, src);
      }
      return out;
    }
    case 'amplitude': {
      const scale = Math.random() < 0.5 ? 1 - 0.38 * strength : 1 + 0.38 * strength;
      let mean = 0;
      for (const v of base) mean += v;
      mean /= n;
      for (let i = 0; i < n; i++) {
        out[i] = clamp(mean + (base[i] - mean) * scale, -0.95, 0.95);
      }
      return out;
    }
    case 'shift': {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const delta = dir * (0.22 + 0.16 * strength);
      for (let i = 0; i < n; i++) {
        out[i] = clamp(base[i] + delta, -0.95, 0.95);
      }
      return out;
    }
    case 'mirror_y': {
      for (let i = 0; i < n; i++) out[i] = -base[i];
      return out;
    }
    case 'mirror_x': {
      for (let i = 0; i < n; i++) out[i] = base[n - 1 - i];
      return out;
    }
    case 'local_warp': {
      const mu = rand(0.2, 0.8);
      const sigma = rand(0.08, 0.14);
      const dir = Math.random() < 0.5 ? 1 : -1;
      const amp = dir * (0.48 + 0.25 * strength);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const z = (t - mu) / sigma;
        out[i] = clamp(base[i] + amp * Math.exp(-0.5 * z * z), -0.95, 0.95);
      }
      return out;
    }
    default:
      return [...base];
  }
}

export function generateRecognitionOptions(
  target: GeneratedFunction,
  difficulty: DifficultyId
): RecognitionOption[] {
  const strength = DIFFICULTY_CONFIGS[difficulty].distractorStrength;
  const candidateTypes: DistractorType[] = [
    'phase',
    'frequency',
    'amplitude',
    'shift',
    'mirror_x',
    'mirror_y',
    'local_warp',
  ];

  for (let i = candidateTypes.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidateTypes[i], candidateTypes[j]] = [candidateTypes[j], candidateTypes[i]];
  }

  const minDist = 0.14 + 0.11 * strength;
  const selected: RecognitionOption[] = [
    {
      id: 0,
      samples: [...target.samples],
      distractorType: 'target',
      label: DISTRACTOR_LABELS.target,
    },
  ];

  for (const type of candidateTypes) {
    if (selected.length >= 4) break;
    const dSamples = makeDistractor(target.samples, type, strength);
    const farEnough = selected.every((opt) => curveRmse(opt.samples, dSamples) >= minDist);
    if (farEnough) {
      selected.push({
        id: selected.length,
        samples: dSamples,
        distractorType: type,
        label: DISTRACTOR_LABELS[type],
      });
    }
  }

  let attempts = 0;
  while (selected.length < 4 && attempts < 12) {
    attempts++;
    const type: DistractorType = attempts % 2 === 0 ? 'local_warp' : 'shift';
    const dSamples = makeDistractor(target.samples, type, Math.max(0.9, strength + attempts * 0.08));
    if (selected.every((opt) => curveRmse(opt.samples, dSamples) >= 0.12)) {
      selected.push({
        id: selected.length,
        samples: dSamples,
        distractorType: type,
        label: DISTRACTOR_LABELS[type],
      });
    }
  }

  for (let i = selected.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [selected[i], selected[j]] = [selected[j], selected[i]];
  }
  return selected.map((o, idx) => ({ ...o, id: idx }));
}

export function writeSegmentToSamples(
  target: Array<number | null>,
  p0: ControlPoint,
  p1: ControlPoint,
  minIdx = 0,
  maxIdx = SAMPLE_COUNT - 1
): void {
  const x0 = clamp(p0.x, 0, 1) * (SAMPLE_COUNT - 1);
  const x1 = clamp(p1.x, 0, 1) * (SAMPLE_COUNT - 1);
  const y0 = clamp(p0.y, -1, 1);
  const y1 = clamp(p1.y, -1, 1);

  const iStart = Math.max(minIdx, Math.floor(Math.min(x0, x1)));
  const iEnd = Math.min(maxIdx, Math.ceil(Math.max(x0, x1)));
  const dx = x1 - x0;

  if (Math.abs(dx) < 1e-4) {
    const idx = Math.round(x1);
    if (idx >= minIdx && idx <= maxIdx) {
      target[idx] = y1;
    }
    return;
  }

  for (let i = iStart; i <= iEnd; i++) {
    const t = clamp((i - x0) / dx, 0, 1);
    target[i] = y0 + (y1 - y0) * t;
  }
}

export function strokesToSamples(
  strokes: Stroke[],
  minIdx = 0,
  maxIdx = SAMPLE_COUNT - 1
): Array<number | null> {
  const out = new Array<number | null>(SAMPLE_COUNT).fill(null);
  for (const stroke of strokes) {
    if (stroke.points.length === 1) {
      writeSegmentToSamples(out, stroke.points[0], stroke.points[0], minIdx, maxIdx);
      continue;
    }
    for (let i = 1; i < stroke.points.length; i++) {
      writeSegmentToSamples(out, stroke.points[i - 1], stroke.points[i], minIdx, maxIdx);
    }
  }
  return out;
}

export function controlPointsToSamples(
  points: ControlPoint[],
  minIdx = 0,
  maxIdx = SAMPLE_COUNT - 1
): Array<number | null> {
  const out = new Array<number | null>(SAMPLE_COUNT).fill(null);
  if (points.length === 0) return out;
  const sorted = [...points].sort((a, b) => a.x - b.x);
  if (sorted.length === 1) {
    const idx = Math.round(clamp(sorted[0].x, 0, 1) * (SAMPLE_COUNT - 1));
    if (idx >= minIdx && idx <= maxIdx) out[idx] = clamp(sorted[0].y, -1, 1);
    return out;
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const p1 = sorted[i];
    const p2 = sorted[i + 1];
    const p0 = i > 0 ? sorted[i - 1] : { x: p1.x - (p2.x - p1.x), y: p1.y - (p2.y - p1.y) };
    const p3 =
      i + 2 < sorted.length
        ? sorted[i + 2]
        : { x: p2.x + (p2.x - p1.x), y: p2.y + (p2.y - p1.y) };

    const i0 = Math.max(minIdx, Math.floor(clamp(p1.x, 0, 1) * (SAMPLE_COUNT - 1)));
    const i1 = Math.min(maxIdx, Math.ceil(clamp(p2.x, 0, 1) * (SAMPLE_COUNT - 1)));
    const span = Math.max(1e-5, p2.x - p1.x);

    for (let idx = i0; idx <= i1; idx++) {
      const x = idx / (SAMPLE_COUNT - 1);
      const t = clamp((x - p1.x) / span, 0, 1);
      const t2 = t * t;
      const t3 = t2 * t;

      const m1 = 0.5 * (p2.y - p0.y);
      const m2 = 0.5 * (p3.y - p1.y);
      const y =
        (2 * t3 - 3 * t2 + 1) * p1.y +
        (t3 - 2 * t2 + t) * m1 +
        (-2 * t3 + 3 * t2) * p2.y +
        (t3 - t2) * m2;
      out[idx] = clamp(y, -1, 1);
    }
  }
  return out;
}

export function countCoveredSamples(
  samples: Array<number | null>,
  evalStartIdx = 0,
  evalEndIdx = SAMPLE_COUNT - 1
): number {
  let count = 0;
  for (let i = evalStartIdx; i <= evalEndIdx; i++) {
    if (samples[i] !== null) count++;
  }
  return count;
}

export function evaluateDrawing(
  target: number[],
  user: Array<number | null>,
  difficulty: DifficultyId,
  evalStartIdx = 0,
  evalEndIdx = SAMPLE_COUNT - 1
): EvaluationMetrics {
  const cfg = DIFFICULTY_CONFIGS[difficulty];
  const totalEval = Math.max(1, evalEndIdx - evalStartIdx + 1);

  const xs: number[] = [];
  const ys: number[] = [];
  let absSum = 0;
  let sqSum = 0;
  let maxErr = 0;
  let biasSum = 0;

  for (let i = evalStartIdx; i <= evalEndIdx; i++) {
    const u = user[i];
    if (u === null || u === undefined) continue;
    const t = target[i];
    const diff = u - t;
    const abs = Math.abs(diff);
    xs.push(t);
    ys.push(u);
    absSum += abs;
    sqSum += diff * diff;
    if (abs > maxErr) maxErr = abs;
    biasSum += diff;
  }

  const covered = xs.length;
  const coverage = covered / totalEval;
  if (covered === 0) {
    return {
      score: 0,
      hit: false,
      maeNorm: 2,
      rmseNorm: 2,
      maxErrorNorm: 2,
      correlation: null,
      coverage: 0,
      verticalBias: 0,
      amplitudeRatio: null,
    };
  }

  const maeNorm = absSum / covered;
  const rmseNorm = Math.sqrt(sqSum / covered);
  const verticalBias = biasSum / covered;

  let meanT = 0;
  let meanU = 0;
  for (let i = 0; i < covered; i++) {
    meanT += xs[i];
    meanU += ys[i];
  }
  meanT /= covered;
  meanU /= covered;

  let varT = 0;
  let varU = 0;
  let cov = 0;
  for (let i = 0; i < covered; i++) {
    const dt = xs[i] - meanT;
    const du = ys[i] - meanU;
    varT += dt * dt;
    varU += du * du;
    cov += dt * du;
  }

  const stdT = Math.sqrt(varT / covered);
  const stdU = Math.sqrt(varU / covered);
  const correlation =
    stdT > 0.02 && stdU > 0.02 ? clamp(cov / Math.sqrt(varT * varU), -1, 1) : null;
  const amplitudeRatio = stdT > 0.02 ? stdU / stdT : null;

  const proximity = Math.exp(-Math.pow(rmseNorm / (cfg.rmseScale * 0.65), 1.35));
  const shapeTerm = correlation !== null ? clamp((correlation + 0.15) / 1.15, 0, 1) : proximity;
  const rawCombined = 0.72 * proximity + 0.28 * shapeTerm;
  const coverageFactor = Math.pow(clamp(coverage, 0, 1), 1.25);
  const score = clamp(Math.round(rawCombined * coverageFactor * 100), 0, 100);
  const hit = score >= cfg.passThreshold && coverage >= cfg.minCoverage;

  return {
    score,
    hit,
    maeNorm: round(maeNorm, 3),
    rmseNorm: round(rmseNorm, 3),
    maxErrorNorm: round(maxErr, 3),
    correlation: correlation !== null ? round(correlation, 3) : null,
    coverage: round(coverage, 3),
    verticalBias: round(verticalBias, 3),
    amplitudeRatio: amplitudeRatio !== null ? round(amplitudeRatio, 3) : null,
  };
}
