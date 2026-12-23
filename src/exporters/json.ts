// A hand as a file you can keep.
//
// The on-disk shape is versioned so it can change later without old
// files breaking silently:
//
//   {
//     "format": "untype/1",
//     "version": 1,
//     "app": "untype",
//     "name": "my hand",            // only if the hand has one
//     "nextId": 12,
//     "glyphs": {
//       "a": [
//         { "id": "a#0", "char": "a", "width": 0.52,
//           "strokes": [{ "points": [{ "x": 0.1, "y": 0.4, "w": 0.055 }] }] }
//       ]
//     }
//   }
//
// Coordinates stay in glyph space (y = 0 at the x-height line, y = 1 on
// the baseline), and strokes keep the canonical in-memory shape,
// { points: [...] }. parseHand also accepts the older unversioned
// wrapper ({ app, version, glyphs }), a bare map of character ->
// samples, and strokes written as bare point arrays, because those
// files are already out there; what it hands back is always canonical.
// Anything it accepts, it validates and normalises first: no NaNs, no
// empty strokes, every point carrying a pen width.

import type { GlyphVariant, Hand } from '../core/types.js';

export const HAND_FORMAT = 'untype/1' as const;
export type HandFormat = typeof HAND_FORMAT;

const DEFAULT_PEN_WIDTH = 0.055;
const MIN_GLYPH_WIDTH = 0.16;

// Generous ceilings, only here so a corrupt or hostile file fails with
// a readable message instead of eating the tab.
const MAX_CHARACTERS = 4096;
const MAX_VARIANTS_PER_CHARACTER = 1000;
const MAX_STROKES_PER_VARIANT = 1000;
const MAX_POINTS_PER_STROKE = 100000;

const META_FIELDS = ['id', 'name', 'description', 'createdAt', 'updatedAt'] as const;

interface NormalisedPoint {
  x: number;
  y: number;
  w: number;
  pressure?: number;
  t?: number;
}

interface NormalisedVariant {
  id: string;
  char: string;
  strokes: { points: NormalisedPoint[] }[];
  width: number;
  starter?: boolean;
}

interface NormalisedHand {
  version: 1;
  glyphs: Record<string, NormalisedVariant[]>;
  nextId: number;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(path: string, problem: string): never {
  throw new TypeError(`parseHand: ${problem} at ${path}`);
}

function finiteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(path, 'expected a finite number');
  }
  return value as number;
}

