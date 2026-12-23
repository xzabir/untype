/**
 * canvas.ts — ink on paper.
 *
 * Everything here speaks one coordinate system: ems, y growing down,
 * a glyph's strokes normalised so the glyph is ~1em tall with its
 * left edge at x = 0 and its top at y = 0. A placement puts that glyph
 * at (x, y) where y is the baseline, so a stroke point p lands at
 * (x + p.x, y - 1 + p.y) before the em→pixel transform.
 *
 * Pressure becomes nib width, segment by segment, with round caps —
 * slow, heavy points pool a little wider, like a real pen.
 */

export interface InkPoint {
  x: number;
  y: number;
  pressure?: number;
  t?: number;
}

export type Stroke = InkPoint[];

export interface Placement {
  char: string;
  x: number; // left edge, ems
  y: number; // baseline, ems
  width: number; // advance, ems
  strokes: Stroke[]; // normalised glyph strokes (empty = not taught)
  variantId?: string;
  rotation?: number; // radians, around the glyph centre
  missing?: boolean;
  /** Joining stroke into this glyph, absolute em space, when the layout drew one. */
  joinStroke?: Stroke;
}

export interface Transform {
  scale: number; // pixels per em
  ox: number; // pixel offset of em origin
  oy: number;
}

export const INK_BLUE = '#1d3a8f';
export const INK_BLACK = '#1c1c1e';
export const PENCIL = '#9aa0a8';

/** Size a canvas for its CSS box at device pixel ratio; returns a ctx in CSS pixels. */
export function fitCanvas(canvas: HTMLCanvasElement, cssHeight?: number): CanvasRenderingContext2D {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(cssHeight ?? rect.height));
  if (cssHeight !== undefined) canvas.style.height = `${h}px`;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

export function canvasCssSize(canvas: HTMLCanvasElement): { w: number; h: number } {
  const rect = canvas.getBoundingClientRect();
  return { w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
}

/**
 * One length from a core layout, in ems. The layout speaks its own
 * units — `size` per x-height, so pixels when size is 48 — while the
 * sheet speaks ems, and every placement has to cross over, strokes or
 * no strokes. A space or an untaught letter left in pixels is a
 * 48em-wide glyph, and the sheet shrinks the whole sentence to fit
 * it. Layouts already in ems (size 1, or no size declared) and
 * missing values pass through untouched, so callers can fall back to
 * their own em-space defaults.
 */
export function toEms(
  value: number | undefined,
  layoutSize: number | undefined,
): number | undefined {
  if (value === undefined) return undefined;
  return layoutSize && layoutSize > 3 ? value / layoutSize : value;
}

/** Stroke point → em-space point for a placement. */
export function placedPoint(pl: Placement, p: InkPoint): InkPoint {
  let x = p.x;
  let y = p.y - 1;
  if (pl.rotation) {
    const cx = pl.width / 2;
    const cy = -0.5;
    const cos = Math.cos(pl.rotation);
    const sin = Math.sin(pl.rotation);
    const dx = x - cx;
    const dy = y - cy;
    x = cx + dx * cos - dy * sin;
    y = cy + dx * sin + dy * cos;
  }
  return { x: pl.x + x, y: pl.y + y, pressure: p.pressure, t: p.t };
}

export function placedStroke(pl: Placement, stroke: Stroke): Stroke {
  return stroke.map((p) => placedPoint(pl, p));
}

export function strokeLength(points: Stroke): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    len += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return len;
}

/**
 * The first `fraction` of a stroke, by recorded time when the points
 * carry it (so hesitations replay as hesitations), else by arc length.
 */
export function partialStroke(points: Stroke, fraction: number): Stroke {
  if (points.length < 2 || fraction >= 1) return points.slice();
  if (fraction <= 0) return points.slice(0, 1);

  const timed =
    points.every((p) => typeof p.t === 'number') &&
    points[points.length - 1]!.t! - points[0]!.t! > 0;
  const weights: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    weights.push(
      weights[i - 1]! + (timed ? Math.max(0, b.t! - a.t!) : Math.hypot(b.x - a.x, b.y - a.y)),
    );
  }
  const target = weights[weights.length - 1]! * fraction;
  const out: Stroke = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    if (weights[i]! <= target) {
      out.push(points[i]!);
    } else {
      const span = weights[i]! - weights[i - 1]! || 1;
      const k = (target - weights[i - 1]!) / span;
      const a = points[i - 1]!;
      const b = points[i]!;
      out.push({
        x: a.x + (b.x - a.x) * k,
        y: a.y + (b.y - a.y) * k,
        pressure: lerpPressure(a, b, k),
        t: b.t,
      });
      break;
    }
  }
  return out;
}

