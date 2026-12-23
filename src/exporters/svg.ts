// Sentences and single glyphs as standalone SVG.
//
// SVG strokes have one width per path, but a pen does not: every point
// carries its own width (w, in em units). So each stroke is drawn as a
// run of short segment paths, each segment taking the average width of
// its two ends, quantised to quarter pixels. Consecutive segments that
// land on the same width are merged back into one polyline, which
// keeps the file small without flattening the pressure out of it.
// Round caps and joins hide the seams between segments.
//
// Layout space in, pixels out. A canonical layout's glyph strokes are
// already transformed into layout space — (x, y) + R * scale * size *
// (p.x, p.y - 1), origin at the glyph's left edge on the baseline — so
// they are drawn as they are, divided by the layout's `size` to get
// back to ems. Older placement shapes that carry a variant's
// glyph-space strokes instead (bare point arrays, x = left edge,
// y = baseline, both in ems) are offset into place the old way. A
// single glyph variant is glyph space too: point y runs 0 at the
// x-height line to 1 on the baseline, negative up into the ascenders.
// The viewBox is fitted to the ink actually drawn, descenders and all,
// plus padding — trailing spaces still hold their width open.

import type { GlyphVariant, SentenceLayout, Stroke } from '../core/types.js';

export interface SvgExportOptions {
  /** Pixels per em unit. Default 100. */
  scale?: number;
  /** Alias for scale, if you think in font sizes. */
  fontSize?: number;
  /** Empty margin around the ink, in pixels. Default: 18% of scale, at least 8. */
  padding?: number;
  /** Ink colour. Default "#1a1a1a". */
  stroke?: string;
  /** Alias for stroke. */
  color?: string;
  /** Background colour, or null/omitted for transparent. */
  background?: string | null;
  /** Accessible title. Defaults to the sentence text / glyph character. Pass "" to omit. */
  title?: string;
  /** Accessible description, emitted as <desc>. */
  description?: string;
  /** Multiplier on every point's pen width. Default 1. */
  strokeWidthScale?: number;
  /** Floor for segment widths, in pixels. Default 0.5. */
  minStrokeWidth?: number;
  /** Ceiling for segment widths, in pixels. Default: none. */
  maxStrokeWidth?: number;
  /** Decimal places kept in coordinates. Default 2. */
  precision?: number;
}

/** One stroke, canonical `{ points }` or an older bare point array. */
export type GlyphStrokeLike = { points: readonly GlyphPointLike[] } | readonly GlyphPointLike[];

/** The shape of one captured sample, as far as drawing it cares. */
export interface GlyphVariantLike {
  id?: string;
  char?: string;
  width?: number;
  strokes: readonly GlyphStrokeLike[];
}

export type GlyphPointLike =
  | { x: number; y: number; w?: number; pressure?: number; t?: number }
  | readonly [number, number, (number | undefined)?, (number | undefined)?];

const DEFAULT_SCALE = 100;
const DEFAULT_INK = '#1a1a1a';
const DEFAULT_PEN_WIDTH = 0.055;
// Ascender top to descender bottom, in em, for framing empty output.
const EMPTY_MIN_Y = -1.38;
const EMPTY_MAX_Y = 0.38;

// ---------------------------------------------------------------------------
// Escaping. Titles come from whatever the user typed, colours from
// whatever the caller passed; neither gets to break out of its slot.
// ---------------------------------------------------------------------------

export function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escapeXmlAttribute(text: string): string {
  return escapeXmlText(text).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Hex, rgb()/rgba(), hsl()/hsla(), a named colour, currentColor, none,
// transparent, or a CSS variable. Anything else — url(...), quotes,
// semicolons — is refused rather than escaped into a fill that might
// reach outside the file.
const SAFE_COLOUR =
  /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\([\d\s.,%/-]+\)|var\(--[a-zA-Z0-9-]+\)|[a-zA-Z]+)$/;

function safeColour(value: string, option: string): string {
  const colour = value.trim();
  if (!SAFE_COLOUR.test(colour)) {
    throw new TypeError(`exportSVG: refusing unsafe ${option} colour ${JSON.stringify(value)}`);
  }
  return colour;
}

