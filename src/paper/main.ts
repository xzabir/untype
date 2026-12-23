/**
 * main.ts — the notebook page.
 *
 * Two halves that feed each other: a training pad where you write each
 * letter a few times (pointer pressure and timing kept), and a composer
 * that sets sentences in that hand and can play them back stroke by
 * stroke. The core library does the thinking — starterHand seeds the
 * page before you've taught it anything, normalizeGlyph puts samples on
 * a common baseline, layoutSentence picks variants and places them,
 * writeOnTimeline orders the pen, exporters serialise the hand.
 *
 * The adapters below accept the shapes those functions return and
 * normalise them into the em-space model canvas.ts draws, with a local
 * fallback for each so the page never sits blank.
 */

import './style.css';
import { starterHand, layoutSentence, writeOnTimeline, exporters, normalizeGlyph } from '../index';
import {
  INK_BLUE,
  INK_BLACK,
  canvasCssSize,
  connectorStroke,
  drawBaselines,
  drawPadGuides,
  drawPenTip,
  drawPlacements,
  drawStroke,
  fitCanvas,
  joinable,
  partialStroke,
  placedStroke,
  placementsBBox,
  strokeLength,
  toEms,
  type InkPoint,
  type Placement,
  type Stroke,
  type Transform,
} from './canvas';

/* The core's exact signatures are its own business; call through any. */
const coreStarter = starterHand as unknown as (...args: unknown[]) => unknown;
const coreLayout = layoutSentence as unknown as (...args: unknown[]) => unknown;
const coreTimeline = writeOnTimeline as unknown as (...args: unknown[]) => unknown;
const coreNormalize = normalizeGlyph as unknown as (...args: unknown[]) => unknown;
const coreExporters = (exporters ?? {}) as unknown as Record<string, unknown>;

/* ── the hand, in this page's terms ────────────────────────────────── */

interface Variant {
  id: string;
  char: string;
  strokes: Stroke[]; // normalised: ~1em tall, left edge x=0, top y=0
  width: number; // advance in ems, tracking excluded
}

interface Hand {
  name: string;
  glyphs: Record<string, Variant[]>;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function extractPoints(raw: unknown): Stroke {
  if (!Array.isArray(raw)) return [];
  const pts: Stroke = [];
  for (const p of raw) {
    if (Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') {
      pts.push({ x: p[0], y: p[1], pressure: num(p[2]), t: num(p[3]) });
    } else if (isObj(p) && num(p.x) !== undefined && num(p.y) !== undefined) {
      pts.push({
        x: p.x as number,
        y: p.y as number,
        pressure: num(p.pressure) ?? num(p.p),
        t: num(p.t) ?? num(p.time),
      });
    }
  }
  return pts;
}

function extractStrokes(raw: unknown): Stroke[] {
  if (isObj(raw)) {
    for (const key of ['strokes', 'paths', 'lines', 'penStrokes']) {
      if (Array.isArray(raw[key])) return extractStrokes(raw[key]);
    }
    if (Array.isArray(raw.points)) return [extractPoints(raw.points)].filter((s) => s.length);
    return [];
  }
  if (!Array.isArray(raw) || !raw.length) return [];
  const first = raw[0];
  const looksLikePoint =
    (Array.isArray(first) && typeof first[0] === 'number') ||
    (isObj(first) && num(first.x) !== undefined);
  if (looksLikePoint) {
    const pts = extractPoints(raw);
    return pts.length ? [pts] : [];
  }
  return raw
    .map((s) => (isObj(s) && Array.isArray(s.points) ? extractPoints(s.points) : extractPoints(s)))
    .filter((s) => s.length);
}

let variantSeq = 0;

/** Put any variant-shaped thing into normalised em space. */
function normalizeVariant(raw: unknown, char: string): Variant | null {
  const strokes = extractStrokes(raw);
  if (!strokes.length) return null;
  const meta = isObj(raw) ? raw : {};

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const s of strokes)
    for (const p of s) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  const bw = Math.max(0.001, maxX - minX);
  const bh = Math.max(0.001, maxY - minY);
  const units = num(meta.unitsPerEm) ?? num(meta.emSize) ?? num(meta.upm);
  const baseline = num(meta.baseline);

  let map: (p: InkPoint) => InkPoint;
  let widthEm: number;
  if (baseline !== undefined && units) {
    // Declared metrics: baseline sits at y=1 in our space.
    map = (p) => ({ ...p, x: (p.x - minX) / units, y: 1 - (baseline - p.y) / units });
    widthEm = bw / units;
  } else if (bh <= 1.7 && minY >= -0.65 && maxY <= 1.75) {
    // Already normalised. Two conventions exist: top=0/baseline≈1, and
    // baseline=0 with y growing up into negatives. Tell them apart.
    const baselineZero = maxY <= 0.08 && minY < -0.3;
    map = (p) => ({ ...p, x: p.x - minX, y: baselineZero ? p.y + 1 : p.y });
    widthEm = bw;
  } else {
    // Raw capture pixels: scale height to 1em, keep the aspect.
    map = (p) => ({ ...p, x: (p.x - minX) / bh, y: (p.y - minY) / bh });
    widthEm = bw / bh;
  }

  const declared = num(meta.width) ?? num(meta.advance) ?? num(meta.advanceWidth);
  if (declared !== undefined) {
    widthEm = declared > 3 ? declared / (units ?? bh) : declared;
  }
  return {
    id: typeof meta.id === 'string' ? meta.id : `${char}#${++variantSeq}`,
    char,
    strokes: strokes.map((s) => s.map(map)),
    width: clamp(widthEm + 0.04, 0.14, 1.15),
  };
}

/** Accept a hand in any of its plausible wrappings; null if it isn't one. */
function normalizeHand(raw: unknown): Hand | null {
  if (!isObj(raw) && !(raw instanceof Map)) return null;
  let record: Record<string, unknown> | null = null;
  let name = 'my hand';
  if (raw instanceof Map) {
    record = Object.fromEntries(raw as Map<string, unknown>);
  } else if (isObj(raw)) {
    if (typeof raw.name === 'string') name = raw.name;
    for (const key of ['glyphs', 'variants', 'characters', 'samples', 'letters']) {
      if (isObj(raw[key])) {
        record = raw[key] as Record<string, unknown>;
        break;
      }
      if (raw[key] instanceof Map) {
        record = Object.fromEntries(raw[key] as Map<string, unknown>);
        break;
      }
    }
    if (!record) record = raw; // keyed by character at the top level
  }
  if (!record) return null;

  const glyphs: Record<string, Variant[]> = {};
  let total = 0;
  for (const [char, value] of Object.entries(record)) {
    if (char.length > 2 || !Array.isArray(value)) continue;
    const variants = value
      .map((v) => normalizeVariant(v, char))
      .filter((v): v is Variant => v !== null);
    if (variants.length) {
      glyphs[char] = variants;
      total += variants.length;
    }
  }
  return total ? { name, glyphs } : null;
}

