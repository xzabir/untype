// Building and inspecting a hand.
//
// A hand is plain data (see types.ts). This module is the small set of
// ways one comes into being: empty, taught a variant at a time, or the
// procedural starter hand that can write before it has been taught
// anything. Nothing here touches the DOM, storage, or a renderer.

import type { GlyphVariant, Hand, Stroke, StrokePoint } from './types.js';

/** An empty hand: no variants until you add some. */
export function createHand(name = 'my hand'): Hand {
  return { name: name.trim() || 'my hand', glyphs: {} };
}

/**
 * Teach a hand one more way of writing a character.
 *
 * The variant is copied on the way in, so later edits to the caller's
 * strokes do not reach into the hand. A missing or non-positive `width`
 * is measured from the strokes instead of trusted. Pressure is clamped
 * to 0-1. Returns the hand, so calls can be chained.
 *
 * Throws if the variant has no character, no strokes, or a point that
 * is not a finite coordinate — a hand full of NaNs writes nothing and
 * says nothing, which is worse than failing here.
 */
export function addVariant(hand: Hand, variant: GlyphVariant): Hand {
  if (!variant.char) {
    throw new TypeError('addVariant: a variant needs a character.');
  }
  const strokes = copyStrokes(variant.strokes);
  if (strokes.length === 0) {
    throw new TypeError(`addVariant: variant for "${variant.char}" has no strokes.`);
  }
  const width =
    Number.isFinite(variant.width) && variant.width > 0 ? variant.width : measureWidth(strokes);
  const stored: GlyphVariant = { char: variant.char, strokes, width };
  if (variant.id !== undefined) stored.id = variant.id;
  const existing = hand.glyphs[variant.char];
  if (existing) {
    existing.push(stored);
  } else {
    hand.glyphs[variant.char] = [stored];
  }
  return hand;
}

/**
 * How many variants the hand has of each character, keyed by character.
 * Characters with none are absent rather than zero — `coverage(hand).e`
 * is the count, or undefined if the hand was never taught an `e`.
 */
export function coverage(hand: Hand): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const char of Object.keys(hand.glyphs).sort()) {
    const variants = hand.glyphs[char];
    if (variants && variants.length > 0) counts[char] = variants.length;
  }
  return counts;
}

function copyStrokes(strokes: Stroke[]): Stroke[] {
  const copied: Stroke[] = [];
  for (const stroke of strokes ?? []) {
    const points: StrokePoint[] = [];
    for (const point of stroke.points ?? []) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        throw new TypeError('addVariant: every point needs finite x and y.');
      }
      const copy: StrokePoint = { x: point.x, y: point.y };
      if (point.t !== undefined && Number.isFinite(point.t)) copy.t = point.t;
      if (point.pressure !== undefined && Number.isFinite(point.pressure)) {
        copy.pressure = clamp(point.pressure, 0, 1);
      }
      if (point.w !== undefined && Number.isFinite(point.w) && point.w > 0) {
        copy.w = point.w;
      }
      points.push(copy);
    }
    if (points.length > 0) copied.push({ points });
  }
  return copied;
}

function measureWidth(strokes: Stroke[]): number {
  let maxX = 0;
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      if (point.x > maxX) maxX = point.x;
    }
  }
  // A hair of side bearing, and a floor so a full stop still advances.
  return round(Math.max(0.14, maxX + 0.04));
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

// ---------------------------------------------------------------------------
// The starter hand
//
// Simple stroke polylines so a page can write before it has been taught.
// Each character gets three variants, made by nudging the base strokes —
// a little slant here, a little wobble there, pressure and timing to
// match — the same kind of difference a real hand makes between one
// writing and the next. The generation is seeded per character and
// variant, so the starter hand is the same hand on every machine and
// every reload. It is a stand-in, not a personality: the moment someone
// teaches a character, their variants are the ones worth keeping.
// ---------------------------------------------------------------------------