// ---------------------------------------------------------------------------
// Reading the layout, tolerantly. The canonical shape is a
// SentenceLayout (or the richer result layoutSentence returns):
// glyphs whose { points } strokes are already in layout space, plus
// `size` (layout units per em) and optional connection strokes. Older
// placement shapes — { char, variant, x, y, width } with the variant's
// glyph-space strokes as bare point arrays — and a bare placements
// array cost nothing to keep accepting.
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

interface EmPoint {
  x: number;
  y: number;
  w: number;
}

function readPoint(raw: unknown, wDivisor = 1): EmPoint | null {
  let x: unknown;
  let y: unknown;
  let w: unknown;
  let pressure: unknown;
  if (Array.isArray(raw)) {
    [x, y, w, pressure] = raw;
  } else if (isRecord(raw)) {
    ({ x, y, w, pressure } = raw);
  } else {
    return null;
  }
  if (typeof x !== 'number' || !Number.isFinite(x)) return null;
  if (typeof y !== 'number' || !Number.isFinite(y)) return null;
  let width = DEFAULT_PEN_WIDTH;
  // An explicit w is in the same units as the coordinates, so layout
  // space widths divide back to ems with everything else. The default
  // and the pressure-derived nib are already ems.
  if (typeof w === 'number' && Number.isFinite(w) && w > 0) width = w / wDivisor;
  else if (typeof pressure === 'number' && Number.isFinite(pressure)) {
    width = 0.025 + Math.min(1, Math.max(0, pressure)) * 0.055;
  }
  return { x, y, w: width };
}

/** The points of one stroke, canonical `{ points }` or bare array. */
function strokePoints(rawStroke: unknown): unknown[] | null {
  if (Array.isArray(rawStroke)) return rawStroke;
  if (isRecord(rawStroke) && Array.isArray(rawStroke.points)) return rawStroke.points;
  return null;
}

/** True when every stroke is canonical `{ points }` — layout space. */
function isCanonicalStrokes(rawStrokes: unknown): boolean {
  return (
    Array.isArray(rawStrokes) &&
    rawStrokes.length > 0 &&
    rawStrokes.every((stroke) => isRecord(stroke) && Array.isArray(stroke.points))
  );
}

/**
 * Glyph-space strokes of one variant, offset into sentence space
 * (em units): left edge at offsetX, baseline at baselineY, with the
 * occurrence's scale and lean applied about that origin when given.
 */
function readLocalStrokes(
  rawStrokes: unknown,
  offsetX: number,
  baselineY: number,
  scale = 1,
  rotation = 0,
): EmPoint[][] {
  if (!Array.isArray(rawStrokes)) return [];
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const strokes: EmPoint[][] = [];
  for (const rawStroke of rawStrokes) {
    const rawPoints = strokePoints(rawStroke);
    if (!rawPoints) continue;
    const stroke: EmPoint[] = [];
    for (const rawPoint of rawPoints) {
      const point = readPoint(rawPoint);
      if (point) {
        // Point y is 0 at the x-height line, 1 on the baseline;
        // placement y is the baseline itself.
        const gx = point.x * scale;
        const gy = (point.y - 1) * scale;
        stroke.push({
          x: offsetX + gx * cos - gy * sin,
          y: baselineY + gx * sin + gy * cos,
          w: point.w * scale,
        });
      }
    }
    if (stroke.length > 0) strokes.push(stroke);
  }
  return strokes;
}

/**
 * Canonical layout-space strokes, drawn as they are: the transform
 * has already happened, so this only divides layout units back to
 * ems by the layout's size.
 */
function readLayoutStrokes(rawStrokes: unknown, divisor: number): EmPoint[][] {
  if (!Array.isArray(rawStrokes)) return [];
  const strokes: EmPoint[][] = [];
  for (const rawStroke of rawStrokes) {
    const rawPoints = strokePoints(rawStroke);
    if (!rawPoints) continue;
    const stroke: EmPoint[] = [];
    for (const rawPoint of rawPoints) {
      const point = readPoint(rawPoint, divisor);
      if (point) {
        stroke.push({ x: point.x / divisor, y: point.y / divisor, w: point.w });
      }
    }
    if (stroke.length > 0) strokes.push(stroke);
  }
  return strokes;
}