function loadStarter(): Hand {
  try {
    const raw = typeof starterHand === 'function' ? coreStarter() : starterHand;
    const hand = normalizeHand(raw);
    if (hand) return hand;
  } catch {
    /* fall through to an empty hand */
  }
  return { name: 'my hand', glyphs: {} };
}

const handVariantCount = (hand: Hand) =>
  Object.values(hand.glyphs).reduce((n, v) => n + v.length, 0);

/* ── seeded picking (fallback layout) ──────────────────────────────── */

function hash32(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TRACKING = 0.07;
const SPACE_W = 0.34;
const LINE_H = 1.55;

function pickVariant(
  hand: Hand,
  char: string,
  seed: number,
  occurrence: number,
  prevId?: string,
): Variant | null {
  const list =
    hand.glyphs[char] ?? hand.glyphs[char.toLowerCase()] ?? hand.glyphs[char.toUpperCase()];
  if (!list?.length) return null;
  let idx = hash32(`${seed}:${char}:${occurrence}`) % list.length;
  if (list.length > 1 && list[idx]!.id === prevId) idx = (idx + 1) % list.length;
  return list[idx]!;
}

function advanceOf(hand: Hand, char: string): number {
  if (char === ' ') return SPACE_W;
  const list = hand.glyphs[char];
  if (!list?.length) return 0.46;
  return list.reduce((a, v) => a + v.width, 0) / list.length + TRACKING;
}

function layoutLocal(hand: Hand, text: string, seed: number, maxWidthEm: number): Placement[] {
  const placements: Placement[] = [];
  const occurrences = new Map<string, number>();
  const prevByChar = new Map<string, string>();
  let x = 0;
  let line = 0;

  const placeChar = (char: string) => {
    const occ = occurrences.get(char) ?? 0;
    occurrences.set(char, occ + 1);
    const variant = char === ' ' ? null : pickVariant(hand, char, seed, occ, prevByChar.get(char));
    if (variant) prevByChar.set(char, variant.id);
    const width = char === ' ' ? SPACE_W : variant ? variant.width + TRACKING : 0.46;
    placements.push({
      char,
      x,
      y: line * LINE_H + 1,
      width,
      strokes: variant?.strokes ?? [],
      variantId: variant?.id,
      missing: char !== ' ' && !variant,
    });
    x += width;
  };

  for (const token of text.split(/(\s+)/)) {
    if (!token) continue;
    if (/^\s+$/.test(token)) {
      for (const ch of token) {
        if (ch === '\n') {
          line++;
          x = 0;
          placements.push({ char: '\n', x: 0, y: line * LINE_H + 1, width: 0, strokes: [] });
        } else if (x > 0) placeChar(' ');
      }
      continue;
    }
    const wordWidth = [...token].reduce((a, ch) => a + advanceOf(hand, ch), 0);
    if (x > 0 && x + wordWidth > maxWidthEm && wordWidth <= maxWidthEm) {
      line++;
      x = 0;
    }
    for (const ch of token) {
      if (x > 0 && x + advanceOf(hand, ch) > maxWidthEm + 0.001) {
        line++;
        x = 0;
      }
      placeChar(ch);
    }
  }
  return placements;
}

/* ── core layout adapter ───────────────────────────────────────────── */

let lastCoreLayout: unknown = null;
let lastLayoutSize = 48;

/** Our hand in the core's stroke wrapping ({points} or bare arrays). */
function coreHand(hand: Hand, shape: 'points' | 'arrays'): unknown {
  const glyphs: Record<string, unknown[]> = {};
  for (const [char, variants] of Object.entries(hand.glyphs)) {
    glyphs[char] = variants.map((v) => ({
      id: v.id,
      char: v.char,
      width: v.width,
      strokes: shape === 'points' ? v.strokes.map((points) => ({ points })) : v.strokes,
    }));
  }
  return { name: hand.name, glyphs };
}

function placementsFromCore(
  raw: unknown,
  hand: Hand,
  text: string,
  seed: number,
): Placement[] | null {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)) {
    for (const key of ['placements', 'glyphs', 'items', 'letters', 'characters', 'chars']) {
      if (Array.isArray(raw[key])) {
        list = raw[key] as unknown[];
        break;
      }
    }
    if (!list && Array.isArray(raw.lines)) {
      list = [];
      for (const line of raw.lines as unknown[]) {
        if (Array.isArray(line)) list.push(...line);
        else if (isObj(line)) {
          const inner = line.glyphs ?? line.placements ?? line.items ?? line.letters;
          if (Array.isArray(inner)) {
            for (const item of inner) {
              list.push(
                isObj(item) && item.y === undefined && item.baseline === undefined
                  ? { ...item, y: num(line.y) ?? num(line.baseline) }
                  : item,
              );
            }
          }
        }
      }
    }
  }
  if (!list?.length) return null;

  const layoutSize = isObj(raw) ? num(raw.size) : undefined;
  const placements: Placement[] = [];
  let cursor = 0;
  list.forEach((item, i) => {
    if (!isObj(item)) return;
    const char =
      typeof item.char === 'string'
        ? item.char
        : typeof item.character === 'string'
          ? item.character
          : typeof item.text === 'string' && (item.text as string).length === 1
            ? (item.text as string)
            : (text[i] ?? '');
    if (!char) return;
    // The core layout's own shape: strokes already transformed into
    // output units (size per x-height), x/y on the baseline. Convert
    // back to glyph-local ems so canvas.ts has one model to draw;
    // lean, scale jitter and baseline wander survive the round trip.
    const absStrokes = extractStrokes(item.strokes);
    if (
      layoutSize &&
      layoutSize > 3 &&
      absStrokes.length &&
      num(item.x) !== undefined &&
      num(item.y) !== undefined
    ) {
      const ix = item.x as number;
      const iy = item.y as number;
      const advance = num(item.advance) ?? num(item.width) ?? layoutSize * 0.55;
      placements.push({
        char,
        x: ix / layoutSize,
        y: iy / layoutSize,
        width: advance / layoutSize,
        strokes: absStrokes.map((stroke) =>
          stroke.map((pt) => ({
            x: (pt.x - ix) / layoutSize,
            y: (pt.y - iy) / layoutSize + 1,
            pressure: pt.pressure,
            t: pt.t,
          })),
        ),
        variantId:
          isObj(item.variant) && typeof item.variant.id === 'string'
            ? item.variant.id
            : `${char}#${num(item.variantIndex) ?? i}`,
        missing: false,
      });
      cursor = ix / layoutSize + advance / layoutSize;
      return;
    }
    const variantRaw = item.variant ?? item.glyph ?? item.sample;
    let variant =
      variantRaw !== undefined && variantRaw !== null ? normalizeVariant(variantRaw, char) : null;
    if (!variant && Array.isArray(item.strokes)) variant = normalizeVariant(item, char);
    if (!variant && char.trim()) {
      const idx = num(item.variantIndex) ?? num(item.index);
      const pool = hand.glyphs[char];
      if (pool?.length)
        variant =
          pool[
            (idx !== undefined ? Math.abs(Math.floor(idx)) : hash32(`${seed}:${char}:${i}`)) %
              pool.length
          ]!;
    }
    // Spaces and untaught letters land here — no strokes to convert,
    // but their box is still in the layout's units. Convert it like
    // any other, or one missing glyph inflates the sentence's bounds
    // by the layout size and the sheet shrinks everything to fit.
    const width =
      toEms(num(item.width) ?? num(item.advance) ?? num(item.advanceWidth), layoutSize) ??
      (variant ? variant.width + TRACKING : char === ' ' ? SPACE_W : 0.46);
    const x = toEms(num(item.x) ?? num(item.left), layoutSize) ?? cursor;
    const y = toEms(num(item.y) ?? num(item.baseline) ?? num(item.top), layoutSize) ?? 1;
    const rot = num(item.rotation) ?? num(item.angle);
    placements.push({
      char,
      x,
      y,
      width,
      strokes: variant?.strokes ?? [],
      variantId: variant?.id,
      rotation:
        rot === undefined ? undefined : Math.abs(rot) > Math.PI * 2 ? (rot * Math.PI) / 180 : rot,
      missing: !!char.trim() && !variant,
    });
    cursor = x + width;
  });

  if (isObj(raw) && Array.isArray(raw.connections) && layoutSize && layoutSize > 3) {
    const byTextIndex = new Map<number, Placement>();
    list.forEach((item, i) => {
      if (isObj(item) && placements[i]) byTextIndex.set(num(item.index) ?? i, placements[i]);
    });
    for (const conn of raw.connections as unknown[]) {
      if (!isObj(conn)) continue;
      const target = byTextIndex.get(num(conn.toIndex) ?? -1);
      const strokes = extractStrokes(conn.stroke ?? conn.strokes ?? conn.points);
      if (target && strokes.length) {
        target.joinStroke = strokes[0]!.map((pt) => ({
          x: pt.x / layoutSize,
          y: pt.y / layoutSize,
          pressure: pt.pressure,
          t: pt.t,
        }));
      }
    }
  }

  const expected = [...text].filter((c) => c.trim()).length;
  const got = placements.filter((p) => p.char.trim()).length;
  if (!expected || got < expected * 0.6) return null;

  // Pixel-space layouts: rescale to ems using the median advance.
  if (layoutSize && layoutSize > 3) {
    lastLayoutSize = layoutSize;
    return placements;
  }
  const widths = placements
    .map((p) => p.width)
    .filter((w) => w > 0)
    .sort((a, b) => a - b);
  const median = widths[Math.floor(widths.length / 2)] ?? 0;
  if (median > 3) {
    const em = median / 0.55;
    for (const p of placements) {
      p.x /= em;
      p.y /= em;
      p.width /= em;
    }
  }
  return placements;
}

