// Sentence layout: which variant of each letter, where it sits, and
// how the pen gets from one letter to the next.
//
// Layout space is em units scaled by `size` (1 by default, so plain
// em as in types.ts; pass 48 and everything is in pixels). Each
// glyph's x/y is its origin — left edge, on the baseline — with y
// growing downwards from the top of the first line. `strokes` are
// already transformed into layout space per the LayoutGlyph
// contract — (x, y) + rotate(rotation) * scale * size * (p.x, p.y - 1)
// — ready to draw as they are; `placedStrokes` is the same array
// under a plainer name.
//
// The baseline is not a ruler: it wanders a little, each glyph leans
// and breathes a little, and spacing tightens where letter shapes
// leave room — all seeded, so the same sentence with the same seed
// always sets the same way.

import type {
  GlyphVariant,
  Hand,
  LayoutGlyph,
  SentenceLayout,
  Stroke,
  StrokePoint,
} from './types.js';
import { VariantSelector, rngFromSeed } from './select.js';
import { boundsOfStrokes } from './stroke.js';

export interface LayoutOptions {
  /** Output units per em (one x-height). Default 1 (em units). */
  size?: number;
  /** Seed for variant choice, wobble, lean and size jitter. */
  seed?: number | string;
  /** Wrap width in output units. Default: no wrapping. */
  lineWidth?: number;
  /** Draw cursive connection strokes between adjacent letters. */
  connections?: boolean;
  /** Line pitch in em. Default 1.55. */
  lineHeight?: number;
  /** Extra space between glyphs, in em. Default 0.09. */
  letterSpacing?: number;
  /** Width of a space, in em. Default 0.32. */
  spaceWidth?: number;
  /** Baseline wander amplitude, in em. Default 0.018. 0 for ruled. */
  wobble?: number;
  /** Per-glyph lean jitter, radians. Default 0.012. */
  rotationJitter?: number;
  /** Per-glyph size jitter, as a fraction. Default 0.02. */
  scaleJitter?: number;
}

/** A LayoutGlyph with the bookkeeping a renderer or animator wants. */
export interface PlacedGlyph extends LayoutGlyph {
  /** The character whose variants were used (case fallback applied). */
  glyph: string;
  /** Index into the source text. */
  index: number;
  variant: GlyphVariant | null;
  /** Baseline the glyph sits on (wobble included); same as y. */
  baselineY: number;
  /** Top of the x-height band: y - size * scale. */
  top: number;
  /** Glyph advance width in output units. */
  width: number;
  /** Distance to the next pen position, kerning and tracking in. */
  advance: number;
  line: number;
  /** Same strokes as `strokes` (layout space), plainer name. */
  placedStrokes: Stroke[];
}

export interface ConnectionStroke {
  /** Text indices of the letters being joined. */
  fromIndex: number;
  toIndex: number;
  line: number;
  /** The join, in layout space. */
  stroke: Stroke;
}

export interface LayoutLine {
  index: number;
  /** Nominal baseline (before per-glyph wobble), output units. */
  baselineY: number;
  /** Ink width of the line, output units. */
  width: number;
  startIndex: number;
  endIndex: number;
}

/** SentenceLayout plus connections, lines, and placement detail. */
export interface SentenceLayoutResult extends SentenceLayout {
  glyphs: PlacedGlyph[];
  connections: ConnectionStroke[];
  lines: LayoutLine[];
  lineCount: number;
  size: number;
  text: string;
}

const ASCENDER = 0.38; // em above the x-height line
const DESCENDER = 0.38; // em below the baseline
const MISSING_WIDTH = 0.45; // em held open for an untaught character

// Pairs that habitually tuck together, in em. Shape-based tightening
// (below) handles the rest; this table is for the pairs whose ink
// boxes lie about how close they can sit.
const KERN_PAIRS: Record<string, number> = {
  'T,': -0.06,
  'T.': -0.06,
  Ta: -0.05,
  Te: -0.05,
  To: -0.05,
  Tu: -0.04,
  Av: -0.05,
  Aw: -0.04,
  Ay: -0.05,
  Va: -0.05,
  Ve: -0.04,
  Vo: -0.05,
  Ya: -0.05,
  Ye: -0.04,
  Yo: -0.05,
  'r,': -0.05,
  'r.': -0.05,
  'f,': -0.04,
  'f.': -0.04,
  'y,': -0.04,
  'y.': -0.04,
  '.,': -0.03,
  'L,': -0.04,
  'L.': -0.04,
  'P,': -0.04,
  'P.': -0.04,
  'F,': -0.04,
  'F.': -0.04,
};