interface CollectedLayout {
  strokes: EmPoint[][];
  text: string;
  /** Rightmost advance edge, so spaces and untaught letters hold width. */
  advanceRight: number;
}

function collectPlacements(
  placements: unknown[],
  into: CollectedLayout,
  lineY: number,
  divisor: number,
): void {
  for (const raw of placements) {
    if (!isRecord(raw)) continue;
    const char = typeof raw.char === 'string' ? raw.char : '';
    into.text += char;

    const variant = isRecord(raw.variant)
      ? raw.variant
      : isRecord(raw.glyphVariant)
        ? raw.glyphVariant
        : isRecord(raw.sample)
          ? raw.sample
          : null;

    const canonical =
      isCanonicalStrokes(raw.strokes) ||
      (Array.isArray(raw.strokes) &&
        raw.strokes.length === 0 &&
        ('variantIndex' in raw || 'placedStrokes' in raw));
    if (canonical) {
      // Canonical LayoutGlyph: strokes already in layout space, x/y
      // the glyph origin (left edge, on the baseline) in the same
      // units. Draw the strokes as they are — offsetting them by
      // x/y again would move every letter twice.
      into.strokes.push(...readLayoutStrokes(raw.strokes, divisor));
      const x = finiteOr(raw.x ?? raw.left, 0) / divisor;
      // advance/width are layout units when present; a variant's own
      // width is ems, and a plain LayoutGlyph may carry neither.
      const width =
        raw.advance !== undefined || raw.width !== undefined
          ? finiteOr(raw.advance ?? raw.width, 0) / divisor
          : finiteOr(variant?.width, 0);
      if (x + width > into.advanceRight) into.advanceRight = x + width;
      continue;
    }

    const x = finiteOr(raw.x ?? raw.left, 0);
    const baselineY = lineY + finiteOr(raw.baseline ?? raw.y, 0);
    const width = finiteOr(raw.width ?? variant?.width, 0);
    if (x + width > into.advanceRight) into.advanceRight = x + width;

    const rawStrokes = variant?.strokes ?? raw.strokes;
    if (rawStrokes !== undefined) {
      into.strokes.push(
        ...readLocalStrokes(
          rawStrokes,
          x,
          baselineY,
          finiteOr(raw.scale, 1) || 1,
          finiteOr(raw.rotation, 0),
        ),
      );
    }
  }
}

function collectLayout(layout: SentenceLayout): CollectedLayout {
  const into: CollectedLayout = { strokes: [], text: '', advanceRight: 0 };
  const raw: unknown = layout;

  if (Array.isArray(raw)) {
    collectPlacements(raw, into, 0, 1);
    return into;
  }
  if (!isRecord(raw)) return into;

  // Layout units per em, for layouts laid out at a size other than 1.
  const size = finiteOr(raw.size, 1);
  const divisor = size > 0 ? size : 1;

  const placements = raw.placements ?? raw.items ?? raw.glyphs ?? raw.chars ?? raw.characters;
  if (Array.isArray(placements)) {
    collectPlacements(placements, into, 0, divisor);
  } else if (Array.isArray(raw.lines)) {
    raw.lines.forEach((line, index) => {
      if (!isRecord(line)) return;
      const linePlacements = line.placements ?? line.items ?? line.glyphs;
      if (!Array.isArray(linePlacements)) return;
      // A line with its own y uses it; otherwise lines stack at a
      // comfortable handwriting leading unless placements already
      // carry their own baselines.
      const hasOwnBaselines = linePlacements.some(
        (p) => isRecord(p) && finiteOr(p.baseline ?? p.y, 0) !== 0,
      );
      const lineY = finiteOr(line.y ?? line.baseline, hasOwnBaselines ? 0 : index * 1.9);
      collectPlacements(linePlacements, into, lineY, divisor);
      if (index < (raw.lines as unknown[]).length - 1) into.text += '\n';
    });
  }

  // Cursive joins, when the layout drew them, are layout-space
  // strokes like the glyphs'.
  if (Array.isArray(raw.connections)) {
    for (const connection of raw.connections) {
      if (!isRecord(connection)) continue;
      const stroke = connection.stroke ?? connection.strokes;
      into.strokes.push(...readLayoutStrokes(Array.isArray(stroke) ? stroke : [stroke], divisor));
    }
  }

  // The layout's own width holds trailing spaces and untaught
  // characters open even where no ink reaches.
  const layoutWidth = finiteOr(raw.width, 0) / divisor;
  if (layoutWidth > into.advanceRight) into.advanceRight = layoutWidth;

  if (typeof raw.text === 'string' && raw.text !== '') into.text = raw.text;
  return into;
}