/** Re-wrap a single-line layout into notebook lines, breaking at spaces. */
function rewrap(placements: Placement[], maxWidthEm: number): Placement[] {
  const box = placementsBBox(placements, false);
  if (box.maxX - box.minX <= maxWidthEm * 1.15) return placements;
  const words: Placement[][] = [[]];
  for (const p of placements) {
    if (p.char === ' ' || p.char === '\n') words.push([]);
    else words[words.length - 1]!.push(p);
  }
  const out: Placement[] = [];
  let line = 0;
  let x = 0;
  for (const word of words) {
    if (!word.length) continue;
    const w = word.reduce((a, p) => a + p.width, 0);
    if (x > 0 && x + w > maxWidthEm) {
      line++;
      x = 0;
    }
    const baseY = Math.min(...word.map((p) => p.y));
    const startX = Math.min(...word.map((p) => p.x));
    for (const p of word) {
      const movedX = x + (p.x - startX);
      const movedY = line * LINE_H + 1 + (p.y - baseY);
      out.push({
        ...p,
        x: movedX,
        y: movedY,
        // Joining strokes are absolute, so they move with their glyph
        // or they stay behind on the line the layout first gave them.
        joinStroke: p.joinStroke?.map((pt) => ({
          ...pt,
          x: pt.x + (movedX - p.x),
          y: pt.y + (movedY - p.y),
        })),
      });
    }
    x += w + SPACE_W;
    out.push({ char: ' ', x: x - SPACE_W, y: line * LINE_H + 1, width: SPACE_W, strokes: [] });
  }
  return out;
}

function layout(
  hand: Hand,
  text: string,
  seed: number,
  maxWidthEm: number,
  connections: boolean,
): Placement[] {
  const opts = {
    seed,
    connections,
    join: connections,
    lineHeight: LINE_H,
    size: 48,
    lineWidth: maxWidthEm * 48,
    maxWidth: maxWidthEm,
    maxWidthEm,
  };
  const attempts: unknown[][] = [
    [coreHand(hand, 'points'), text, opts],
    [coreHand(hand, 'arrays'), text, opts],
    [hand, text, opts],
    [text, hand, opts],
  ];
  for (const args of attempts) {
    try {
      const raw = coreLayout(...args);
      const placements = placementsFromCore(raw, hand, text, seed);
      if (placements) {
        lastCoreLayout = raw;
        return rewrap(placements, maxWidthEm);
      }
    } catch {
      /* try the next signature */
    }
  }
  lastCoreLayout = null;
  return layoutLocal(hand, text, seed, maxWidthEm);
}

/* ── write-on timeline ─────────────────────────────────────────────── */

interface Segment {
  points: Stroke; // em space, absolute
  start: number; // ms
  duration: number; // ms
  char: string;
}