// "x,y x,y ; x,y ..." — semicolons separate strokes, in stroke order,
// in glyph space (y = 0 x-height, y = 1 baseline, y = -0.38 cap height).
const STARTER_STROKES: Record<string, string> = {
  a: '0.44,0.16 0.3,0.01 0.13,0.07 0.04,0.34 0.05,0.7 0.17,0.94 0.33,0.98 0.44,0.8 0.45,0.4 0.45,0.06;0.45,0.5 0.45,0.94 0.53,1',
  b: '0.09,-0.38 0.07,0.35 0.07,1;0.07,0.52 0.2,0.12 0.38,0.05 0.5,0.3 0.48,0.7 0.34,0.96 0.15,0.98 0.07,0.84',
  c: '0.46,0.17 0.31,0.01 0.13,0.09 0.04,0.42 0.09,0.84 0.27,1 0.46,0.9',
  d: '0.43,0.18 0.27,0.01 0.11,0.11 0.04,0.48 0.12,0.88 0.3,1 0.43,0.84 0.44,0.4;0.45,-0.38 0.44,0.4 0.44,1',
  e: '0.05,0.46 0.45,0.38 0.43,0.14 0.25,0.01 0.09,0.17 0.04,0.54 0.14,0.9 0.32,1 0.47,0.87',
  f: '0.36,-0.28 0.21,-0.38 0.13,-0.14 0.12,0.5 0.12,1;0.01,0.26 0.31,0.23',
  g: '0.45,0.14 0.29,0 0.11,0.11 0.04,0.48 0.14,0.9 0.32,1 0.45,0.79 0.45,0.3;0.45,0.55 0.45,1.14 0.33,1.37 0.13,1.37 0.04,1.22',
  h: '0.08,-0.38 0.06,0.35 0.06,1;0.06,0.54 0.16,0.14 0.34,0.05 0.46,0.26 0.46,1',
  i: '0.15,0.05 0.13,0.58 0.15,1;0.16,-0.29 0.17,-0.24',
  j: '0.31,0.05 0.29,0.78 0.21,1.27 0.06,1.38;0.32,-0.29 0.33,-0.24',
  k: '0.08,-0.38 0.06,0.35 0.06,1;0.43,0.05 0.13,0.54;0.19,0.47 0.45,1',
  l: '0.18,-0.38 0.09,0.18 0.08,0.84 0.18,1 0.31,0.94',
  m: '0.06,0.05 0.05,1;0.05,0.5 0.14,0.08 0.28,0.05 0.34,0.3 0.34,1;0.34,0.5 0.42,0.08 0.56,0.05 0.62,0.3 0.62,1',
  n: '0.07,0.05 0.06,1;0.06,0.5 0.16,0.09 0.33,0.05 0.44,0.28 0.44,1',
  o: '0.27,0.01 0.12,0.08 0.04,0.36 0.07,0.74 0.2,0.97 0.36,0.98 0.47,0.72 0.47,0.32 0.38,0.07 0.27,0.01',
  p: '0.08,0.05 0.06,0.7 0.06,1.38;0.06,0.44 0.2,0.08 0.4,0.05 0.5,0.35 0.44,0.79 0.25,0.98 0.07,0.9',
  q: '0.44,0.16 0.28,0.01 0.11,0.12 0.04,0.5 0.13,0.89 0.31,1 0.44,0.82 0.44,0.3;0.45,0.05 0.45,1.2 0.54,1.34',
  r: '0.08,0.05 0.07,1;0.07,0.5 0.16,0.1 0.34,0.04 0.45,0.18',
  s: '0.44,0.14 0.3,0.01 0.12,0.08 0.08,0.3 0.2,0.48 0.38,0.58 0.44,0.78 0.32,0.98 0.13,0.99 0.04,0.86',
  t: '0.21,-0.24 0.19,0.58 0.25,0.94 0.39,1;0.03,0.29 0.37,0.25',
  u: '0.06,0.05 0.06,0.69 0.16,0.97 0.34,0.98 0.44,0.74 0.44,0.05;0.44,0.58 0.44,1',
  v: '0.03,0.05 0.14,0.62 0.25,1 0.36,0.58 0.47,0.05',
  w: '0.02,0.05 0.1,0.68 0.19,1 0.28,0.42 0.37,1 0.46,0.68 0.55,0.05',
  x: '0.04,0.05 0.44,1;0.44,0.05 0.04,1',
  y: '0.04,0.05 0.06,0.66 0.17,0.96 0.34,0.97 0.44,0.72 0.44,0.05;0.44,0.5 0.36,1.14 0.2,1.37 0.05,1.34',
  z: '0.05,0.06 0.44,0.04 0.1,0.96 0.47,0.98',
  A: '0.02,1 0.27,-0.38 0.52,1;0.13,0.42 0.41,0.4',
  B: '0.08,-0.38 0.08,1;0.08,-0.36 0.34,-0.36 0.44,-0.14 0.36,0.12 0.08,0.16;0.08,0.16 0.38,0.16 0.48,0.46 0.38,0.9 0.08,0.98',
  C: '0.5,-0.18 0.34,-0.37 0.13,-0.28 0.04,0.2 0.1,0.78 0.28,1 0.5,0.88',
  D: '0.08,-0.38 0.08,1;0.08,-0.36 0.32,-0.34 0.5,0.05 0.48,0.62 0.3,0.98 0.08,0.98',
  E: '0.46,-0.36 0.09,-0.37 0.08,1 0.48,0.98;0.09,0.3 0.38,0.28',
  F: '0.47,-0.36 0.09,-0.37 0.08,1;0.09,0.28 0.38,0.26',
  G: '0.5,-0.16 0.33,-0.37 0.12,-0.26 0.04,0.24 0.12,0.82 0.32,1 0.5,0.9 0.5,0.52 0.34,0.5',
  H: '0.07,-0.38 0.07,1;0.47,-0.38 0.47,1;0.07,0.3 0.47,0.28',
  I: '0.24,-0.38 0.23,1;0.08,-0.37 0.4,-0.37;0.08,0.99 0.4,0.99',
  J: '0.42,-0.38 0.4,0.66 0.3,0.97 0.12,1 0.03,0.82',
  K: '0.08,-0.38 0.08,1;0.46,-0.37 0.11,0.34;0.2,0.22 0.48,1',
  L: '0.09,-0.38 0.08,0.98 0.46,0.98',
  M: '0.04,1 0.05,-0.38 0.3,0.32 0.55,-0.38 0.56,1',
  N: '0.06,1 0.07,-0.38 0.47,0.98 0.48,-0.38',
  O: '0.28,-0.38 0.1,-0.28 0.03,0.24 0.1,0.82 0.3,1 0.47,0.84 0.52,0.28 0.44,-0.24 0.28,-0.38',
  P: '0.08,1 0.08,-0.38 0.36,-0.36 0.47,-0.08 0.36,0.26 0.08,0.3',
  Q: '0.28,-0.38 0.1,-0.28 0.03,0.24 0.1,0.82 0.3,1 0.47,0.84 0.52,0.28 0.44,-0.24 0.28,-0.38;0.34,0.68 0.54,1.06',
  R: '0.08,1 0.08,-0.38 0.36,-0.36 0.47,-0.08 0.36,0.26 0.08,0.3;0.26,0.3 0.5,1',
  S: '0.48,-0.2 0.32,-0.37 0.12,-0.26 0.1,0.08 0.28,0.3 0.46,0.48 0.44,0.82 0.26,1 0.06,0.88',
  T: '0.03,-0.37 0.51,-0.37;0.27,-0.37 0.26,1',
  U: '0.06,-0.38 0.06,0.68 0.18,0.98 0.38,0.98 0.5,0.66 0.5,-0.38',
  V: '0.02,-0.38 0.27,1 0.52,-0.38',
  W: '0.01,-0.38 0.14,1 0.28,0.05 0.42,1 0.56,-0.38',
  X: '0.04,-0.38 0.5,1;0.5,-0.38 0.04,1',
  Y: '0.03,-0.38 0.28,0.28 0.53,-0.38;0.28,0.28 0.27,1',
  Z: '0.05,-0.36 0.5,-0.37 0.07,0.97 0.52,0.98',
  '0': '0.27,-0.38 0.1,-0.26 0.04,0.26 0.11,0.84 0.3,1 0.46,0.82 0.5,0.24 0.43,-0.26 0.27,-0.38',
  '1': '0.12,-0.18 0.3,-0.37 0.28,1;0.1,0.99 0.46,0.99',
  '2': '0.08,-0.14 0.24,-0.37 0.42,-0.24 0.4,0.16 0.1,0.96 0.47,0.97',
  '3': '0.08,-0.24 0.3,-0.37 0.44,-0.14 0.3,0.24 0.12,0.3;0.3,0.24 0.46,0.44 0.4,0.86 0.2,1 0.06,0.86',
  '4': '0.36,-0.38 0.06,0.42 0.5,0.4;0.36,-0.38 0.36,1',
  '5': '0.46,-0.36 0.12,-0.35 0.1,0.18 0.34,0.12 0.46,0.4 0.4,0.86 0.2,1 0.06,0.86',
  '6': '0.42,-0.26 0.22,-0.36 0.09,0.08 0.06,0.66 0.18,0.97 0.38,0.96 0.47,0.66 0.36,0.34 0.14,0.36 0.07,0.62',
  '7': '0.05,-0.36 0.48,-0.37 0.24,1',
  '8': '0.27,-0.37 0.12,-0.26 0.14,0.06 0.27,0.24 0.42,0.06 0.44,-0.26 0.27,-0.37;0.27,0.24 0.08,0.48 0.12,0.88 0.3,1 0.46,0.86 0.46,0.46 0.27,0.24',
  '9': '0.14,0.78 0.32,0.98 0.45,0.56 0.48,-0.02 0.36,-0.34 0.16,-0.33 0.07,-0.04 0.18,0.28 0.4,0.26 0.47,-0.02',
  '.': '0.1,0.94 0.11,1',
  ',': '0.14,0.9 0.1,1.12 0.04,1.2',
  '!': '0.12,-0.36 0.12,0.62;0.12,0.94 0.13,1',
  '?': '0.06,-0.16 0.2,-0.37 0.4,-0.3 0.44,-0.02 0.28,0.24 0.26,0.5;0.26,0.94 0.27,1',
  "'": '0.12,-0.36 0.09,-0.12',
  '"': '0.08,-0.36 0.05,-0.12;0.24,-0.36 0.21,-0.12',
  '-': '0.03,0.48 0.32,0.46',
  ':': '0.11,0.28 0.12,0.34;0.11,0.94 0.12,1',
  ';': '0.11,0.28 0.12,0.34;0.14,0.9 0.1,1.12 0.04,1.2',
  '(': '0.3,-0.36 0.14,0 0.12,0.6 0.3,1',
  ')': '0.08,-0.36 0.24,0 0.26,0.6 0.08,1',
  '[': '0.28,-0.36 0.12,-0.36 0.12,1 0.28,1',
  ']': '0.08,-0.36 0.24,-0.36 0.24,1 0.08,1',
  '{': '0.3,-0.36 0.18,-0.3 0.16,0.1 0.06,0.31 0.16,0.52 0.18,0.94 0.3,1',
  '}': '0.06,-0.36 0.18,-0.3 0.2,0.1 0.3,0.31 0.2,0.52 0.18,0.94 0.06,1',
  '/': '0.04,1 0.36,-0.38',
  '\\': '0.04,-0.38 0.36,1',
  '&': '0.44,0.9 0.16,0.32 0.1,-0.08 0.22,-0.34 0.36,-0.22 0.3,0.1 0.08,0.58 0.1,0.92 0.3,1 0.48,0.78',
  '@': '0.36,0.62 0.24,0.5 0.2,0.78 0.3,0.9 0.4,0.8 0.42,0.34 0.28,0.06 0.1,0.14 0.04,0.56 0.16,0.98 0.42,1 0.54,0.82',
  '#': '0.2,-0.3 0.14,0.94;0.42,-0.3 0.36,0.94;0.04,0.14 0.52,0.08;0.02,0.56 0.5,0.5',
  '%': '0.16,-0.32 0.04,-0.14 0.08,0.06 0.22,0.02 0.24,-0.2 0.16,-0.32;0.48,-0.36 0.08,1;0.4,0.58 0.3,0.78 0.36,0.98 0.5,0.92 0.5,0.68 0.4,0.58',
  '*': '0.24,-0.3 0.24,0.34;0.05,-0.14 0.43,0.2;0.43,-0.14 0.05,0.2',
  '+': '0.24,0.02 0.24,0.62;0.02,0.32 0.46,0.3',
  '=': '0.04,0.18 0.44,0.16;0.04,0.5 0.44,0.48',
  _: '0.02,1.14 0.46,1.13',
  '~': '0.03,0.38 0.14,0.24 0.28,0.46 0.44,0.3',
  '<': '0.42,-0.06 0.08,0.32 0.42,0.7',
  '>': '0.06,-0.06 0.4,0.32 0.06,0.7',
  '|': '0.14,-0.36 0.14,1',
  '^': '0.04,0.02 0.24,-0.3 0.44,0.02',
  '`': '0.1,-0.36 0.16,-0.12',
  $: '0.44,-0.18 0.3,-0.36 0.12,-0.26 0.12,0.1 0.38,0.34 0.42,0.78 0.26,1 0.06,0.88;0.26,-0.44 0.25,1.08',
};

