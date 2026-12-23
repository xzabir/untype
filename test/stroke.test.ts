// Stroke geometry: the ground rules everything else stands on.
// Resampling must keep the pen's path the same length at even spacing,
// and smoothing must take jitter out without moving the endpoints —
// the wobble is the handwriting, the jitter is just the digitiser.

import { describe, expect, it } from 'vitest';

import {
  boundsOfStrokes,
  cumulativeLengths,
  distance,
  normalizeGlyph,
  resampleStroke,
  smoothStroke,
  strokeLength,
  velocityProfile,
} from '../src/core/stroke.js';
import type { StrokePoint } from '../src/core/types.js';

const pt = (x: number, y: number, extra: Partial<StrokePoint> = {}): StrokePoint => ({
  x,
  y,
  ...extra,
});

/** A gentle curve, sampled unevenly the way a real capture arrives. */
function curvePoints(): StrokePoint[] {
  const points: StrokePoint[] = [];
  let x = 0;
  for (let i = 0; i <= 40; i++) {
    points.push(pt(x, Math.sin(x * 2.2) * 0.18 + 0.5, { t: i * 16, pressure: 0.5 }));
    x += 0.02 + (i % 5) * 0.017; // uneven steps, 0.02..0.088
  }
  return points;
}

/** Straight line with alternating perpendicular jitter on top. */
function jitteryPoints(): StrokePoint[] {
  const points: StrokePoint[] = [];
  for (let i = 0; i <= 60; i++) {
    points.push(pt(i / 60, 0.5 + (i % 2 === 0 ? 0.03 : -0.03), { t: i * 16 }));
  }
  return points;
}

/** How much the pen direction thrashes, in total radians of turning. */
function totalTurning(points: StrokePoint[]): number {
  let total = 0;
  for (let i = 2; i < points.length; i++) {
    const a = Math.atan2(points[i - 1]!.y - points[i - 2]!.y, points[i - 1]!.x - points[i - 2]!.x);
    const b = Math.atan2(points[i]!.y - points[i - 1]!.y, points[i]!.x - points[i - 1]!.x);
    let turn = Math.abs(b - a);
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    total += turn;
  }
  return total;
}