function timelineLocal(placements: Placement[], connections: boolean): Segment[] {
  const segments: Segment[] = [];
  let t = 0;
  placements.forEach((pl, i) => {
    const prev = placements[i - 1];
    if (connections && prev && joinable(prev, pl)) {
      const c = pl.joinStroke ?? connectorStroke(prev, pl);
      if (c) {
        segments.push({ points: c, start: t, duration: 110, char: '' });
        t += 110;
      }
    }
    if (pl.char === ' ') {
      t += 150;
      return;
    }
    if (pl.char === '\n') {
      t += 220;
      return;
    }
    pl.strokes.forEach((stroke, si) => {
      const pts = placedStroke(pl, stroke);
      const recorded =
        stroke.length > 1 && stroke.every((p) => p.t !== undefined)
          ? stroke[stroke.length - 1]!.t! - stroke[0]!.t!
          : 0;
      const duration =
        recorded > 30 ? clamp(recorded, 60, 950) : clamp(strokeLength(pts) * 300, 80, 680);
      segments.push({ points: pts, start: t, duration, char: pl.char });
      t += duration + (si < pl.strokes.length - 1 ? 75 : 0);
    });
    t += /[.!?]/.test(pl.char) ? 300 : /[,;:]/.test(pl.char) ? 190 : 105;
  });
  return segments;
}

function segmentsFromCore(raw: unknown, placements: Placement[]): Segment[] | null {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) list = raw;
  else if (isObj(raw)) {
    for (const key of ['segments', 'events', 'strokes', 'timeline', 'items', 'steps']) {
      if (Array.isArray(raw[key])) {
        list = raw[key] as unknown[];
        break;
      }
    }
  }
  if (!list?.length) return null;

  const segments: Segment[] = [];
  for (const item of list) {
    if (!isObj(item)) continue;
    let points: Stroke = [];
    const direct = extractStrokes(item.points ?? item.stroke ?? item.path ?? item);
    if (direct.length) points = direct.flat();
    const plIdx = num(item.placementIndex) ?? num(item.glyphIndex) ?? num(item.index);
    const stIdx = num(item.strokeIndex) ?? 0;
    if (!points.length && plIdx !== undefined && placements[plIdx]) {
      const pl = placements[plIdx];
      const stroke = pl.strokes[stIdx] ?? pl.strokes[0];
      if (stroke) points = placedStroke(pl, stroke);
    }
    if (!points.length) continue;
    // Points in glyph-local space need their placement offset.
    const ox = num(item.x) ?? (plIdx !== undefined ? placements[plIdx]?.x : undefined);
    const oy =
      num(item.y) ?? num(item.baseline) ?? (plIdx !== undefined ? placements[plIdx]?.y : undefined);
    const local =
      Math.max(...points.map((p) => Math.abs(p.x))) < 2.2 &&
      Math.max(...points.map((p) => Math.abs(p.y))) < 2.2;
    if (local && ox !== undefined && oy !== undefined && (ox > 0.01 || oy > 0.01)) {
      points = points.map((p) => ({ ...p, x: p.x + ox, y: p.y + oy - 1 }));
    }
    const maxAbs = Math.max(...points.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
    if (maxAbs > 30) {
      const k = lastLayoutSize || 48;
      points = points.map((p) => ({ ...p, x: p.x / k, y: p.y / k }));
    }
    const start = num(item.startAt) ?? num(item.start) ?? num(item.delay) ?? num(item.at) ?? 0;
    const duration =
      num(item.duration) ?? num(item.dur) ?? clamp(strokeLength(points) * 300, 80, 680);
    segments.push({
      points,
      start,
      duration,
      char: item.kind === 'connection' ? '' : typeof item.char === 'string' ? item.char : '',
    });
  }
  if (!segments.length) return null;

  // Seconds rather than milliseconds?
  const total = Math.max(...segments.map((s) => s.start + s.duration));
  if (total > 0 && total < 40)
    for (const s of segments) {
      s.start *= 1000;
      s.duration *= 1000;
    }
  if (total > 60000) {
    const k = 60000 / total;
    for (const s of segments) {
      s.start *= k;
      s.duration *= k;
    }
  }
  segments.sort((a, b) => a.start - b.start);
  return segments;
}

function buildTimeline(
  hand: Hand,
  text: string,
  placements: Placement[],
  seed: number,
  connections: boolean,
): Segment[] {
  const opts = { seed, connections, join: connections, speed: 1 };
  const attempts: unknown[][] = [
    [lastCoreLayout, opts],
    [lastCoreLayout, 1],
    [hand, text, opts],
    [placements, opts],
  ];
  const want = placementsBBox(placements, connections);
  const wantW = Math.max(0.5, want.maxX - want.minX);
  for (const args of attempts) {
    if (args[0] === null || args[0] === undefined) continue;
    try {
      const segments = segmentsFromCore(coreTimeline(...args), placements);
      if (!segments) continue;
      const xs = segments.flatMap((s) => s.points.map((p) => p.x));
      const spread = Math.max(...xs) - Math.min(...xs);
      // A timeline that collapses the sentence into one glyph's worth of
      // space is in local coordinates we couldn't place — don't trust it.
      if (spread >= wantW * 0.45 || placements.filter((p) => p.strokes.length).length <= 1) {
        // Graft the joining strokes in if the core didn't draw them.
        if (connections && !segments.some((s) => s.char === '')) {
          const joins = timelineLocal(placements, true).filter((s) => s.char === '');
          if (joins.length) {
            const merged = [...segments, ...joins].sort((a, b) => a.start - b.start);
            return merged;
          }
        }
        return segments;
      }
    } catch {
      /* next signature */
    }
  }
  return timelineLocal(placements, connections);
}

/* ── page state ────────────────────────────────────────────────────── */

const SEQUENCE =
  'etaoinsrhldcumwfgypbvkxjqz' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + '0123456789' + ".,!?'-:;()";
const TARGET_SAMPLES = 5;
const STORE_KEY = 'untype-paper-v1';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const pad = $<HTMLCanvasElement>('pad');
const sheet = $<HTMLCanvasElement>('sheet');
const sentenceEl = $<HTMLTextAreaElement>('sentence');
const statusEl = $('status');

interface Settings {
  text: string;
  seed: number;
  connections: boolean;
  ink: string;
  size: number;
  pace: number;
}

let hand: Hand = loadStarter();
let userCounts: Record<string, number> = {};
let settings: Settings = {
  text: sentenceEl.value,
  seed: 7,
  connections: true,
  ink: INK_BLUE,
  size: 52,
  pace: 1,
};
let currentChar = 'e';
let placements: Placement[] = [];
let handVersion = 0;

function persist(): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ hand, userCounts, settings }));
  } catch {
    /* private mode, file:// — the page still works */
  }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const savedHand = normalizeHand(saved.hand);
    if (savedHand && handVariantCount(savedHand) >= handVariantCount(hand)) hand = savedHand;
    if (isObj(saved.userCounts)) {
      for (const [k, v] of Object.entries(saved.userCounts)) {
        if (typeof v === 'number') userCounts[k] = v;
      }
    }
    if (isObj(saved.settings)) settings = { ...settings, ...(saved.settings as Partial<Settings>) };
  } catch {
    /* corrupted save — start from the starter hand */
  }
}

