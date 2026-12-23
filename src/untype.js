// Untype — handwriting into a living typeface.
//
// A glyph is not one shape. It is every way you happened to write a letter:
// the stroke order, the wobble, the pressure, the slant. Untype keeps several
// samples ("variants") per character and picks a different one each time the
// character occurs, so a sentence never repeats itself exactly.
//
// Glyph space
// -----------
// All stored strokes live in "em" units relative to the x-height:
//   y = 0     top of a lowercase letter (x-height line)
//   y = 1     baseline
//   y = -0.38 ascender / capital height
//   y = 1.38  descender depth
//   x = 0     left edge of the glyph; width is measured in the same units
// A point is { x, y, w, pressure?, t? }: w is the pen width in em units,
// pressure is 0-1 if the pen reported it, and t is milliseconds from the
// start of the sample, for replay timing. Both are preserved as captured.
//
// This module is pure: no DOM, no canvas, no storage. Rendering is yours.

const TRACKING = 0.09; // space between glyphs, in em
const SPACE_WIDTH = 0.32;
const MIN_WIDTH = 0.16;

// ---------------------------------------------------------------------------
// Small deterministic RNG. Same seed + char + occurrence => same variant,
// every run, on every machine. Reshuffling is just choosing a new seed.
// ---------------------------------------------------------------------------