/**
 * Characters the starter hand can write, in teaching order: lowercase
 * first (most of any sentence), then capitals, digits, punctuation.
 * Spelled out rather than read off the table, because object key order
 * would put the digits first.
 */
export const STARTER_CHARS: readonly string[] = [
  ...'abcdefghijklmnopqrstuvwxyz',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ...'0123456789',
  ...'.,!?\'"-:;()[]{}/\\&@#%*+=_~<>|^`$',
].filter((char) => char in STARTER_STROKES);

const STARTER_VARIANTS = 3;

/**
 * A hand that can already write: three procedurally varied variants of
 * every letter, digit, and common punctuation mark. Deterministic — the
 * same starter hand every time — and meant to be replaced character by
 * character as a real hand is taught.
 */
export function starterHand(): Hand {
  const hand = createHand('starter hand');
  for (const char of STARTER_CHARS) {
    const spec = STARTER_STROKES[char];
    if (!spec) continue;
    const base = parseStarter(spec);
    for (let variant = 0; variant < STARTER_VARIANTS; variant++) {
      addVariant(hand, starterVariant(char, base, variant));
    }
  }
  return hand;
}

interface BasePoint {
  x: number;
  y: number;
}

function parseStarter(spec: string): BasePoint[][] {
  return spec.split(';').map((stroke) =>
    stroke
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [x = 0, y = 0] = pair.split(',').map(Number);
        return { x, y };
      }),
  );
}