let statusTimer = 0;
function status(message: string): void {
  statusEl.textContent = message;
  statusEl.classList.add('show');
  window.clearTimeout(statusTimer);
  statusTimer = window.setTimeout(() => statusEl.classList.remove('show'), 3400);
}

function download(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* ── the sheet ─────────────────────────────────────────────────────── */

let sheetTransform: Transform = { scale: settings.size, ox: 24, oy: 24 };

function renderSheet(): void {
  stopAnimation(false);
  const { w } = canvasCssSize(sheet);
  const maxWidthEm = clamp((w - 52) / settings.size, 5, 24);
  placements = layout(hand, settings.text, settings.seed, maxWidthEm, settings.connections);

  const box = placementsBBox(placements, settings.connections);
  const boxW = Math.max(0.6, box.maxX - box.minX);
  const boxH = Math.max(1, box.maxY - box.minY);
  const scale = Math.min(settings.size, (w - 48) / boxW);
  const height = clamp(boxH * scale + 46, 150, 680);
  const ctx = fitCanvas(sheet, height);
  sheetTransform = {
    scale,
    ox: 24 - box.minX * scale,
    oy: 23 - box.minY * scale,
  };
  drawBaselines(ctx, placements, sheetTransform, w);
  drawPlacements(ctx, placements, sheetTransform, {
    ink: settings.ink,
    connections: settings.connections,
  });
  updateStats(box);
  $('play-progress').style.width = '0%';
}

function updateStats(box?: ReturnType<typeof placementsBBox>): void {
  const letters = placements.filter((p) => p.char.trim());
  const lines = new Set(letters.map((p) => Math.round(p.y * 2) / 2)).size;
  const missing = [...new Set(letters.filter((p) => p.missing).map((p) => p.char))];
  const repeats = letters.filter(
    (p, i) => i > 0 && p.char === letters[i - 1]!.char && p.variantId,
  ).length;
  const parts = [
    `${letters.length} letter${letters.length === 1 ? '' : 's'}`,
    `${Math.max(1, lines)} line${lines === 1 ? '' : 's'}`,
    `seed ${settings.seed}`,
  ];
  if (repeats) parts.push('no repeat uses the same sample twice');
  void box;
  $('stats').innerHTML =
    parts.join(' · ') +
    (missing.length
      ? ` · <span class="missing">in pencil, not yet taught: ${missing.map(escapeHtml).join(' ')}</span>`
      : '');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/* ── write-on playback ─────────────────────────────────────────────── */

interface Playback {
  segments: Segment[];
  total: number;
  raf: number;
  startedAt: number; // performance.now() when (re)started
  elapsedBase: number; // ms already played before this stretch
  playing: boolean;
}

let playback: Playback | null = null;
const playBtn = $<HTMLButtonElement>('play');

function drawPlaybackFrame(elapsed: number): void {
  if (!playback) return;
  const { w, h } = canvasCssSize(sheet);
  const ctx = fitCanvas(sheet, h);
  drawBaselines(ctx, placements, sheetTransform, w);
  // Pencil placeholders are always there, waiting.
  for (const pl of placements) {
    if (pl.missing)
      drawPlacements(ctx, [pl], sheetTransform, { ink: settings.ink, connections: false });
  }
  let tip: InkPoint | null = null;
  for (const seg of playback.segments) {
    if (elapsed <= seg.start) break;
    const fraction = clamp((elapsed - seg.start) / Math.max(1, seg.duration), 0, 1);
    const pts = partialStroke(seg.points, fraction);
    drawStroke(ctx, pts, sheetTransform, settings.ink, seg.char === '' ? 0.92 : 1);
    if (fraction < 1 && pts.length) tip = pts[pts.length - 1]!;
  }
  if (tip) drawPenTip(ctx, tip, sheetTransform, settings.ink);
  $('play-progress').style.width = `${clamp((elapsed / playback.total) * 100, 0, 100)}%`;
}

function playbackTick(now: number): void {
  if (!playback?.playing) return;
  const elapsed = playback.elapsedBase + (now - playback.startedAt) * settings.pace;
  if (elapsed >= playback.total) {
    drawPlaybackFrame(playback.total);
    const done = playback;
    playback = null;
    playBtn.textContent = '↻ write it again';
    status(
      `written in ${(done.total / 1000).toFixed(1)}s of pen time — shuffle for a different hand.`,
    );
    return;
  }
  drawPlaybackFrame(elapsed);
  playback.raf = requestAnimationFrame(playbackTick);
}

function startPlayback(fromMs = 0): void {
  if (!placements.some((p) => p.strokes.length)) {
    status('nothing to write yet — train a letter or two first.');
    return;
  }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    renderSheet();
    status('reduced motion is on, so here it is all at once.');
    return;
  }
  const segments = buildTimeline(
    hand,
    settings.text,
    placements,
    settings.seed,
    settings.connections,
  );
  const total = Math.max(400, ...segments.map((s) => s.start + s.duration));
  playback = {
    segments,
    total,
    raf: 0,
    startedAt: performance.now(),
    elapsedBase: fromMs,
    playing: true,
  };
  playBtn.textContent = '❚❚ pause';
  drawPlaybackFrame(fromMs);
  playback.raf = requestAnimationFrame(playbackTick);
}

function stopAnimation(resetLabel = true): void {
  if (playback) cancelAnimationFrame(playback.raf);
  playback = null;
  if (resetLabel) playBtn.textContent = '▶ write it';
}

playBtn.addEventListener('click', () => {
  if (playback?.playing) {
    playback.elapsedBase += (performance.now() - playback.startedAt) * settings.pace;
    playback.playing = false;
    cancelAnimationFrame(playback.raf);
    playBtn.textContent = '▶ keep writing';
    return;
  }
  if (playback && !playback.playing) {
    playback.startedAt = performance.now();
    playback.playing = true;
    playBtn.textContent = '❚❚ pause';
    playback.raf = requestAnimationFrame(playbackTick);
    return;
  }
  startPlayback(0);
});

/* ── training pad ──────────────────────────────────────────────────── */

let padStrokes: Stroke[] = [];
let activeStroke: Stroke | null = null;
let activePointerId: number | null = null;
let padEpoch = 0;
let padGuide = { baseline: 234, capTop: 48, xHeight: 99 };

function drawPad(): void {
  const { w, h } = canvasCssSize(pad);
  const ctx = fitCanvas(pad, h);
  padGuide = drawPadGuides(ctx, w, h, currentChar, padStrokes.length > 0 || !!activeStroke);
  const tr: Transform = { scale: 52, ox: 0, oy: 0 };
  const toEm = (s: Stroke) => s.map((p) => ({ ...p, x: p.x / 52, y: p.y / 52 }));
  for (const s of padStrokes) drawStroke(ctx, toEm(s), tr, settings.ink);
  if (activeStroke) drawStroke(ctx, toEm(activeStroke), tr, settings.ink);
  updatePadButtons();
}

function updatePadButtons(): void {
  const has = padStrokes.length > 0;
  $<HTMLButtonElement>('save').disabled = !has;
  $<HTMLButtonElement>('save-next').disabled = !has;
  $<HTMLButtonElement>('undo').disabled = !has;
  $<HTMLButtonElement>('clear-pad').disabled = !has;
}

function padPoint(e: PointerEvent): InkPoint {
  const rect = pad.getBoundingClientRect();
  let pressure = e.pressure;
  if (!pressure || pressure <= 0) pressure = e.pointerType === 'pen' ? 0.45 : 0.5;
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
    pressure: clamp(pressure, 0.05, 1),
    t: Math.round(performance.now() - padEpoch),
  };
}