const NO_CONNECT = new Set([...'.,;:!?\'"()[]{}<>-–—/\\|@#$%^&*_+=~`0123456789']);

/**
 * Which character's variants draw `char`: itself, or its other case.
 * Anything else is untaught, and says so rather than borrowing a shape.
 */
function resolveGlyph(hand: Hand, char: string): string | null {
  for (const key of [char, char.toLowerCase(), char.toUpperCase()]) {
    if (hand.glyphs[key]?.length) return key;
  }
  return null;
}

interface Item {
  char: string;
  glyph: string;
  index: number;
  variant: GlyphVariant | null;
  variantIndex: number;
  widthEm: number;
  kernEm: number; // tightening before this glyph, from its left neighbour
  isSpace: boolean;
  isNewline: boolean;
  inkLeftEm: number; // leftmost ink within the glyph box
  inkRightEm: number; // rightmost ink within the glyph box
}

/**
 * Kerning-ish spacing between two neighbouring glyphs, in em
 * (negative tightens). Combines the pair table with the actual ink:
 * when the previous glyph ends well inside its box and the next
 * starts well inside its own, half the slack comes back.
 */
function kernBetween(prev: Item, next: Item): number {
  let kern = KERN_PAIRS[prev.char + next.char] ?? 0;
  if (prev.variant && next.variant) {
    const slack = prev.widthEm - prev.inkRightEm + next.inkLeftEm;
    if (slack > 0.12) kern -= Math.min(0.06, (slack - 0.12) / 2);
  }
  return kern;
}