// ---------------------------------------------------------------------------
// Drawing.
// ---------------------------------------------------------------------------

interface ResolvedOptions {
  scale: number;
  padding: number;
  ink: string;
  background: string | null;
  strokeWidthScale: number;
  minStrokeWidth: number;
  maxStrokeWidth: number;
  precision: number;
}

function resolveOptions(options: SvgExportOptions): ResolvedOptions {
  const scale = options.scale ?? options.fontSize ?? DEFAULT_SCALE;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError(`exportSVG: scale must be a positive number, got ${scale}`);
  }
  const padding = options.padding ?? Math.max(8, scale * 0.18);
  if (!Number.isFinite(padding) || padding < 0) {
    throw new RangeError(`exportSVG: padding must be zero or more, got ${padding}`);
  }
  const strokeWidthScale = options.strokeWidthScale ?? 1;
  if (!Number.isFinite(strokeWidthScale) || strokeWidthScale <= 0) {
    throw new RangeError(
      `exportSVG: strokeWidthScale must be a positive number, got ${strokeWidthScale}`,
    );
  }
  return {
    scale,
    padding,
    ink: safeColour(options.stroke ?? options.color ?? DEFAULT_INK, 'stroke'),
    background:
      options.background === undefined || options.background === null
        ? null
        : safeColour(options.background, 'background'),
    strokeWidthScale,
    minStrokeWidth: Math.max(0, finiteOr(options.minStrokeWidth, 0.5)),
    maxStrokeWidth: Math.max(0, finiteOr(options.maxStrokeWidth, Number.POSITIVE_INFINITY)),
    precision: Math.min(6, Math.max(0, Math.floor(finiteOr(options.precision, 2)))),
  };
}