pad.addEventListener('pointerdown', (e) => {
  if (activePointerId !== null) return; // one pen at a time
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  activePointerId = e.pointerId;
  if (!padStrokes.length) padEpoch = performance.now();
  activeStroke = [padPoint(e)];
  pad.closest('.pad-wrap')?.classList.add('is-drawing');
  drawPad();
});

pad.addEventListener('pointermove', (e) => {
  if (e.pointerId !== activePointerId || !activeStroke) return;
  e.preventDefault();
  const events =
    typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents().length
      ? e.getCoalescedEvents()
      : [e];
  for (const ev of events) {
    const p = padPoint(ev);
    const last = activeStroke[activeStroke.length - 1]!;
    const dist = Math.hypot(p.x - last.x, p.y - last.y);
    if (dist < 1.1) continue;
    // Mouse and most touch report flat pressure; let speed stand in for
    // it — fast strokes thin out, slow ones pool, like a real nib.
    if (ev.pointerType !== 'pen' && (!ev.pressure || ev.pressure === 0.5)) {
      const dt = Math.max(1, (p.t ?? 0) - (last.t ?? 0));
      p.pressure = clamp(0.78 - (dist / dt) * 0.55, 0.22, 0.8);
    }
    // Smooth pressure so the nib doesn't jitter.
    p.pressure = (last.pressure ?? p.pressure!) * 0.45 + p.pressure! * 0.55;
    activeStroke.push(p);
  }
  drawPad();
});

function endStroke(e: PointerEvent): void {
  if (e.pointerId !== activePointerId) return;
  if (activeStroke?.length) padStrokes.push(activeStroke);
  activeStroke = null;
  activePointerId = null;
  pad.closest('.pad-wrap')?.classList.remove('is-drawing');
  drawPad();
}
pad.addEventListener('pointerup', endStroke);
pad.addEventListener('pointercancel', endStroke);
pad.addEventListener('contextmenu', (e) => e.preventDefault());

/** Pad pixels → normalised glyph, measured against the guides. */
function padStrokesNormalised(): { strokes: Stroke[]; width: number } {
  const guideH = Math.max(10, padGuide.baseline - padGuide.xHeight);
  const minX = Math.min(...padStrokes.flatMap((s) => s.map((p) => p.x)));
  const strokes = padStrokes.map((s) =>
    s.map((p) => ({
      x: (p.x - minX) / guideH,
      y: 1 - (padGuide.baseline - p.y) / guideH,
      pressure: p.pressure,
      t: p.t,
    })),
  );
  const width = Math.max(...strokes.flatMap((s) => s.map((p) => p.x)));
  return { strokes, width: clamp(width + 0.04, 0.14, 1.15) };
}

function saveVariant(): boolean {
  if (!padStrokes.length) {
    status(`draw a “${currentChar}” first — any version of it.`);
    return false;
  }
  const local = padStrokesNormalised();
  let variant: Variant | null = null;
  const candidate = { char: currentChar, strokes: local.strokes, width: local.width };
  const guided = { char: currentChar, top: padGuide.xHeight, baseline: padGuide.baseline };
  const attempts: unknown[][] = [
    [padStrokes.map((points) => ({ points })), guided],
    [padStrokes, guided],
    [candidate],
    [currentChar, local.strokes],
    [local.strokes],
  ];
  for (const args of attempts) {
    try {
      const result = coreNormalize(...args);
      const normalised = normalizeVariant(result, currentChar);
      // Keep the core's answer only if it kept the strokes recognisable.
      if (normalised && Math.abs(normalised.strokes.length - local.strokes.length) <= 1) {
        variant = normalised;
        break;
      }
    } catch {
      /* next signature */
    }
  }
  variant ??= {
    id: `${currentChar}#${Date.now().toString(36)}`,
    char: currentChar,
    strokes: local.strokes,
    width: local.width,
  };
  variant.id = `${currentChar}#${Date.now().toString(36)}-${(userCounts[currentChar] ?? 0) + 1}`;
  (hand.glyphs[currentChar] ??= []).push(variant);
  userCounts[currentChar] = (userCounts[currentChar] ?? 0) + 1;
  handVersion++;
  padStrokes = [];
  persist();
  drawPad();
  updatePrompt();
  updateCoverage();
  renderSheet();
  return true;
}

function nextChar(): string {
  const idx = SEQUENCE.indexOf(currentChar);
  if (idx === -1) {
    return [...SEQUENCE].find((c) => !(userCounts[c]! > 0)) ?? SEQUENCE[0]!;
  }
  // Prefer the next letter you haven't trained; wrap to plain sequence
  // once everything has at least one of yours.
  for (let step = 1; step <= SEQUENCE.length; step++) {
    const c = SEQUENCE[(idx + step) % SEQUENCE.length]!;
    if (!(userCounts[c]! > 0)) return c;
  }
  return SEQUENCE[(idx + 1) % SEQUENCE.length]!;
}

function setCurrentChar(char: string): void {
  currentChar = char;
  padStrokes = [];
  activeStroke = null;
  updatePrompt();
  updateCoverage();
  drawPad();
}

function updatePrompt(): void {
  $('prompt-letter').textContent = currentChar;
  const yours = userCounts[currentChar] ?? 0;
  const total = hand.glyphs[currentChar]?.length ?? 0;
  $('prompt-dots').innerHTML = Array.from({ length: TARGET_SAMPLES }, (_, i) =>
    i < yours ? '●' : '<span class="off">●</span>',
  ).join('');
  $('prompt-count').textContent =
    yours === 0
      ? total
        ? `${total} starter sample${total === 1 ? '' : 's'} — none of yours yet`
        : 'no samples yet'
      : `${yours} of yours · ${total} total${yours < TARGET_SAMPLES ? ` — ${TARGET_SAMPLES - yours} more is plenty` : ' — that letter knows itself'}`;
  $('pad-tag').textContent = yours ? `your “${currentChar}”, again` : 'your go';
}