export function layoutSentence(
  hand: Hand,
  text: string,
  options: LayoutOptions = {},
): SentenceLayoutResult {
  const size = options.size ?? 1;
  const seed = options.seed ?? 1;
  const lineWidth = options.lineWidth ?? Infinity;
  const lineHeightEm = options.lineHeight ?? 1.55;
  const tracking = options.letterSpacing ?? 0.09;
  const spaceWidth = options.spaceWidth ?? 0.32;
  const wobbleAmp = options.wobble ?? 0.018;
  const rotationJitter = options.rotationJitter ?? 0.012;
  const scaleJitter = options.scaleJitter ?? 0.02;

  const selector = new VariantSelector(seed);
  const rand = rngFromSeed(`layout:${seed}`);

  // Pass 1: choose a variant for every character, in reading order,
  // so wrapping decisions never change which sample a letter gets.
  const chars = [...String(text ?? '')];
  const items: Item[] = chars.map((char, index) => {
    const blank = {
      char,
      glyph: char,
      index,
      variant: null,
      variantIndex: -1,
      kernEm: 0,
      inkLeftEm: 0,
    };
    if (char === '\n') {
      return { ...blank, widthEm: 0, isSpace: false, isNewline: true, inkRightEm: 0 };
    }
    if (char === ' ' || char === '\t') {
      return {
        ...blank,
        char: ' ',
        glyph: ' ',
        widthEm: spaceWidth,
        isSpace: true,
        isNewline: false,
        inkRightEm: spaceWidth,
      };
    }
    const glyph = resolveGlyph(hand, char);
    if (glyph == null) {
      return {
        ...blank,
        widthEm: MISSING_WIDTH,
        isSpace: false,
        isNewline: false,
        inkRightEm: MISSING_WIDTH,
      };
    }
    const variants = hand.glyphs[glyph] ?? [];
    const variantIndex = selector.chooseIndex(glyph, variants);
    const variant = variants[variantIndex];
    if (!variant) {
      return {
        ...blank,
        widthEm: MISSING_WIDTH,
        isSpace: false,
        isNewline: false,
        inkRightEm: MISSING_WIDTH,
      };
    }
    const bounds = boundsOfStrokes(variant.strokes);
    return {
      char,
      glyph,
      index,
      variant,
      variantIndex,
      widthEm: variant.width,
      kernEm: 0,
      isSpace: false,
      isNewline: false,
      inkLeftEm: bounds ? bounds.minX : 0,
      inkRightEm: bounds ? bounds.maxX : variant.width,
    };
  });

  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1] as Item;
    const item = items[i] as Item;
    if (!prev.isSpace && !item.isSpace && !prev.isNewline) {
      item.kernEm = kernBetween(prev, item);
    }
  }

  const advanceEm = (item: Item, atLineStart: boolean): number =>
    item.widthEm + (item.isSpace ? 0 : tracking) + (atLineStart ? 0 : item.kernEm);

  // Pass 2: break into lines. Words wrap whole where they fit; a word
  // longer than the line breaks mid-word rather than overflowing.
  const linesOfItems: Item[][] = [];
  let line: Item[] = [];
  let lineEm = 0;
  const maxEm = lineWidth / size;

  const flush = () => {
    linesOfItems.push(line);
    line = [];
    lineEm = 0;
  };

  let i = 0;
  while (i < items.length) {
    const item = items[i] as Item;
    if (item.isNewline) {
      flush();
      i++;
      continue;
    }
    if (item.isSpace) {
      // Spaces at the start of a line are swallowed; elsewhere they
      // advance the pen but never force a wrap on their own.
      if (line.length > 0) {
        line.push(item);
        lineEm += advanceEm(item, false);
      }
      i++;
      continue;
    }
    let j = i;
    while (j < items.length) {
      const next = items[j] as Item;
      if (next.isSpace || next.isNewline) break;
      j++;
    }
    const word = items.slice(i, j);
    const wordEm = word.reduce(
      (sum, it, k) => sum + advanceEm(it, line.length === 0 && k === 0),
      0,
    );
    if (line.length > 0 && lineEm + wordEm - tracking > maxEm) {
      while (line.length > 0 && (line[line.length - 1] as Item).isSpace) line.pop();
      flush();
    }
    for (const it of word) {
      const adv = advanceEm(it, line.length === 0);
      if (line.length > 0 && lineEm + adv - tracking > maxEm && Number.isFinite(maxEm)) {
        flush();
      }
      line.push(it);
      lineEm += advanceEm(it, line.length === 1);
    }
    i = j;
  }
  if (line.length > 0 || linesOfItems.length === 0) flush();

  // Pass 3: place. Baseline wander is a clamped random walk plus a
  // slow sine, so it drifts like a hand rather than jittering per
  // letter; lean and scale jitter ride on top, smaller.
  const glyphs: PlacedGlyph[] = [];
  const lines: LayoutLine[] = [];
  let walk = 0;
  let phase = rand() * Math.PI * 2;

  linesOfItems.forEach((lineItems, lineIndex) => {
    const baselineY = size * (1 + ASCENDER + lineIndex * lineHeightEm);
    let x = 0;
    let lineInkWidth = 0;

    lineItems.forEach((item, position) => {
      if (position > 0) x += item.kernEm * size;

      walk += (rand() - 0.5) * 0.6;
      walk = Math.max(-1, Math.min(1, walk));
      phase += 0.35 + rand() * 0.2;
      const wobble = item.isSpace ? 0 : wobbleAmp * size * (0.65 * walk + 0.35 * Math.sin(phase));
      const rotation = item.variant ? (rand() - 0.5) * 2 * rotationJitter : 0;
      const scale = item.variant ? 1 + (rand() - 0.5) * 2 * scaleJitter : 1;
      const y = baselineY + wobble;
      const width = item.widthEm * size * scale;
      const advance = (item.widthEm + (item.isSpace ? 0 : tracking)) * size;

      const placedStrokes = item.variant
        ? transformStrokes(item.variant.strokes, x, y, size * scale, rotation)
        : [];
      glyphs.push({
        char: item.char,
        glyph: item.glyph,
        index: item.index,
        variant: item.variant,
        variantIndex: item.variantIndex,
        x,
        y,
        baselineY: y,
        top: y - size * scale,
        width,
        advance,
        line: lineIndex,
        rotation,
        scale,
        strokes: placedStrokes,
        placedStrokes,
      });

      lineInkWidth = Math.max(lineInkWidth, x + width);
      x += advance;
    });

    const firstItem = lineItems[0];
    const lastItem = lineItems[lineItems.length - 1];
    lines.push({
      index: lineIndex,
      baselineY,
      width: lineInkWidth,
      startIndex: firstItem ? firstItem.index : -1,
      endIndex: lastItem ? lastItem.index : -1,
    });
  });

  return {
    text: String(text ?? ''),
    size,
    width: lines.reduce((max, l) => Math.max(max, l.width), 0),
    height:
      glyphs.length === 0
        ? 0
        : size * ((lines.length - 1) * lineHeightEm + 1 + ASCENDER + DESCENDER),
    lineCount: lines.length,
    lines,
    glyphs,
    connections: options.connections ? buildConnections(glyphs, size) : [],
  };
}

/**
 * Glyph space to layout space: lean and scale about the glyph origin
 * (0, 1) — left edge, on the baseline — then translate that origin
 * to (x, baselineY).
 */
