// Stroke geometry: resampling, smoothing, normalisation, velocity.
//
// Points are StrokePoints in glyph space (see types.ts): y = 0 is the
// x-height line, y = 1 the baseline. Functions take a point array —
// `stroke.points` — and most also accept a whole Stroke. Extra
// channels (pressure, t) are preserved, and interpolated wherever a
// function invents a point, so timing and pressure survive geometry.

import type { GlyphVariant, Stroke, StrokePoint } from './types.js';

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface SmoothOptions {
  /** 'chaikin' cuts corners; 'one-euro' filters jitter over time. */
  method?: 'chaikin' | 'one-euro';
  /** Chaikin passes (default 2). Each pass roughly doubles the points. */
  iterations?: number;
  /** One-euro: cutoff (Hz) at rest. Lower is smoother, laggier. */
  minCutoff?: number;
  /** One-euro: how fast the cutoff rises with speed. */
  beta?: number;
  /** One-euro: cutoff (Hz) for the speed estimate itself. */
  derivativeCutoff?: number;
  /** One-euro: sample interval in ms when points carry no t. */
  dt?: number;
}

export interface NormalizeOptions {
  /** Character this glyph is a variant of. */
  char?: string;
  /** Stable name for this sample, carried onto the variant. */
  id?: string;
  /**
   * Guided normalisation: the y of the x-height line and the baseline
   * in capture coordinates. Keeps ascenders taller than x-height
   * letters and descenders below the line, which a bounding box
   * cannot tell apart.
   */
  top?: number;
  baseline?: number;
  /** Set when the strokes are already in glyph space; only re-origins x. */
  normalized?: boolean;
}

export interface VelocitySample {
  index: number;
  /** Arc length from the start of the stroke, in glyph units. */
  distance: number;
  /** Milliseconds from the first point, when the stroke was timed. */
  t?: number;
  /** Velocity vector. Units per second if timed, else per sample. */
  vx: number;
  vy: number;
  /** Speed: |v|. Units per second if timed, else per sample. */
  speed: number;
}

const MIN_WIDTH = 0.16;
const SIDE_BEARING = 0.03;

function finite(p: StrokePoint): boolean {
  return Number.isFinite(p?.x) && Number.isFinite(p?.y);
}

/** Accept a Stroke or its points, whichever the caller has in hand. */
export function pointsOf(stroke: Stroke | StrokePoint[]): StrokePoint[] {
  return (Array.isArray(stroke) ? stroke : (stroke?.points ?? [])).filter(finite);
}

/** Linear interpolation between two points, extra channels included. */
export function lerpPoint(a: StrokePoint, b: StrokePoint, f: number): StrokePoint {
  const out: StrokePoint = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  for (const key of ['pressure', 't', 'w'] as const) {
    const av = a[key];
    const bv = b[key];
    if (av != null && bv != null) out[key] = av + (bv - av) * f;
    else if (av != null) out[key] = av;
    else if (bv != null) out[key] = bv;
  }
  return out;
}

export function distance(a: StrokePoint, b: StrokePoint): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Total arc length of a stroke. */
export function strokeLength(stroke: Stroke | StrokePoint[]): number {
  let total = 0;
  let prev: StrokePoint | null = null;
  for (const point of pointsOf(stroke)) {
    if (prev) total += distance(prev, point);
    prev = point;
  }
  return total;
}

/** Cumulative arc length at each point; last entry is the total. */
export function cumulativeLengths(stroke: Stroke | StrokePoint[]): number[] {
  const out: number[] = [];
  let total = 0;
  let prev: StrokePoint | null = null;
  for (const point of pointsOf(stroke)) {
    if (prev) total += distance(prev, point);
    out.push(total);
    prev = point;
  }
  return out;
}