$('save').addEventListener('click', () => {
  if (saveVariant()) status(`saved. another “${currentChar}” — make it a different one.`);
});
$('save-next').addEventListener('click', () => {
  if (!saveVariant()) return;
  const done = currentChar;
  setCurrentChar(nextChar());
  status(`“${done}” kept. now “${currentChar}”.`);
});
$('skip').addEventListener('click', () => {
  const skipped = currentChar;
  setCurrentChar(nextChar());
  status(`skipped “${skipped}” — it'll come back around.`);
});
$('undo').addEventListener('click', () => {
  padStrokes.pop();
  drawPad();
});
$('clear-pad').addEventListener('click', () => {
  padStrokes = [];
  drawPad();
});

$('free-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('free-char');
  const char = [...input.value.trim()][0];
  if (!char) {
    status('type a character first — ñ, €, your initial…');
    return;
  }
  input.value = '';
  setCurrentChar(char);
  status(`training “${char}”.`);
  pad.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

/* ── coverage grid ─────────────────────────────────────────────────── */

function updateCoverage(): void {
  const extra = Object.keys(hand.glyphs).filter((c) => !SEQUENCE.includes(c));
  const chars = [...SEQUENCE, ...extra];
  const grid = $('alphabet');
  grid.innerHTML = '';
  for (const char of chars) {
    const total = hand.glyphs[char]?.length ?? 0;
    const yours = userCounts[char] ?? 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [
      yours ? 'has-yours' : total ? 'has-starter' : '',
      char === currentChar ? 'current' : '',
    ]
      .join(' ')
      .trim();
    btn.innerHTML = `${escapeHtml(char)}${total ? `<small>${total}</small>` : ''}`;
    btn.title = yours
      ? `“${char}” — ${yours} of yours, ${total} total. Tap to train more.`
      : total
        ? `“${char}” — ${total} starter samples. Tap to make it yours.`
        : `“${char}” — not taught yet. Tap to train it.`;
    btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('click', () => setCurrentChar(char));
    grid.appendChild(btn);
  }
  const trained = [...SEQUENCE].filter((c) => (userCounts[c] ?? 0) > 0).length;
  const pct = Math.round((trained / SEQUENCE.length) * 100);
  $('coverage-summary').textContent =
    `${trained} of ${SEQUENCE.length} letters in your hand · ${handVariantCount(hand)} samples kept`;
  $('coverage-bar').style.width = `${pct}%`;
  $('coverage-bar-wrap').setAttribute('aria-valuenow', String(pct));
}

/* ── composer controls ─────────────────────────────────────────────── */

let renderTimer = 0;
function queueRender(): void {
  window.clearTimeout(renderTimer);
  renderTimer = window.setTimeout(() => {
    renderSheet();
    persist();
  }, 90);
}

sentenceEl.addEventListener('input', () => {
  settings.text = sentenceEl.value;
  queueRender();
});

document.querySelectorAll<HTMLButtonElement>('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    settings.text = chip.dataset.text ?? '';
    sentenceEl.value = settings.text;
    renderSheet();
    persist();
    startPlayback(0);
  });
});

const seedInput = $<HTMLInputElement>('seed');
seedInput.addEventListener('change', () => {
  const value = Math.floor(Number(seedInput.value));
  if (Number.isFinite(value)) {
    settings.seed = value;
    renderSheet();
    persist();
  }
  seedInput.value = String(settings.seed);
});

$('shuffle').addEventListener('click', () => {
  settings.seed = 1 + Math.floor(Math.random() * 99999);
  seedInput.value = String(settings.seed);
  renderSheet();
  persist();
  status(`seed ${settings.seed} — different samples, same hand.`);
});

const connectionsEl = $<HTMLInputElement>('connections');
connectionsEl.addEventListener('change', () => {
  settings.connections = connectionsEl.checked;
  renderSheet();
  persist();
  status(
    settings.connections ? 'letters joined up.' : 'letters standing apart, like polite strangers.',
  );
});

function setInk(ink: string): void {
  settings.ink = ink;
  const blue = ink === INK_BLUE;
  $('ink-blue').classList.toggle('is-on', blue);
  $('ink-black').classList.toggle('is-on', !blue);
  $('ink-blue').setAttribute('aria-pressed', String(blue));
  $('ink-black').setAttribute('aria-pressed', String(!blue));
  drawPad();
  renderSheet();
  persist();
}
$('ink-blue').addEventListener('click', () => setInk(INK_BLUE));
$('ink-black').addEventListener('click', () => setInk(INK_BLACK));

const sizeEl = $<HTMLInputElement>('size');
sizeEl.addEventListener('input', () => {
  settings.size = Number(sizeEl.value);
  queueRender();
});

const paceEl = $<HTMLInputElement>('pace');
paceEl.addEventListener('input', () => {
  // Keep the pen where it is when the pace changes mid-sentence.
  if (playback?.playing) {
    playback.elapsedBase += (performance.now() - playback.startedAt) * settings.pace;
    playback.startedAt = performance.now();
  }
  settings.pace = Number(paceEl.value) / 100;
  $('pace-label').textContent = `${settings.pace.toFixed(1)}×`;
  persist();
});

/* ── export / import ───────────────────────────────────────────────── */

function exporterFn(pattern: RegExp): ((...args: unknown[]) => unknown) | null {
  for (const [key, value] of Object.entries(coreExporters)) {
    if (pattern.test(key) && typeof value === 'function') {
      return value as (...args: unknown[]) => unknown;
    }
  }
  return null;
}

function handAsJson(): string {
  const fn = exporterFn(/json/i) ?? exporterFn(/hand|serial/i);
  if (fn) {
    for (const args of [[coreHand(hand, 'points')], [hand], [hand.glyphs]]) {
      try {
        const out = fn(...args);
        if (typeof out === 'string' && out.trim().startsWith('{')) {
          JSON.parse(out); // must be real JSON
          return out;
        }
        if (isObj(out) && normalizeHand(out)) return JSON.stringify(out, null, 2);
      } catch {
        /* fall back to our own serialisation */
      }
    }
  }
  return JSON.stringify(
    { name: hand.name, format: 'untype-hand', version: 1, glyphs: hand.glyphs },
    null,
    2,
  );
}

$('export-json').addEventListener('click', () => {
  download('untype-hand.json', handAsJson(), 'application/json');
  status(`${handVariantCount(hand)} samples exported — your hand, in a file.`);
});