function round(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function normalisePoint(raw: unknown, path: string): NormalisedPoint {
  // Points are objects, but [x, y, w?, pressure?, t?] tuples turn up in
  // hand-edited files, so take those too.
  let x: unknown;
  let y: unknown;
  let w: unknown;
  let pressure: unknown;
  let t: unknown;
  if (Array.isArray(raw)) {
    [x, y, w, pressure, t] = raw;
  } else if (isRecord(raw)) {
    ({ x, y, w, pressure, t } = raw);
  } else {
    fail(path, 'expected a point object or [x, y] tuple');
  }

  const point: NormalisedPoint = {
    x: round(finiteNumber(x, `${path}.x`)),
    y: round(finiteNumber(y, `${path}.y`)),
    w: DEFAULT_PEN_WIDTH,
  };

  if (pressure !== undefined && pressure !== null) {
    const p = finiteNumber(pressure, `${path}.pressure`);
    point.pressure = round(Math.min(1, Math.max(0, p)));
  }
  if (w !== undefined && w !== null) {
    const width = finiteNumber(w, `${path}.w`);
    if (width <= 0) fail(`${path}.w`, 'pen width must be greater than 0');
    point.w = round(width);
  } else if (point.pressure !== undefined) {
    // Same pressure-to-nib mapping the capture side uses.
    point.w = round(0.025 + point.pressure * 0.055);
  }
  if (t !== undefined && t !== null) {
    point.t = round(Math.max(0, finiteNumber(t, `${path}.t`)));
  }
  return point;
}

function normaliseVariant(
  raw: unknown,
  char: string,
  path: string,
  fallbackId: () => string,
): NormalisedVariant {
  // A variant is normally an object; a bare array of strokes is taken
  // as shorthand for one, and a bare array of points as a single stroke.
  const looksLikeOneStroke =
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every(
      (el) =>
        (isRecord(el) && 'x' in el && 'y' in el) ||
        (Array.isArray(el) && typeof el[0] === 'number' && typeof el[1] === 'number'),
    );
  const source: Record<string, unknown> = Array.isArray(raw)
    ? { strokes: looksLikeOneStroke ? [raw] : raw }
    : isRecord(raw) && raw.strokes === undefined && Array.isArray(raw.points)
      ? { ...raw, strokes: [raw] }
      : isRecord(raw)
        ? raw
        : fail(path, 'expected a glyph variant object');

  const rawStrokes = source.strokes;
  if (!Array.isArray(rawStrokes) || rawStrokes.length === 0) {
    fail(`${path}.strokes`, 'expected at least one stroke');
  }
  if (rawStrokes.length > MAX_STROKES_PER_VARIANT) {
    fail(`${path}.strokes`, `more than ${MAX_STROKES_PER_VARIANT} strokes in one sample`);
  }

  const strokes: { points: NormalisedPoint[] }[] = [];
  let maxX = 0;
  rawStrokes.forEach((rawStroke, strokeIndex) => {
    const strokePath = `${path}.strokes[${strokeIndex}]`;
    // Canonical strokes are { points: [...] }; older files wrote the
    // bare point array. Read both, write only the canonical shape.
    const rawPoints =
      isRecord(rawStroke) && Array.isArray(rawStroke.points) ? rawStroke.points : rawStroke;
    const pointsPath = rawPoints === rawStroke ? strokePath : `${strokePath}.points`;
    if (!Array.isArray(rawPoints) || rawPoints.length === 0) {
      fail(pointsPath, 'expected at least one point');
    }
    if (rawPoints.length > MAX_POINTS_PER_STROKE) {
      fail(pointsPath, `more than ${MAX_POINTS_PER_STROKE} points in one stroke`);
    }
    const points = rawPoints.map((rawPoint, pointIndex) =>
      normalisePoint(rawPoint, `${pointsPath}[${pointIndex}]`),
    );
    for (const point of points) if (point.x > maxX) maxX = point.x;
    strokes.push({ points });
  });

  let width = round(Math.max(MIN_GLYPH_WIDTH, maxX + 0.03));
  if (source.width !== undefined && source.width !== null) {
    const declared = finiteNumber(source.width, `${path}.width`);
    if (declared <= 0) fail(`${path}.width`, 'glyph width must be greater than 0');
    width = round(declared);
  }

  const variant: NormalisedVariant = {
    id: typeof source.id === 'string' && source.id !== '' ? source.id : fallbackId(),
    char,
    strokes,
    width,
  };
  if (source.starter === true) variant.starter = true;
  return variant;
}

/**
 * Validate and normalise whatever shape a hand arrived in — the
 * versioned wrapper, the older wrapper, a bare glyph map, or a live
 * Hand object — into the canonical in-memory shape. Shared by both
 * directions so export can never write a file parse would reject.
 */
function normaliseHand(raw: unknown): NormalisedHand {
  if (!isRecord(raw)) {
    fail('$', 'expected an object holding glyphs keyed by character');
  }

  if (raw.format !== undefined && raw.format !== HAND_FORMAT) {
    fail('$.format', `unsupported format ${JSON.stringify(raw.format)}, expected "${HAND_FORMAT}"`);
  }
  if (
    raw.version !== undefined &&
    raw.version !== 1 &&
    raw.version !== '1' &&
    raw.version !== HAND_FORMAT
  ) {
    fail('$.version', `unsupported version ${JSON.stringify(raw.version)}`);
  }
  if (raw.app !== undefined && raw.app !== 'untype') {
    fail('$.app', `expected "untype", got ${JSON.stringify(raw.app)}`);
  }

  // { format, hand: { glyphs } } is accepted as well as the flat shape
  // exportHandJSON writes.
  const body: Record<string, unknown> = isRecord(raw.hand) ? raw.hand : raw;
  const rawGlyphs = body.glyphs ?? body.samples ?? body.characters ?? body.letters ?? body;
  if (!isRecord(rawGlyphs)) {
    fail('$.glyphs', 'expected samples keyed by character');
  }

  const entries = Object.entries(rawGlyphs).filter(
    ([key]) =>
      !META_FIELDS.includes(key as (typeof META_FIELDS)[number]) &&
      !['format', 'version', 'app', 'nextId', 'glyphs', 'samples', 'hand'].includes(key),
  );
  // When glyphs came from a named field, every entry is a character;
  // the filter above only matters for the bare-map shape, where the
  // wrapper fields sit next to the characters.
  const glyphEntries = rawGlyphs === body ? entries : Object.entries(rawGlyphs);
  if (glyphEntries.length > MAX_CHARACTERS) {
    fail('$.glyphs', `more than ${MAX_CHARACTERS} characters`);
  }

  let nextId =
    typeof body.nextId === 'number' && Number.isFinite(body.nextId) && body.nextId >= 0
      ? Math.floor(body.nextId)
      : 0;

  const glyphs: Record<string, NormalisedVariant[]> = {};
  // Sorted keys, so exporting the same hand twice gives the same file.
  glyphEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [char, rawVariants] of glyphEntries) {
    if (char === '') fail('$.glyphs', 'character keys must not be empty');
    if (char === '__proto__' || char === 'constructor' || char === 'prototype') {
      fail('$.glyphs', `refusing character key ${JSON.stringify(char)}`);
    }
    if (!Array.isArray(rawVariants)) {
      fail(`$.glyphs[${JSON.stringify(char)}]`, 'expected an array of samples');
    }
    if (rawVariants.length > MAX_VARIANTS_PER_CHARACTER) {
      fail(
        `$.glyphs[${JSON.stringify(char)}]`,
        `more than ${MAX_VARIANTS_PER_CHARACTER} samples for one character`,
      );
    }
    if (rawVariants.length === 0) continue;
    glyphs[char] = rawVariants.map((rawVariant, index) =>
      normaliseVariant(
        rawVariant,
        char,
        `$.glyphs[${JSON.stringify(char)}][${index}]`,
        () => `${char}#${nextId++}`,
      ),
    );
  }

  // Keep nextId ahead of every id already in the file, so the next
  // captured sample cannot collide with an imported one.
  for (const variants of Object.values(glyphs)) {
    for (const variant of variants) {
      const match = /#(\d+)$/.exec(variant.id);
      if (match) nextId = Math.max(nextId, Number(match[1]) + 1);
    }
  }

  const hand: NormalisedHand = { version: 1, glyphs, nextId };
  for (const field of META_FIELDS) {
    const value = body[field] ?? raw[field];
    if (typeof value === 'string' && value !== '') hand[field] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) hand[field] = value;
  }
  return hand;
}