function hashString(str) {
  let h = 2166136261 >>> 0; // FNV-1a
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rngFrom(seed) {
  let a = hashString(String(seed)) || 1;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Starter hand
//
// Simple stroke polylines so the demo writes before it has been taught.
// Each letter gets three variants, made by nudging the base strokes —
// a little slant here, a little wobble there — the same kind of difference
// a real hand makes. The moment you save your own sample of a letter, the
// starters for that letter are retired and yours take over.
// ---------------------------------------------------------------------------

// "x,y x,y ; x,y ..." — semicolons separate strokes, in stroke order.
const STARTER_STROKES = {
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
  0: '0.27,-0.38 0.1,-0.26 0.04,0.26 0.11,0.84 0.3,1 0.46,0.82 0.5,0.24 0.43,-0.26 0.27,-0.38',
  1: '0.12,-0.18 0.3,-0.37 0.28,1;0.1,0.99 0.46,0.99',
  2: '0.08,-0.14 0.24,-0.37 0.42,-0.24 0.4,0.16 0.1,0.96 0.47,0.97',
  3: '0.08,-0.24 0.3,-0.37 0.44,-0.14 0.3,0.24 0.12,0.3;0.3,0.24 0.46,0.44 0.4,0.86 0.2,1 0.06,0.86',
  4: '0.36,-0.38 0.06,0.42 0.5,0.4;0.36,-0.38 0.36,1',
  5: '0.46,-0.36 0.12,-0.35 0.1,0.18 0.34,0.12 0.46,0.4 0.4,0.86 0.2,1 0.06,0.86',
  6: '0.42,-0.26 0.22,-0.36 0.09,0.08 0.06,0.66 0.18,0.97 0.38,0.96 0.47,0.66 0.36,0.34 0.14,0.36 0.07,0.62',
  7: '0.05,-0.36 0.48,-0.37 0.24,1',
  8: '0.27,-0.37 0.12,-0.26 0.14,0.06 0.27,0.24 0.42,0.06 0.44,-0.26 0.27,-0.37;0.27,0.24 0.08,0.48 0.12,0.88 0.3,1 0.46,0.86 0.46,0.46 0.27,0.24',
  9: '0.14,0.78 0.32,0.98 0.45,0.56 0.48,-0.02 0.36,-0.34 0.16,-0.33 0.07,-0.04 0.18,0.28 0.4,0.26 0.47,-0.02',
  '.': '0.1,0.94 0.11,1',
  ',': '0.14,0.9 0.1,1.12 0.04,1.2',
  '!': '0.12,-0.36 0.12,0.62;0.12,0.94 0.13,1',
  '?': '0.06,-0.16 0.2,-0.37 0.4,-0.3 0.44,-0.02 0.28,0.24 0.26,0.5;0.26,0.94 0.27,1',
  "'": '0.12,-0.36 0.09,-0.12',
  '-': '0.03,0.48 0.32,0.46',
  ':': '0.11,0.28 0.12,0.34;0.11,0.94 0.12,1',
  ';': '0.11,0.28 0.12,0.34;0.14,0.9 0.1,1.12 0.04,1.2',
  '(': '0.3,-0.36 0.14,0 0.12,0.6 0.3,1',
  ')': '0.08,-0.36 0.24,0 0.26,0.6 0.08,1',
};

function parseStarter(spec) {
  return spec.split(';').map((stroke) =>
    stroke.trim().split(/\s+/).map((pair) => {
      const [x, y] = pair.split(',').map(Number);
      return { x, y, w: 0.055 };
    }),
  );
}

// One base letter, written three slightly different ways.
function starterVariants(char) {
  const base = parseStarter(STARTER_STROKES[char]);
  const variants = [];
  for (let v = 0; v < 3; v++) {
    const rand = rngFrom(`starter:${char}:${v}`);
    const slant = (rand() - 0.5) * 0.09;
    const scaleX = 0.93 + rand() * 0.14;
    const lift = (rand() - 0.5) * 0.03; // sits a hair higher or lower
    const pen = 0.047 + rand() * 0.018;
    const strokes = base.map((stroke) =>
      stroke.map((p) => ({
        x: round(p.x * scaleX + slant * (1 - p.y) + (rand() - 0.5) * 0.022),
        y: round(p.y + lift + (rand() - 0.5) * 0.022),
        w: round(pen * (0.88 + rand() * 0.24)),
      })),
    );
    variants.push(makeVariant(strokes, { id: `${char}#s${v}`, char, starter: true }));
  }
  return variants;
}

function round(n) {
  return Math.round(n * 1e6) / 1e6;
}

function makeVariant(strokes, extra = {}) {
  let maxX = 0;
  for (const stroke of strokes) {
    for (const p of stroke) if (p.x > maxX) maxX = p.x;
  }
  return { strokes, width: round(Math.max(MIN_WIDTH, maxX + 0.03)), ...extra };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Create an empty glyph store: no samples until you add some.
 * Pass { starters: true } to pre-fill it with the starter hand (three
 * variants per character), so a demo can write before it has been taught.
 * Your first sample of a character retires that character's starters.
 */
export function createGlyphStore(options = {}) {
  const store = { version: 1, glyphs: {}, nextId: 0 };
  if (options.starters) {
    for (const char of Object.keys(STARTER_STROKES)) {
      store.glyphs[char] = starterVariants(char);
    }
  }
  return store;
}

/**
 * Normalise raw strokes into glyph space.
 *
 * Two modes:
 *  - Guided: pass { top, baseline } — the y of the x-height line and the
 *    baseline in the same coordinates the strokes were captured in. This
 *    preserves ascenders and descenders: an "l" stays taller than an "e".
 *  - Unguided: the bounding box is scaled so its height is 1 em.
 *
 * Points may be { x, y, w?, t? } or [x, y]. Returns new strokes; the
 * input is never mutated. Pen widths (w) are scaled with the strokes.
 */
export function normaliseStrokes(strokes, options = {}) {
  const clean = (strokes || [])
    .map((stroke) =>
      (stroke || [])
        .map((p) => {
          if (Array.isArray(p)) return { x: p[0], y: p[1] };
          const point = { x: p.x, y: p.y };
          if (p.w != null) point.w = p.w;
          if (p.pressure != null) point.pressure = p.pressure;
          if (p.t != null) point.t = p.t;
          return point;
        })
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    )
    .filter((stroke) => stroke.length > 0);

  if (clean.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const stroke of clean) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  let scale;
  let originY;
  if (options.top != null && options.baseline != null && options.baseline !== options.top) {
    scale = 1 / (options.baseline - options.top);
    originY = options.top;
  } else if (options.normalised || options.normalized) {
    scale = 1;
    originY = 0;
  } else {
    const height = maxY - minY;
    scale = height > 0 ? 1 / height : 1;
    originY = minY;
  }

  return clean.map((stroke) =>
    stroke.map((p) => {
      const point = {
        x: round((p.x - minX) * scale),
        y: round((p.y - originY) * scale),
        w: round(
          p.w != null
            ? Math.max(0.012, p.w * scale)
            : p.pressure != null
              ? 0.025 + p.pressure * 0.055 // pressure becomes nib width
              : 0.055,
        ),
      };
      if (p.pressure != null) point.pressure = p.pressure;
      if (p.t != null) point.t = p.t;
      return point;
    }),
  );
}

/**
 * Add one handwritten sample of `char` to the store.
 *
 * `strokes` are raw captured strokes; pass the same guide options you would
 * give normaliseStrokes ({ top, baseline }) so ascenders survive, or pass
 * { normalised: true } if the strokes are already in glyph space.
 *
 * The first sample you save for a character retires its starter variants —
 * from then on, that letter is written in your hand only. Returns the
 * stored variant, or null if the sample was empty.
 */
export function addSample(store, char, strokes, options = {}) {
  if (!store || !char) return null;
  const key = String(char)[0];
  const normalised = normaliseStrokes(strokes, options);
  if (normalised.length === 0) return null;

  store.nextId = store.nextId || 0;
  const variant = makeVariant(normalised, { id: `${key}#${store.nextId++}`, char: key });
  const existing = store.glyphs[key] || [];
  const mine = existing.filter((v) => !v.starter);
  mine.push(variant);
  store.glyphs[key] = mine;
  return variant;
}

// Which glyph actually draws a character: itself, or its other case.
// Anything else is untaught, and says so rather than borrowing a shape.
function resolveGlyph(store, char) {
  if (store.glyphs[char]?.length) return char;
  const lower = char.toLowerCase();
  if (store.glyphs[lower]?.length) return lower;
  const upper = char.toUpperCase();
  if (store.glyphs[upper]?.length) return upper;
  return null;
}

/**
 * Pick the variant for a character.
 *
 * Two call shapes, same rule:
 *   pickVariant(store, char, seed, index)   // index = nth occurrence
 *   pickVariant(store, char, { seed, index, previousId })
 *
 * Deterministic: the same seed and occurrence always pick the same
 * variant. If `previousId` is given and there is a choice, the pick is
 * never that sample again — repetition is what gives fake handwriting away.
 * Returns the variant ({ id, char, strokes, width, index }), or null if
 * the character was never taught.
 */
export function pickVariant(store, char, seed = 1, index = 0) {
  if (!store || !char) return null;
  let previousId = null;
  if (seed && typeof seed === 'object') {
    previousId = seed.previousId ?? null;
    index = seed.index ?? index;
    seed = seed.seed ?? 1;
  }
  const glyph = resolveGlyph(store, String(char)[0]);
  if (!glyph) return null;
  const variants = store.glyphs[glyph];
  const rand = rngFrom(`${seed}|${glyph}|${index}`);
  let variantIndex = Math.floor(rand() * variants.length) % variants.length;
  if (variants.length > 1 && previousId != null && variants[variantIndex].id === previousId) {
    variantIndex = (variantIndex + 1) % variants.length;
  }
  return { ...variants[variantIndex], index: variantIndex, glyph };
}

// How long a sample takes to write: its own recorded timing if it has
// any, otherwise an estimate from how far the pen travels.
function variantDuration(variant) {
  let maxT = 0;
  let length = 0;
  for (const stroke of variant.strokes) {
    for (let i = 0; i < stroke.length; i++) {
      if (stroke[i].t != null && stroke[i].t > maxT) maxT = stroke[i].t;
      if (i > 0) length += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
    }
  }
  if (maxT > 0) return Math.max(60, maxT);
  return Math.min(520, Math.max(120, length * 160));
}

/**
 * Lay out a sentence: one placement per character, spaces included.
 *
 *   planSentence(store, text, seed)
 *   planSentence(store, text, { seed, letterSpacing, spaceWidth, speed })
 *
 * Each placement is { char, glyph, variant, variantIndex, x, y, width,
 * startAt, duration }: x/y/width in em units (y = 0 is the baseline),
 * startAt/duration in milliseconds for write-on playback (`speed`
 * multiplies the pace). `variant` is the chosen sample, or null for a
 * space or a character that was never taught — those still hold their
 * width open, so the gap shows where a letter should be. Consecutive
 * occurrences of the same letter never reuse a variant when more than
 * one is available. That is the whole point of the exercise.
 */
export function planSentence(store, text, seed = 1) {
  let letterSpacing = TRACKING;
  let spaceWidth = SPACE_WIDTH;
  let speed = 1;
  if (seed && typeof seed === 'object') {
    letterSpacing = seed.letterSpacing ?? letterSpacing;
    spaceWidth = seed.spaceWidth ?? spaceWidth;
    speed = seed.speed > 0 ? seed.speed : 1;
    seed = seed.seed ?? 1;
  }

  const placements = [];
  const occurrences = new Map(); // glyph -> how many times seen
  const lastUsed = new Map(); // glyph -> previous variantIndex
  let x = 0;
  let clock = 0; // ms, before speed is applied

  const push = (placement, advance, duration) => {
    placements.push({
      y: 0,
      ...placement,
      x: round(x),
      startAt: round(clock / speed),
      duration: round(duration / speed),
    });
    x += advance;
    clock += duration;
  };

  for (const char of String(text ?? '')) {
    if (char === ' ' || char === '\t') {
      push({ char: ' ', glyph: ' ', variant: null, variantIndex: -1, width: spaceWidth },
        spaceWidth, 160);
      continue;
    }
    if (char === '\n') {
      push({ char: '\n', glyph: '\n', variant: null, variantIndex: -1, width: 0 }, 0, 240);
      continue;
    }

    const glyph = resolveGlyph(store, char);
    if (!glyph) {
      push({ char, glyph: char, variant: null, variantIndex: -1, width: 0.45 },
        0.45 + letterSpacing, 200);
      continue;
    }

    const index = occurrences.get(glyph) || 0;
    occurrences.set(glyph, index + 1);

    const variants = store.glyphs[glyph];
    let variantIndex = pickVariant(store, glyph, seed, index).index;
    if (variants.length > 1 && variantIndex === lastUsed.get(glyph)) {
      variantIndex = (variantIndex + 1) % variants.length;
    }
    lastUsed.set(glyph, variantIndex);

    const variant = { ...variants[variantIndex], index: variantIndex, glyph };
    push(
      { char, glyph, variant, variantIndex, width: variant.width },
      variant.width + letterSpacing,
      variantDuration(variant),
    );
  }

  return placements;
}

// ---------------------------------------------------------------------------
// Export / import — your handwriting as a JSON file you can keep, share,
// or load into another page.
// ---------------------------------------------------------------------------

export function exportGlyphs(store) {
  return JSON.stringify(
    { app: 'untype', version: 1, nextId: store.nextId || 0, glyphs: store.glyphs },
    null,
    2,
  );
}

export function importGlyphs(json) {
  const data = typeof json === 'string' ? JSON.parse(json) : json;
  // Our wrapper, or a bare map of character -> samples.
  const glyphs = data?.glyphs ?? data;
  if (!glyphs || typeof glyphs !== 'object' || Array.isArray(glyphs)) {
    throw new Error('Not an Untype glyph file: expected samples keyed by character.');
  }
  const store = { version: 1, glyphs: {}, nextId: data?.nextId || 0 };
  for (const [char, variants] of Object.entries(glyphs)) {
    if (!Array.isArray(variants)) continue;
    const key = String(char)[0];
    const clean = [];
    for (const v of variants) {
      const strokes = (v?.strokes || [])
        .map((stroke) => (stroke || []).filter(
          (pt) => pt && Number.isFinite(pt.x) && Number.isFinite(pt.y),
        ))
        .filter((stroke) => stroke.length > 0);
      if (strokes.length === 0) continue;
      const extra = { id: v.id || `${key}#${store.nextId++}`, char: key };
      if (v.starter) extra.starter = true;
      const variant = makeVariant(strokes, extra);
      if (Number.isFinite(v.width)) variant.width = v.width;
      clean.push(variant);
    }
    if (clean.length) store.glyphs[key] = clean;
  }
  if (Object.keys(store.glyphs).length === 0) {
    throw new Error('Not an Untype glyph file: no samples found.');
  }
  return store;
}

/** Characters the starter hand can write, in a sensible teaching order. */
export const STARTER_CHARS = Object.keys(STARTER_STROKES);