describe('resampleStroke', () => {
  it('spaces points evenly along a straight stroke', () => {
    const line = [pt(0, 0), pt(0.3, 0.4), pt(0.6, 0.8), pt(1.2, 1.6)]; // length 2
    const out = resampleStroke(line, 0.25);
    expect(out).toHaveLength(9); // 2 / 0.25 + the endpoint
    for (let i = 1; i < out.length; i++) {
      expect(distance(out[i - 1]!, out[i]!)).toBeCloseTo(0.25, 9);
    }
    expect(out[0]!).toEqual({ x: 0, y: 0 });
    expect(out[out.length - 1]!).toEqual({ x: 1.2, y: 1.6 });
  });

  it('keeps interior spacing at the requested step on a curve', () => {
    const spacing = 0.05;
    const out = resampleStroke(curvePoints(), spacing);
    expect(out.length).toBeGreaterThan(10);
    for (let i = 1; i < out.length - 1; i++) {
      const gap = distance(out[i - 1]!, out[i]!);
      // Chords sit a hair under the arc step on a bend, never over it.
      expect(gap).toBeLessThanOrEqual(spacing + 1e-9);
      expect(gap).toBeGreaterThan(spacing * 0.9);
    }
    // The final interval is the remainder: shorter, never longer.
    const tail = distance(out[out.length - 2]!, out[out.length - 1]!);
    expect(tail).toBeLessThanOrEqual(spacing + 1e-9);
    expect(tail).toBeGreaterThan(0);
  });

  it('preserves total length', () => {
    const original = curvePoints();
    const before = strokeLength(original);
    for (const spacing of [0.02, 0.05, 0.1]) {
      const after = strokeLength(resampleStroke(original, spacing));
      expect(after).toBeLessThanOrEqual(before + 1e-9);
      expect(after).toBeGreaterThan(before * 0.98);
    }
    // When the spacing lands a point on the corner, nothing is cut
    // across and the length is exact.
    const polyline = [pt(0, 1), pt(0.5, 0), pt(1, 1)];
    const spacing = strokeLength(polyline) / 20;
    expect(strokeLength(resampleStroke(polyline, spacing))).toBeCloseTo(strokeLength(polyline), 6);
  });

  it('keeps the endpoints exactly, however coarse the spacing', () => {
    const original = curvePoints();
    const out = resampleStroke(original, 10); // spacing longer than the stroke
    expect(out).toHaveLength(2);
    expect(out[0]!.x).toBe(original[0]!.x);
    expect(out[0]!.y).toBe(original[0]!.y);
    expect(out[1]!.x).toBe(original[original.length - 1]!.x);
    expect(out[1]!.y).toBe(original[original.length - 1]!.y);
  });

  it('interpolates pressure and timing onto the new points', () => {
    const stroke = [pt(0, 0, { t: 0, pressure: 0 }), pt(1, 0, { t: 100, pressure: 1 })];
    const out = resampleStroke(stroke, 0.25);
    expect(out.map((p) => p.t)).toEqual([0, 25, 50, 75, 100]);
    expect(out.map((p) => p.pressure)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  });

  it('survives empty, single-point and zero-length strokes', () => {
    expect(resampleStroke([], 0.1)).toEqual([]);
    expect(resampleStroke([pt(0.2, 0.3)], 0.1)).toEqual([{ x: 0.2, y: 0.3 }]);
    expect(resampleStroke([pt(0.2, 0.3), pt(0.2, 0.3), pt(0.2, 0.3)], 0.1)).toEqual([
      { x: 0.2, y: 0.3 },
    ]);
  });

  it('rejects a non-positive spacing instead of looping forever', () => {
    expect(() => resampleStroke(curvePoints(), 0)).toThrow(RangeError);
    expect(() => resampleStroke(curvePoints(), -0.1)).toThrow(RangeError);
    expect(() => resampleStroke(curvePoints(), Number.NaN)).toThrow(RangeError);
  });

  it('does not mutate its input', () => {
    const original = curvePoints();
    const snapshot = JSON.stringify(original);
    resampleStroke(original, 0.05);
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});

describe('smoothStroke', () => {
  it('reduces jitter: the pen stops thrashing side to side', () => {
    const raw = jitteryPoints();
    const smoothed = smoothStroke(raw, { iterations: 2 });
    // It settles toward the line the hand meant to draw: the zigzag
    // amplitude collapses even though corner-cutting adds points.
    const meanDeviation = (points: StrokePoint[]) =>
      points.reduce((sum, p) => sum + Math.abs(p.y - 0.5), 0) / points.length;
    const maxDeviation = (points: StrokePoint[]) =>
      Math.max(...points.slice(1, -1).map((p) => Math.abs(p.y - 0.5))); // endpoints stay put
    expect(meanDeviation(smoothed)).toBeLessThan(meanDeviation(raw) * 0.5);
    expect(maxDeviation(smoothed)).toBeLessThan(maxDeviation(raw));
    // A straighter path is a shorter one, but not by much.
    expect(strokeLength(smoothed)).toBeLessThan(strokeLength(raw));
    expect(strokeLength(smoothed)).toBeGreaterThan(0.95);
  });

  it('one-euro filtering also reduces jitter and keeps the point count', () => {
    const raw = jitteryPoints();
    const smoothed = smoothStroke(raw, { method: 'one-euro', minCutoff: 1 });
    expect(smoothed).toHaveLength(raw.length);
    expect(totalTurning(smoothed)).toBeLessThan(totalTurning(raw));
    const meanDeviation = (points: StrokePoint[]) =>
      points.reduce((sum, p) => sum + Math.abs(p.y - 0.5), 0) / points.length;
    expect(meanDeviation(smoothed)).toBeLessThan(meanDeviation(raw));
  });

  it('keeps the endpoints where the pen touched down and lifted', () => {
    const raw = curvePoints();
    for (const options of [{ iterations: 1 }, { iterations: 3 }, 2]) {
      const smoothed = smoothStroke(raw, options);
      expect(smoothed[0]!.x).toBe(raw[0]!.x);
      expect(smoothed[0]!.y).toBe(raw[0]!.y);
      expect(smoothed[smoothed.length - 1]!.x).toBe(raw[raw.length - 1]!.x);
      expect(smoothed[smoothed.length - 1]!.y).toBe(raw[raw.length - 1]!.y);
    }
  });

  it('more chaikin passes means a calmer stroke', () => {
    const raw = jitteryPoints();
    const meanDeviation = (points: StrokePoint[]) =>
      points.reduce((sum, p) => sum + Math.abs(p.y - 0.5), 0) / points.length;
    const once = meanDeviation(smoothStroke(raw, 1));
    const thrice = meanDeviation(smoothStroke(raw, 3));
    expect(thrice).toBeLessThan(once);
  });

  it('leaves short strokes and the input itself alone', () => {
    const raw = jitteryPoints();
    const snapshot = JSON.stringify(raw);
    smoothStroke(raw, 2);
    expect(JSON.stringify(raw)).toBe(snapshot);
    expect(smoothStroke([pt(0, 0), pt(1, 1)], 2)).toEqual([pt(0, 0), pt(1, 1)]);
    expect(smoothStroke([], 2)).toEqual([]);
  });
});

describe('normalizeGlyph', () => {
  it('guided normalisation puts the baseline at y=1 and keeps ascenders tall', () => {
    // An "l" captured between guides top=100, baseline=200.
    const variant = normalizeGlyph([{ points: [pt(50, 62), pt(48, 150), pt(52, 200)] }], {
      top: 100,
      baseline: 200,
      char: 'l',
    });
    const points = variant.strokes[0]!.points;
    expect(variant.char).toBe('l');
    expect(Math.min(...points.map((p) => p.x))).toBeCloseTo(0, 9);
    expect(points[2]!.y).toBeCloseTo(1, 9); // on the baseline
    expect(points[0]!.y).toBeCloseTo(-0.38, 9); // ascender height preserved
    expect(variant.width).toBeGreaterThan(0);
  });

  it('unguided normalisation scales the bounding box to unit height', () => {
    const variant = normalizeGlyph([{ points: [pt(10, 20), pt(30, 60), pt(50, 20)] }], {
      char: 'v',
    });
    const bounds = boundsOfStrokes(variant.strokes);
    expect(bounds?.height).toBeCloseTo(1, 9);
    expect(bounds?.minX).toBeCloseTo(0, 9);
    expect(bounds?.minY).toBeCloseTo(0, 9);
  });

  it('keeps stroke order, pressure and timing', () => {
    const variant = normalizeGlyph(
      [
        { points: [pt(0, 0, { t: 0, pressure: 0.4 }), pt(10, 10, { t: 90, pressure: 0.7 })] },
        { points: [pt(10, 0, { t: 200, pressure: 0.5 }), pt(10, 10, { t: 300, pressure: 0.3 })] },
      ],
      { char: 't' },
    );
    expect(variant.strokes).toHaveLength(2);
    expect(variant.strokes[0]!.points[1]!).toMatchObject({ t: 90, pressure: 0.7 });
    expect(variant.strokes[1]!.points[0]!).toMatchObject({ t: 200, pressure: 0.5 });
  });
});

describe('stroke measurement', () => {
  it('cumulativeLengths ends at the total length and never goes backwards', () => {
    const points = curvePoints();
    const cumulative = cumulativeLengths(points);
    expect(cumulative).toHaveLength(points.length);
    expect(cumulative[0]!).toBe(0);
    expect(cumulative[cumulative.length - 1]!).toBeCloseTo(strokeLength(points), 9);
    for (let i = 1; i < cumulative.length; i++) {
      expect(cumulative[i]!).toBeGreaterThanOrEqual(cumulative[i - 1]!);
    }
  });

  it('boundsOfStrokes frames every stroke, and is null for no ink', () => {
    const bounds = boundsOfStrokes([
      { points: [pt(0.1, -0.38), pt(0.4, 0.5)] },
      { points: [pt(0.05, 1), pt(0.45, 1.38)] },
    ]);
    expect(bounds).toMatchObject({ minX: 0.05, minY: -0.38, maxX: 0.45, maxY: 1.38 });
    expect(bounds?.width).toBeCloseTo(0.4, 9);
    expect(bounds?.height).toBeCloseTo(1.76, 9);
    expect(boundsOfStrokes([])).toBeNull();
    expect(boundsOfStrokes([{ points: [] }])).toBeNull();
  });

  it('velocityProfile reports a steady pen as steady', () => {
    // 1 unit in 1 second, evenly sampled.
    const points = Array.from({ length: 11 }, (_, i) => pt(i / 10, 0.5, { t: i * 100 }));
    const profile = velocityProfile(points);
    expect(profile).toHaveLength(11);
    for (const sample of profile) {
      expect(sample.speed).toBeCloseTo(1, 6);
      expect(sample.vy).toBeCloseTo(0, 9);
    }
    expect(profile[profile.length - 1]!.distance).toBeCloseTo(1, 9);
    for (let i = 1; i < profile.length; i++) {
      expect(profile[i]!.distance).toBeGreaterThan(profile[i - 1]!.distance);
    }
  });
});