// One base letter, written one slightly different way: a touch of slant,
// a touch of width, corners softened the way a pen softens them, and
// pressure and timing that follow the movement — heavier on the way
// down, lighter at the ends of a stroke, a breath between strokes.
function starterVariant(char: string, base: BasePoint[][], variant: number): GlyphVariant {
  const rand = rngFrom(`starter:${char}:${variant}`);
  const slant = (rand() - 0.5) * 0.09;
  const scaleX = 0.93 + rand() * 0.14;
  const scaleY = 0.97 + rand() * 0.06;
  const lift = (rand() - 0.5) * 0.03; // sits a hair higher or lower
  const heaviness = 0.42 + rand() * 0.22; // this writing's base pressure

  let clock = 0; // ms from the first point of the first stroke
  const strokes: Stroke[] = base.map((baseStroke, strokeIndex) => {
    if (strokeIndex > 0) clock += 70 + rand() * 90; // pen lifted, moved, down again
    const softened = soften(baseStroke);
    const points: StrokePoint[] = [];
    for (let i = 0; i < softened.length; i++) {
      const point = softened[i];
      if (!point) continue;
      const previous = softened[i - 1];
      const step = previous ? Math.hypot(point.x - previous.x, point.y - previous.y) : 0;
      // Writing speed wavers; a metronome would give it away.
      clock += step * (230 + rand() * 90);
      const along = softened.length > 1 ? i / (softened.length - 1) : 0.5;
      const descending = previous ? clamp((point.y - previous.y) * 2.2, -0.16, 0.2) : 0;
      const pressure = clamp(
        heaviness + Math.sin(along * Math.PI) * 0.22 + descending + (rand() - 0.5) * 0.08,
        0.08,
        1,
      );
      points.push({
        x: round(point.x * scaleX + slant * (1 - point.y) + (rand() - 0.5) * 0.02),
        y: round(1 - (1 - point.y) * scaleY + lift + (rand() - 0.5) * 0.02),
        t: Math.round(clock),
        pressure: round(pressure),
        // Pressure already turned into a nib, for renderers that draw w.
        w: round(0.025 + pressure * 0.055),
      });
    }
    return { points };
  });

  return { char, strokes, width: measureWidth(strokes) };
}

// One pass of corner-cutting, so polylines read as pen movement rather
// than a connect-the-dots. Dots and two-point strokes pass through as
// they are; endpoints stay put, because where a stroke starts and ends
// is part of the letter.
function soften(points: BasePoint[]): BasePoint[] {
  if (points.length < 3) return points;
  const out: BasePoint[] = [];
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return points;
  out.push(first);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (!a || !b) continue;
    out.push(
      { x: a.x + (b.x - a.x) * 0.22, y: a.y + (b.y - a.y) * 0.22 },
      { x: a.x + (b.x - a.x) * 0.78, y: a.y + (b.y - a.y) * 0.78 },
    );
  }
  out.push(last);
  return out;
}

// Small deterministic RNG (FNV-1a seed, mulberry-style step). Same seed,
// same writing, every run and every machine.
function rngFrom(seed: string): () => number {
  let state = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    state ^= seed.charCodeAt(i);
    state = Math.imul(state, 16777619);
  }
  let a = state || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