$<HTMLInputElement>('import-json').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    let imported: Hand | null = null;
    const fn = exporterFn(/import|parse|fromjson|load/i);
    if (fn) {
      for (const args of [[text], [JSON.parse(text)]]) {
        try {
          imported = normalizeHand(fn(...args));
          if (imported) break;
        } catch {
          /* try plain parsing */
        }
      }
    }
    imported ??= normalizeHand(JSON.parse(text));
    if (!imported) throw new Error('no glyphs found');

    let added = 0;
    for (const [char, variants] of Object.entries(imported.glyphs)) {
      const existing = (hand.glyphs[char] ??= []);
      const ids = new Set(existing.map((v) => v.id));
      for (const v of variants) {
        if (ids.has(v.id)) continue;
        existing.push(v);
        userCounts[char] = (userCounts[char] ?? 0) + 1;
        added++;
      }
    }
    handVersion++;
    persist();
    updatePrompt();
    updateCoverage();
    renderSheet();
    status(
      added
        ? `imported ${added} sample${added === 1 ? '' : 's'} — the hand just got richer.`
        : 'that hand is already here, sample for sample.',
    );
  } catch {
    status("couldn't read that file — it should be an untype hand JSON.");
  }
});

function sentenceAsSvg(): string {
  const fn = exporterFn(/sentence.*svg|svg.*sentence/i) ?? exporterFn(/^exportsvg$/i);
  if (fn && !settings.connections) {
    const opts = {
      seed: settings.seed,
      connections: settings.connections,
      ink: settings.ink,
      color: settings.ink,
      stroke: settings.ink,
      background: '#fdfbf2',
      title: settings.text,
      scale: 56,
      text: settings.text,
    };
    const emLayout = {
      text: settings.text,
      glyphs: placements.map((pl) => ({
        char: pl.char,
        x: pl.x,
        y: pl.y,
        width: pl.width,
        rotation: pl.rotation,
        variant: pl.strokes.length ? { char: pl.char, width: pl.width, strokes: pl.strokes } : null,
        strokes: pl.strokes,
      })),
    };
    for (const args of [
      [emLayout, opts],
      [hand, settings.text, opts],
      [placements, opts],
    ]) {
      if (args[0] === null || args[0] === undefined) continue;
      try {
        const out = fn(...args);
        if (typeof out === 'string' && out.includes('<svg')) return out;
      } catch {
        /* build our own below */
      }
    }
  }

  const scale = 56;
  const padPx = 30;
  const box = placementsBBox(placements, settings.connections);
  const w = Math.ceil((box.maxX - box.minX) * scale + padPx * 2);
  const h = Math.ceil((box.maxY - box.minY) * scale + padPx * 2);
  const X = (x: number) => (padPx + (x - box.minX) * scale).toFixed(1);
  const Y = (y: number) => (padPx + (y - box.minY) * scale).toFixed(1);
  const pathFor = (pts: Stroke) => {
    if (pts.length === 1) {
      const dot = pts[0]!;
      return `<circle cx="${X(dot.x)}" cy="${Y(dot.y)}" r="${(2 + (dot.pressure ?? 0.5) * 2).toFixed(1)}" fill="${settings.ink}"/>`;
    }
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x)} ${Y(p.y)}`).join(' ');
    const avgP = pts.reduce((a, p) => a + (p.pressure ?? 0.5), 0) / pts.length;
    const width = ((0.021 + avgP * 0.068) * scale).toFixed(2);
    return `<path d="${d}" fill="none" stroke="${settings.ink}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  };

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect width="${w}" height="${h}" fill="#fdfbf2"/>`,
  ];
  const baselines = [
    ...new Set(placements.filter((p) => p.char.trim()).map((p) => Math.round(p.y * 20) / 20)),
  ];
  for (const y of baselines) {
    parts.push(
      `<line x1="10" x2="${w - 10}" y1="${Y(y)}" y2="${Y(y)}" stroke="#c9d8e8" stroke-width="1"/>`,
    );
  }
  placements.forEach((pl, i) => {
    const prev = placements[i - 1];
    if (settings.connections && prev && joinable(prev, pl)) {
      const c = pl.joinStroke ?? connectorStroke(prev, pl);
      if (c) parts.push(pathFor(c));
    }
    if (!pl.strokes.length) {
      if (pl.char.trim()) {
        parts.push(
          `<text x="${X(pl.x)}" y="${Y(pl.y)}" font-family="cursive" font-size="${scale * 0.92}" fill="#9aa0a8">${escapeHtml(pl.char)}</text>`,
        );
      }
      return;
    }
    for (const s of pl.strokes) parts.push(pathFor(placedStroke(pl, s)));
  });
  parts.push('</svg>');
  return parts.join('\n');
}

$('export-svg').addEventListener('click', () => {
  if (!placements.length) {
    status('type a sentence first.');
    return;
  }
  download('untype-sentence.svg', sentenceAsSvg(), 'image/svg+xml');
  status('sentence saved as SVG — scale it as big as you like.');
});

$('reset-hand').addEventListener('click', () => {
  if (
    !window.confirm(
      'Start over? Your trained samples will be cleared and the starter hand restored. Export first if you want to keep them.',
    )
  )
    return;
  hand = loadStarter();
  userCounts = {};
  handVersion++;
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    /* ignore */
  }
  setCurrentChar('e');
  renderSheet();
  persist();
  status('fresh page. the starter hand is back; make it yours.');
});

/* ── keyboard, resize, init ────────────────────────────────────────── */

document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if (target.matches('input, textarea, select, button') || e.metaKey || e.ctrlKey || e.altKey)
    return;
  if (e.key === 'Enter') {
    e.preventDefault();
    $<HTMLButtonElement>('save-next').click();
  } else if (e.key.toLowerCase() === 's') {
    $<HTMLButtonElement>('skip').click();
  } else if (e.key.toLowerCase() === 'u') {
    padStrokes.pop();
    drawPad();
  }
});

let resizeTimer = 0;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    drawPad();
    renderSheet();
  }, 140);
});

function init(): void {
  restore();
  sentenceEl.value = settings.text;
  seedInput.value = String(settings.seed);
  connectionsEl.checked = settings.connections;
  sizeEl.value = String(settings.size);
  paceEl.value = String(Math.round(settings.pace * 100));
  $('pace-label').textContent = `${settings.pace.toFixed(1)}×`;
  const blue = settings.ink !== INK_BLACK;
  $('ink-blue').classList.toggle('is-on', blue);
  $('ink-black').classList.toggle('is-on', !blue);
  $('ink-blue').setAttribute('aria-pressed', String(blue));
  $('ink-black').setAttribute('aria-pressed', String(!blue));

  currentChar = [...SEQUENCE].find((c) => !(userCounts[c]! > 0)) ?? 'e';
  updatePrompt();
  updateCoverage();
  drawPad();
  renderSheet();
  void handVersion;
}

init();