export function transformStrokes(
  strokes: Stroke[],
  x: number,
  baselineY: number,
  scale: number,
  rotation: number,
): Stroke[] {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return strokes.map((stroke) => ({
    points: stroke.points.map((p) => {
      const gx = p.x * scale;
      const gy = (p.y - 1) * scale;
      const point: StrokePoint = {
        x: x + gx * cos - gy * sin,
        y: baselineY + gx * sin + gy * cos,
      };
      if (p.pressure != null) point.pressure = p.pressure;
      if (p.t != null) point.t = p.t;
      if (p.w != null) point.w = p.w * scale;
      return point;
    }),
  }));
}

/**
 * Cursive joins between adjacent letters on a line. The pen leaves
 * the previous letter from its rightmost low ink and enters the next
 * at its leftmost low ink, along a cubic that sags a little below
 * the chord — the dip is what makes it read as a join and not a
 * strikethrough. Punctuation and digits never join.
 */
function buildConnections(glyphs: PlacedGlyph[], size: number): ConnectionStroke[] {
  const out: ConnectionStroke[] = [];
  for (let i = 1; i < glyphs.length; i++) {
    const prev = glyphs[i - 1] as PlacedGlyph;
    const next = glyphs[i] as PlacedGlyph;
    if (prev.line !== next.line) continue;
    if (!prev.variant || !next.variant) continue;
    if (NO_CONNECT.has(prev.char) || NO_CONNECT.has(next.char)) continue;
    if (next.index !== prev.index + 1) continue;

    const exit = lowInkPoint(prev, 'right');
    const entry = lowInkPoint(next, 'left');
    if (!exit || !entry) continue;

    const gap = entry.x - exit.x;
    if (gap < -0.1 * size || gap > 0.65 * size) continue;

    const sag = Math.min(0.09 * size, Math.abs(gap) * 0.22) + 0.015 * size;
    const reach = Math.max(gap, 0.08 * size) * 0.45;
    const c1 = { x: exit.x + reach, y: exit.y + sag };
    const c2 = { x: entry.x - reach, y: entry.y + sag };
    const pressure = averagePressure(prev) ?? averagePressure(next);
    const w = averageWidth(prev) ?? averageWidth(next);

    const points: StrokePoint[] = [];
    const steps = 16;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      const point: StrokePoint = {
        x:
          mt * mt * mt * exit.x +
          3 * mt * mt * t * c1.x +
          3 * mt * t * t * c2.x +
          t * t * t * entry.x,
        y:
          mt * mt * mt * exit.y +
          3 * mt * mt * t * c1.y +
          3 * mt * t * t * c2.y +
          t * t * t * entry.y,
      };
      if (pressure != null) point.pressure = pressure;
      if (w != null) point.w = w;
      points.push(point);
    }
    out.push({
      fromIndex: prev.index,
      toIndex: next.index,
      line: prev.line,
      stroke: { points },
    });
  }
  return out;
}

/**
 * The point where a join should attach: extreme ink in the lower
 * half of the glyph (near the baseline, where joins live), falling
 * back to extreme ink anywhere for letters that never come down.
 */
function lowInkPoint(glyph: PlacedGlyph, side: 'left' | 'right'): StrokePoint | null {
  const lowBand = glyph.y - 0.45 * (glyph.y - glyph.top);
  let best: StrokePoint | null = null;
  let fallback: StrokePoint | null = null;
  const better = (p: StrokePoint, current: StrokePoint | null) =>
    current == null || (side === 'right' ? p.x > current.x : p.x < current.x);
  for (const stroke of glyph.placedStrokes) {
    for (const p of stroke.points) {
      if (better(p, fallback)) fallback = p;
      if (p.y >= lowBand && better(p, best)) best = p;
    }
  }
  const chosen = best ?? fallback;
  return chosen ? { ...chosen } : null;
}

function averagePressure(glyph: PlacedGlyph): number | null {
  let sum = 0;
  let count = 0;
  for (const stroke of glyph.placedStrokes) {
    for (const p of stroke.points) {
      if (p.pressure != null) {
        sum += p.pressure;
        count++;
      }
    }
  }
  return count > 0 ? sum / count : null;
}

function averageWidth(glyph: PlacedGlyph): number | null {
  let sum = 0;
  let count = 0;
  for (const stroke of glyph.placedStrokes) {
    for (const p of stroke.points) {
      if (p.w != null) {
        sum += p.w;
        count++;
      }
    }
  }
  return count > 0 ? sum / count : null;
}