export function boundsOfStrokes(strokes: Stroke[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke.points ?? []) {
      if (!finite(p)) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Resample a stroke to points spaced `spacing` apart along its arc
 * length. The first and last points are kept exactly; interior points
 * land every `spacing` units, so the final interval may be shorter.
 * This is what makes two captures of the same letter comparable, and
 * what a renderer wants before it walks a stroke at constant speed.
 */
export function resampleStroke(stroke: Stroke | StrokePoint[], spacing: number): StrokePoint[] {
  if (!(spacing > 0)) throw new RangeError(`spacing must be > 0, got ${spacing}`);
  const pts = pointsOf(stroke);
  if (pts.length < 2) return pts.map((p) => ({ ...p }));

  const total = strokeLength(pts);
  const first = pts[0] as StrokePoint;
  if (total === 0) return [{ ...first }];

  const out: StrokePoint[] = [{ ...first }];
  let target = spacing; // arc length of the next point to emit
  let walked = 0; // arc length up to pts[i - 1]

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as StrokePoint;
    const b = pts[i] as StrokePoint;
    const seg = distance(a, b);
    if (seg === 0) continue;
    while (target <= walked + seg && target < total) {
      out.push(lerpPoint(a, b, (target - walked) / seg));
      target += spacing;
    }
    walked += seg;
  }

  const last = pts[pts.length - 1] as StrokePoint;
  const tail = out[out.length - 1] as StrokePoint;
  if (distance(tail, last) > 1e-9) out.push({ ...last });
  else out[out.length - 1] = { ...last };
  return out;
}

/**
 * Smooth a stroke without flattening the hand out of it.
 *
 * Default is Chaikin corner-cutting: each pass replaces every corner
 * with two points a quarter of the way along its edges, converging
 * on a quadratic B-spline. Endpoints stay put, so a stroke still
 * starts and ends where the pen did.
 *
 * `method: 'one-euro'` runs the 1€ filter instead — the right tool
 * for live capture, where jitter at rest should vanish but a fast
 * flick should not lag behind the pen. It needs timing: point `t`
 * in ms if present, else `dt` ms per sample (default 1000/60).
 *
 * A bare number is shorthand for Chaikin iterations.
 */
export function smoothStroke(
  stroke: Stroke | StrokePoint[],
  options: SmoothOptions | number = {},
): StrokePoint[] {
  const opts: SmoothOptions = typeof options === 'number' ? { iterations: options } : options;
  const pts = pointsOf(stroke);
  if (pts.length < 3) return pts.map((p) => ({ ...p }));
  return opts.method === 'one-euro' ? oneEuro(pts, opts) : chaikin(pts, opts.iterations ?? 2);
}

function chaikin(points: StrokePoint[], iterations: number): StrokePoint[] {
  let pts = points.map((p) => ({ ...p }));
  const passes = Math.max(0, Math.floor(iterations));
  for (let pass = 0; pass < passes; pass++) {
    const next: StrokePoint[] = [{ ...(pts[0] as StrokePoint) }];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as StrokePoint;
      const b = pts[i] as StrokePoint;
      next.push(lerpPoint(a, b, 0.25));
      next.push(lerpPoint(a, b, 0.75));
    }
    next.push({ ...(pts[pts.length - 1] as StrokePoint) });
    pts = next;
  }
  return pts;
}

function lowPassAlpha(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSeconds);
}

function oneEuro(points: StrokePoint[], opts: SmoothOptions): StrokePoint[] {
  const minCutoff = opts.minCutoff ?? 1.0;
  const beta = opts.beta ?? 0.007;
  const dCutoff = opts.derivativeCutoff ?? 1.0;
  const fallbackDt = (opts.dt ?? 1000 / 60) / 1000;

  const first = points[0] as StrokePoint;
  const out: StrokePoint[] = [{ ...first }];
  let prevRaw = first;
  let prevFiltered = first;
  let dxHat = 0;
  let dyHat = 0;

  for (let i = 1; i < points.length; i++) {
    const p = points[i] as StrokePoint;
    let dt = fallbackDt;
    if (p.t != null && prevRaw.t != null && p.t > prevRaw.t) dt = (p.t - prevRaw.t) / 1000;

    // Speed estimate, itself low-passed, drives the cutoff: slow pen,
    // heavy smoothing; fast pen, the filter gets out of the way.
    const aD = lowPassAlpha(dCutoff, dt);
    dxHat += aD * ((p.x - prevRaw.x) / dt - dxHat);
    dyHat += aD * ((p.y - prevRaw.y) / dt - dyHat);
    const speed = Math.hypot(dxHat, dyHat);

    const a = lowPassAlpha(minCutoff + beta * speed, dt);
    const filtered: StrokePoint = {
      ...p,
      x: prevFiltered.x + a * (p.x - prevFiltered.x),
      y: prevFiltered.y + a * (p.y - prevFiltered.y),
    };
    out.push(filtered);
    prevRaw = p;
    prevFiltered = filtered;
  }
  return out;
}