function render(
  strokes: EmPoint[][],
  advanceRight: number,
  title: string,
  description: string | undefined,
  options: SvgExportOptions,
): string {
  const opts = resolveOptions(options);
  const fmt = (n: number): string => {
    const rounded = Number(n.toFixed(opts.precision));
    return String(Object.is(rounded, -0) ? 0 : rounded);
  };

  // Frame the ink, pen width included, so nothing clips at the edges.
  let minX = 0;
  let minY = EMPTY_MIN_Y;
  let maxX = Math.max(advanceRight, 0.5);
  let maxY = EMPTY_MAX_Y;
  if (strokes.length > 0) {
    minX = Number.POSITIVE_INFINITY;
    minY = Number.POSITIVE_INFINITY;
    maxX = Number.NEGATIVE_INFINITY;
    maxY = Number.NEGATIVE_INFINITY;
    for (const stroke of strokes) {
      for (const point of stroke) {
        const half = (point.w * opts.strokeWidthScale) / 2;
        minX = Math.min(minX, point.x - half);
        minY = Math.min(minY, point.y - half);
        maxX = Math.max(maxX, point.x + half);
        maxY = Math.max(maxY, point.y + half);
      }
    }
    minX = Math.min(minX, 0);
    maxX = Math.max(maxX, advanceRight);
  }

  const width = Math.ceil((maxX - minX) * opts.scale + opts.padding * 2);
  const height = Math.ceil((maxY - minY) * opts.scale + opts.padding * 2);
  const px = (x: number): number => opts.padding + (x - minX) * opts.scale;
  const py = (y: number): number => opts.padding + (y - minY) * opts.scale;
  const segmentWidth = (a: EmPoint, b: EmPoint): number => {
    const raw = ((a.w + b.w) / 2) * opts.scale * opts.strokeWidthScale;
    const clamped = Math.min(opts.maxStrokeWidth, Math.max(opts.minStrokeWidth, raw));
    const quantised = Math.round(clamped * 4) / 4; // quarter-pixel steps
    return quantised === 0 && clamped > 0 ? 0.25 : quantised;
  };

  const body: string[] = [];
  if (opts.background !== null) {
    body.push(
      `<rect width="${width}" height="${height}" fill="${escapeXmlAttribute(opts.background)}"/>`,
    );
  }

  const paths: string[] = [];
  for (const stroke of strokes) {
    if (stroke.length === 1) {
      // A dot — the tittle on an i, a full stop. A zero-length path
      // with a round cap would do, but a circle says what it is.
      const point = stroke[0] as EmPoint;
      const r = segmentWidth(point, point) / 2;
      paths.push(
        `<circle cx="${fmt(px(point.x))}" cy="${fmt(py(point.y))}" r="${fmt(r)}" fill="${escapeXmlAttribute(opts.ink)}" stroke="none"/>`,
      );
      continue;
    }
    // Walk the segments, merging neighbours that share a width.
    let runWidth = segmentWidth(stroke[0] as EmPoint, stroke[1] as EmPoint);
    let run: EmPoint[] = [stroke[0] as EmPoint, stroke[1] as EmPoint];
    const flush = (): void => {
      const d = run.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(px(p.x))} ${fmt(py(p.y))}`).join('');
      paths.push(`<path d="${d}" stroke-width="${fmt(runWidth)}"/>`);
    };
    for (let i = 2; i < stroke.length; i++) {
      const widthHere = segmentWidth(stroke[i - 1] as EmPoint, stroke[i] as EmPoint);
      if (widthHere === runWidth) {
        run.push(stroke[i] as EmPoint);
      } else {
        flush();
        runWidth = widthHere;
        run = [stroke[i - 1] as EmPoint, stroke[i] as EmPoint];
      }
    }
    flush();
  }

  if (paths.length > 0) {
    body.push(
      `<g fill="none" stroke="${escapeXmlAttribute(opts.ink)}" stroke-linecap="round" stroke-linejoin="round">`,
      ...paths,
      '</g>',
    );
  }

  const head: string[] = [];
  if (title !== '') head.push(`<title>${escapeXmlText(title)}</title>`);
  if (description !== undefined && description !== '') {
    head.push(`<desc>${escapeXmlText(description)}</desc>`);
  }
  const label = title !== '' ? ` role="img" aria-label="${escapeXmlAttribute(title)}"` : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${label}>`,
    ...head,
    ...body,
    '</svg>',
    '',
  ].join('\n');
}

/**
 * Export a laid-out sentence as a standalone SVG string. The layout's
 * glyph strokes are already in layout space and are drawn as they
 * are, scaled from ems by options.scale (a layout made at size 48
 * exports at the same size as one made at size 1). Connection
 * strokes are included when the layout has them. Variable pen width
 * is approximated with per-segment paths (see the note at the top of
 * this file). Spaces and untaught characters draw nothing but still
 * hold their width. The sentence text becomes the SVG <title> unless
 * options.title overrides it; all text and attribute values are
 * XML-escaped.
 */
export function exportSVG(layout: SentenceLayout, options: SvgExportOptions = {}): string {
  const collected = collectLayout(layout);
  const title = options.title ?? collected.text;
  return render(collected.strokes, collected.advanceRight, title, options.description, options);
}

/**
 * Export one glyph variant on its own — for specimen sheets, debugging
 * a sample, or showing someone the letter they just taught it. The
 * variant's strokes are glyph space ({ points }, y = 1 on the
 * baseline); a bare array of strokes is accepted in place of a
 * variant object.
 */
export function exportGlyphSVG(
  variant: GlyphVariant | GlyphVariantLike | readonly (Stroke | GlyphStrokeLike)[],
  options: SvgExportOptions = {},
): string {
  const raw: unknown = variant;
  const strokes = Array.isArray(raw)
    ? readLocalStrokes(raw, 0, 0)
    : isRecord(raw)
      ? readLocalStrokes(raw.strokes, 0, 0)
      : [];
  const char = isRecord(raw) && typeof raw.char === 'string' ? raw.char : '';
  const advance = isRecord(raw) ? finiteOr(raw.width, 0) : 0;
  const title = options.title ?? (char !== '' ? `Glyph ${char}` : 'Glyph');
  return render(strokes, advance, title, options.description, options);
}