/**
 * Serialise a hand to the versioned `untype/1` JSON format.
 * Deterministic: character keys are sorted and numbers are rounded to
 * six decimals, so the same hand always exports byte-for-byte the same.
 */
export function exportHandJSON(hand: Hand): string {
  const normalised = normaliseHand(hand);
  const { glyphs, nextId, version: _version, ...meta } = normalised;
  return JSON.stringify(
    {
      format: HAND_FORMAT,
      version: 1,
      app: 'untype',
      ...meta,
      nextId,
      glyphs,
    },
    null,
    2,
  );
}

/**
 * Parse and validate a hand file. Accepts the `untype/1` format, the
 * older unversioned wrapper, a bare character -> samples map, or an
 * already-parsed object; strokes may be canonical `{ points }` or
 * older bare point arrays. What comes back is always the canonical
 * Hand shape — `{ name, glyphs }`, strokes as `{ points }` — ready
 * for layoutSentence or more addVariant calls. Throws a TypeError
 * naming the offending path (for example
 * `$.glyphs["a"][0].strokes[0].points[1].x`) on anything that does
 * not hold up: wrong format or version, non-finite coordinates,
 * empty strokes, non-positive widths.
 */
export function parseHand(json: string | unknown): Hand {
  let raw: unknown = json;
  if (typeof json === 'string') {
    try {
      raw = JSON.parse(json) as unknown;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new TypeError(`parseHand: invalid JSON (${detail})`);
    }
  }
  const normalised = normaliseHand(raw);
  const glyphs: Record<string, GlyphVariant[]> = {};
  for (const [char, variants] of Object.entries(normalised.glyphs)) {
    glyphs[char] = variants.map((variant) => ({
      id: variant.id,
      char: variant.char,
      strokes: variant.strokes,
      width: variant.width,
    }));
  }
  const name = normalised.name;
  return { name: typeof name === 'string' && name !== '' ? name : 'my hand', glyphs };
}