/**
 * Per-point velocity along a stroke, by central differences (one-sided
 * at the ends). When points carry `t`, velocities are glyph units per
 * second; otherwise they are per sample interval, which still shows
 * where the pen hurried and where it dwelled. `distance` is arc
 * length from the start, so speed can be plotted against progress.
 */
export function velocityProfile(stroke: Stroke | StrokePoint[]): VelocitySample[] {
  const pts = pointsOf(stroke);
  const cum = cumulativeLengths(pts);
  const timed = pts.length > 1 && pts.every((p) => p.t != null);

  return pts.map((p, i) => {
    const lo = pts[Math.max(0, i - 1)] as StrokePoint;
    const hi = pts[Math.min(pts.length - 1, i + 1)] as StrokePoint;
    let dt = Math.min(pts.length - 1, i + 1) - Math.max(0, i - 1);
    if (timed) dt = ((hi.t as number) - (lo.t as number)) / 1000;
    const vx = dt > 0 ? (hi.x - lo.x) / dt : 0;
    const vy = dt > 0 ? (hi.y - lo.y) / dt : 0;
    const sample: VelocitySample = {
      index: i,
      distance: cum[i] as number,
      vx,
      vy,
      speed: Math.hypot(vx, vy),
    };
    if (p.t != null) sample.t = timed ? p.t - ((pts[0] as StrokePoint).t as number) : p.t;
    return sample;
  });
}

/**
 * Bring captured strokes into glyph space and package them as a
 * variant: left edge at x = 0, x-height spanning y = 0..1, width
 * measured with a small right side-bearing.
 *
 * Guided ({ top, baseline }) preserves ascenders and descenders.
 * Unguided scales the bounding box so its height is 1 — fine for
 * letters that live between the lines, wrong for an "l" next to an
 * "e", which is why capture should record the guides.
 *
 * Pressure and timing are kept as captured. The input is never
 * mutated. Empty input gives an empty variant of minimum width.
 */
export function normalizeGlyph(strokes: Stroke[], options: NormalizeOptions = {}): GlyphVariant {
  const clean = (strokes ?? [])
    .map((stroke) => (stroke?.points ?? []).filter(finite))
    .filter((points) => points.length > 0);

  const variant: GlyphVariant = { char: options.char ?? '', strokes: [], width: MIN_WIDTH };
  if (options.id != null) variant.id = options.id;
  if (clean.length === 0) return variant;

  const bounds = boundsOfStrokes(clean.map((points) => ({ points }))) as Bounds;

  let scale: number;
  let originY: number;
  if (options.top != null && options.baseline != null && options.baseline !== options.top) {
    scale = 1 / (options.baseline - options.top);
    originY = options.top;
  } else if (options.normalized) {
    scale = 1;
    originY = 0;
  } else {
    scale = bounds.height > 0 ? 1 / bounds.height : 1;
    originY = bounds.minY;
  }

  let maxX = 0;
  variant.strokes = clean.map((points) => ({
    points: points.map((p) => {
      const point: StrokePoint = {
        x: (p.x - bounds.minX) * scale,
        y: (p.y - originY) * scale,
        // Pen width scales with the strokes; pressure becomes a width
        // when the capture reported pressure but no nib.
        w: Math.max(
          0.012,
          p.w != null ? p.w * scale : p.pressure != null ? 0.025 + p.pressure * 0.055 : 0.055,
        ),
      };
      if (p.pressure != null) point.pressure = p.pressure;
      if (p.t != null) point.t = p.t;
      if (point.x > maxX) maxX = point.x;
      return point;
    }),
  }));
  variant.width = Math.max(MIN_WIDTH, maxX + SIDE_BEARING);
  return variant;
}