function lerpPressure(a: InkPoint, b: InkPoint, k: number): number | undefined {
  if (a.pressure === undefined && b.pressure === undefined) return undefined;
  const pa = a.pressure ?? b.pressure!;
  const pb = b.pressure ?? a.pressure!;
  return pa + (pb - pa) * k;
}

function nibWidth(pressure: number | undefined, scale: number): number {
  const p = pressure === undefined ? 0.5 : Math.min(1, Math.max(0, pressure));
  // ~1.1px hairline at no pressure, ~4.6px pooled, at a 52px em.
  return (0.021 + p * 0.068) * scale;
}

/** Draw one stroke (em-space points) with a pressure nib. */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  points: Stroke,
  tr: Transform,
  ink: string,
  alpha = 1,
): void {
  if (!points.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const px = points.map((p) => ({
    x: tr.ox + p.x * tr.scale,
    y: tr.oy + p.y * tr.scale,
    pressure: p.pressure,
  }));

  if (px.length === 1) {
    // A dot — the i's dot, a full stop. Radius from pressure.
    ctx.beginPath();
    const dot = px[0]!;
    ctx.arc(dot.x, dot.y, Math.max(1.1, nibWidth(dot.pressure, tr.scale) * 0.62), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < px.length; i++) {
    const a = px[i - 1]!;
    const b = px[i]!;
    ctx.lineWidth = nibWidth(
      a.pressure === undefined && b.pressure === undefined
        ? undefined
        : ((a.pressure ?? b.pressure!) + (b.pressure ?? a.pressure!)) / 2,
      tr.scale,
    );
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    // Quadratic through midpoints keeps fast strokes from looking polygonal.
    const prev = px[i - 2] ?? a;
    const midPrev = { x: (prev.x + a.x) / 2, y: (prev.y + a.y) / 2 };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (i === 1) ctx.moveTo(a.x, a.y);
    else ctx.moveTo(midPrev.x, midPrev.y);
    ctx.quadraticCurveTo(a.x, a.y, mid.x, mid.y);
    if (i === px.length - 1) ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * The joining stroke between two neighbouring glyphs: from where the
 * pen left the first letter to where it enters the next, dipping
 * towards the baseline the way a hand does between letters.
 */
export function connectorStroke(a: Placement, b: Placement): Stroke | null {
  const exit = lastPoint(a);
  const entry = firstPoint(b);
  if (!exit || !entry) return null;
  if (entry.x - exit.x > 0.85 || entry.x < exit.x - 0.2) return null; // too far to join honestly
  const baseY = Math.max(a.y, b.y);
  const dip = Math.min(baseY - 0.06, Math.max(exit.y, entry.y) + 0.16);
  const c1 = { x: exit.x + (entry.x - exit.x) * 0.35, y: dip };
  const c2 = { x: exit.x + (entry.x - exit.x) * 0.7, y: dip - 0.05 };
  const pts: Stroke = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push({
      x: u * u * u * exit.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * entry.x,
      y: u * u * u * exit.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * entry.y,
      pressure: 0.32 + Math.sin(t * Math.PI) * 0.18,
    });
  }
  return pts;
}

function firstPoint(pl: Placement): InkPoint | null {
  for (const s of pl.strokes) if (s.length) return placedPoint(pl, s[0]!);
  return null;
}

function lastPoint(pl: Placement): InkPoint | null {
  for (let i = pl.strokes.length - 1; i >= 0; i--) {
    const s = pl.strokes[i]!;
    if (s.length) return placedPoint(pl, s[s.length - 1]!);
  }
  return null;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function placementsBBox(placements: Placement[], connections: boolean): BBox {
  let box: BBox | null = null;
  const eat = (x: number, y: number) => {
    if (!box) box = { minX: x, minY: y, maxX: x, maxY: y };
    else {
      box.minX = Math.min(box.minX, x);
      box.minY = Math.min(box.minY, y);
      box.maxX = Math.max(box.maxX, x);
      box.maxY = Math.max(box.maxY, y);
    }
  };
  placements.forEach((pl, i) => {
    if (pl.char === ' ' || pl.char === '\n') return;
    eat(pl.x, pl.y - 1);
    eat(pl.x + pl.width, pl.y);
    for (const s of pl.strokes)
      for (const p of s) {
        const q = placedPoint(pl, p);
        eat(q.x, q.y);
      }
    const prev = placements[i - 1];
    if (connections && prev && joinable(prev, pl)) {
      const c = pl.joinStroke ?? connectorStroke(prev, pl);
      if (c) for (const p of c) eat(p.x, p.y);
    }
  });
  return box ?? { minX: 0, minY: 0, maxX: 1, maxY: 1 };
}

/** Two glyphs join only inside a word, on the same line. */
export function joinable(a: Placement, b: Placement): boolean {
  if (!a.strokes.length || !b.strokes.length) return false;
  if (/[\s]/.test(a.char) || /[\s]/.test(b.char)) return false;
  if (Math.abs(a.y - b.y) > 0.6) return false; // different lines
  if (/[.,;:!?'"’”)\]]/.test(b.char)) return false; // punctuation stands apart
  return true;
}

export interface DrawOptions {
  ink: string;
  connections: boolean;
}

/** Draw a whole laid-out sentence, finished. Missing glyphs in pencil. */
export function drawPlacements(
  ctx: CanvasRenderingContext2D,
  placements: Placement[],
  tr: Transform,
  opts: DrawOptions,
): void {
  placements.forEach((pl, i) => {
    const prev = placements[i - 1];
    if (opts.connections && prev && joinable(prev, pl)) {
      const c = pl.joinStroke ?? connectorStroke(prev, pl);
      if (c) drawStroke(ctx, c, tr, opts.ink, 0.92);
    }
    if (!pl.strokes.length) {
      if (pl.char.trim()) drawPencilChar(ctx, pl, tr);
      return;
    }
    for (const s of pl.strokes) drawStroke(ctx, placedStroke(pl, s), tr, opts.ink);
  });
}

function drawPencilChar(ctx: CanvasRenderingContext2D, pl: Placement, tr: Transform): void {
  ctx.save();
  ctx.fillStyle = PENCIL;
  ctx.globalAlpha = 0.75;
  ctx.font = `${Math.round(tr.scale * 0.92)}px "Segoe Print", "Bradley Hand", cursive`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(pl.char, tr.ox + pl.x * tr.scale, tr.oy + pl.y * tr.scale);
  ctx.restore();
}

/** A pen nib dot at the writing point, with a soft ink halo. */
export function drawPenTip(
  ctx: CanvasRenderingContext2D,
  p: InkPoint,
  tr: Transform,
  ink: string,
): void {
  const x = tr.ox + p.x * tr.scale;
  const y = tr.oy + p.y * tr.scale;
  ctx.save();
  const halo = ctx.createRadialGradient(x, y, 0, x, y, 13);
  halo.addColorStop(0, ink + '33');
  halo.addColorStop(1, ink + '00');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(x, y, 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * The training pad's guides: a ghost of the letter to copy, a baseline,
 * an x-height line and a cap line — the three lines school paper gives you.
 */
export function drawPadGuides(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  char: string,
  hasInk: boolean,
): { baseline: number; capTop: number; xHeight: number } {
  const baseline = h * 0.78;
  const capTop = h * 0.16;
  // Cap height is 1.38 x-heights in glyph space, so the x-height line
  // sits at 1/1.38 of the way up from baseline to cap line.
  const xHeight = baseline - (baseline - capTop) / 1.38;

  ctx.save();
  // ghost letter, centred, sitting on the baseline
  ctx.font = `${Math.round((baseline - capTop) / 0.72)}px "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = hasInk ? 'rgba(90,106,134,0.10)' : 'rgba(90,106,134,0.20)';
  ctx.fillText(char, w / 2, baseline);

  const guide = (y: number, colour: string, dash: number[]) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(10, y);
    ctx.lineTo(w - 10, y);
    ctx.stroke();
  };
  guide(baseline, 'rgba(178,58,46,0.55)', []); // baseline, red like a teacher's
  guide(xHeight, 'rgba(90,106,134,0.35)', [5, 5]);
  guide(capTop, 'rgba(90,106,134,0.22)', [2, 6]);
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(138,143,152,0.9)';
  ctx.font = '11px -apple-system, "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('baseline', 12, baseline + 16);
  ctx.fillText('x-height', 12, xHeight - 5);
  ctx.restore();
  return { baseline, capTop, xHeight };
}

/** Ruled lines aligned to baselines, drawn under a sentence. */
export function drawBaselines(
  ctx: CanvasRenderingContext2D,
  placements: Placement[],
  tr: Transform,
  widthPx: number,
): void {
  const ys = [
    ...new Set(placements.filter((p) => p.char.trim()).map((p) => Math.round(p.y * 20) / 20)),
  ];
  ctx.save();
  ctx.strokeStyle = 'rgba(160,182,214,0.55)';
  ctx.lineWidth = 1;
  for (const y of ys) {
    const py = tr.oy + y * tr.scale + 2;
    ctx.beginPath();
    ctx.moveTo(8, py);
    ctx.lineTo(widthPx - 8, py);
    ctx.stroke();
  }
  ctx.restore();
}
