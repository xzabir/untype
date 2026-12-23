// Write-on playback: a laid-out sentence, replayed as writing.
//
// The timeline walks the layout in reading order — glyph strokes in
// the order they were captured, connection strokes in the gap they
// bridge — and gives each stroke a duration from its arc length and
// a pen speed, with small pauses where the pen lifts, crosses a
// space, or drops to a new line. `at(time)` answers the only
// question a renderer asks: what is on the page at this moment?
// Completed strokes whole, the current stroke cut at the pen, the
// rest not yet there. Times are milliseconds; points are in layout
// space, ready to draw.

import type { SentenceLayout, Stroke, StrokePoint } from './types.js';
import { cumulativeLengths, lerpPoint, strokeLength } from './stroke.js';
import type { ConnectionStroke, PlacedGlyph } from './layout.js';

export interface TimelineOptions {
  /** Pace multiplier. 2 writes twice as fast. Default 1. */
  speed?: number;
  /**
   * Pen speed in layout units per second, before `speed`. Default
   * is 4.2 x-heights per second at the layout's size — an unhurried
   * hand.
   */
  penSpeed?: number;
  /** Pause between strokes of one glyph, ms. Default 45. */
  liftPause?: number;
  /** Pause between glyphs, ms. Default 70. */
  glyphPause?: number;
  /** Pause over a space, ms. Default 150. */
  spacePause?: number;
  /** Pause at a line break, ms. Default 280. */
  linePause?: number;
}

export interface TimelineSegment {
  kind: 'glyph' | 'connection';
  char: string;
  /** Text index of the glyph (or of the letter a connection leaves). */
  glyphIndex: number;
  /** Stroke number within its glyph; 0 for connections. */
  strokeIndex: number;
  start: number;
  duration: number;
  /** Arc length in layout units. */
  length: number;
  /** The stroke in layout space. */
  stroke: Stroke;
}

export interface PartialStroke {
  kind: 'glyph' | 'connection';
  char: string;
  glyphIndex: number;
  strokeIndex: number;
  /** Points to draw, in layout space: whole, or cut at the pen. */
  points: StrokePoint[];
  /** 0..1 along this stroke, by arc length. */
  progress: number;
  complete: boolean;
}

export interface TimelineFrame {
  time: number;
  /** 0..1 through the whole sentence, by time. */
  progress: number;
  done: boolean;
  strokes: PartialStroke[];
}

export interface WriteOnTimeline {
  totalDuration: number;
  segments: readonly TimelineSegment[];
  at(time: number): TimelineFrame;
}

const MIN_STROKE_MS = 35; // a dot still takes a moment

/**
 * Cut a stroke at a fraction of its arc length. The cut point is
 * interpolated, pressure and timing included, so the pen tip lands
 * between samples rather than snapping to them.
 */
export function partialStroke(stroke: Stroke | StrokePoint[], fraction: number): StrokePoint[] {
  const points = Array.isArray(stroke) ? stroke : stroke.points;
  if (points.length === 0 || fraction <= 0) return [];
  if (fraction >= 1) return points.map((p) => ({ ...p }));

  const cum = cumulativeLengths(points);
  const total = cum[cum.length - 1] as number;
  if (total === 0) return [{ ...(points[0] as StrokePoint) }];

  const target = fraction * total;
  const out: StrokePoint[] = [{ ...(points[0] as StrokePoint) }];
  for (let i = 1; i < points.length; i++) {
    const here = cum[i] as number;
    const before = cum[i - 1] as number;
    if (here >= target) {
      const seg = here - before;
      const f = seg > 0 ? (target - before) / seg : 0;
      const tip = lerpPoint(points[i - 1] as StrokePoint, points[i] as StrokePoint, f);
      const tail = out[out.length - 1] as StrokePoint;
      if (Math.hypot(tip.x - tail.x, tip.y - tail.y) > 1e-9) out.push(tip);
      return out;
    }
    out.push({ ...(points[i] as StrokePoint) });
  }
  return out;
}

/**
 * The pen does not move at constant speed within a stroke: it
 * accelerates away from the touchdown and settles into the lift.
 * This easing keeps the average speed but softens both ends;
 * derivative stays positive, so the pen never runs backwards.
 */
function easeStroke(f: number): number {
  return f - (Math.sin(2 * Math.PI * f) / (2 * Math.PI)) * 0.35;
}

/**
 * Build the write-on timeline for a layout. `speed` may be a bare
 * multiplier or an options object. Recorded point timing is not
 * replayed literally — samples were captured at whatever size and
 * pace, so arc length at a steady pen speed reads more like one
 * hand writing the whole sentence.
 *
 * Works on a plain SentenceLayout too: its glyph strokes are
 * already in layout space, and without connection data the pen
 * simply pauses between letters.
 */
export function writeOnTimeline(
  layout: SentenceLayout,
  speed: number | TimelineOptions = 1,
): WriteOnTimeline {
  const opts: TimelineOptions = typeof speed === 'number' ? { speed } : speed;
  const pace = opts.speed != null && opts.speed > 0 ? opts.speed : 1;
  const extended = layout as Omit<SentenceLayout, 'glyphs'> & {
    size?: number;
    glyphs: PlacedGlyph[];
    connections?: ConnectionStroke[];
  };
  const size = extended.size ?? 1;
  const penSpeed = (opts.penSpeed ?? 4.2 * size) * pace;
  const liftPause = (opts.liftPause ?? 45) / pace;
  const glyphPause = (opts.glyphPause ?? 70) / pace;
  const spacePause = (opts.spacePause ?? 150) / pace;
  const linePause = (opts.linePause ?? 280) / pace;

  const glyphs = extended.glyphs ?? [];
  const connectionAfter = new Map<number, ConnectionStroke>();
  for (const c of extended.connections ?? []) connectionAfter.set(c.fromIndex, c);

  const segments: TimelineSegment[] = [];
  let clock = 0;
  let prevLine = glyphs.length > 0 ? ((glyphs[0] as PlacedGlyph).line ?? 0) : 0;

  const addSegment = (
    kind: TimelineSegment['kind'],
    char: string,
    glyphIndex: number,
    strokeIndex: number,
    stroke: Stroke,
  ) => {
    const length = strokeLength(stroke);
    const duration = Math.max(MIN_STROKE_MS / pace, (length / penSpeed) * 1000);
    segments.push({ kind, char, glyphIndex, strokeIndex, start: clock, duration, length, stroke });
    clock += duration;
  };

  glyphs.forEach((glyph, position) => {
    const line = glyph.line ?? 0;
    const index = glyph.index ?? position;
    if (position > 0) {
      if (line !== prevLine) clock += linePause;
      else if (glyph.char === ' ') clock += spacePause;
      else if (!connectionAfter.has((glyphs[position - 1] as PlacedGlyph).index ?? position - 1)) {
        clock += glyphPause;
      }
      // With a connection, the join itself is the travel; no pause.
    }
    prevLine = line;

    const placed = glyph.placedStrokes ?? glyph.strokes;
    placed.forEach((stroke, strokeIndex) => {
      if (strokeIndex > 0) clock += liftPause;
      if (stroke.points.length > 0) addSegment('glyph', glyph.char, index, strokeIndex, stroke);
    });

    const connection = connectionAfter.get(index);
    if (connection && connection.stroke.points.length > 0) {
      addSegment('connection', glyph.char, index, 0, connection.stroke);
    }
  });

  const totalDuration = clock;

  return {
    totalDuration,
    segments,
    at(time: number): TimelineFrame {
      const t = Math.max(0, Math.min(time, totalDuration));
      const strokes: PartialStroke[] = [];
      for (const segment of segments) {
        if (t <= segment.start && t < totalDuration) break;
        const local = (t - segment.start) / segment.duration;
        if (local >= 1 - 1e-9 || t >= totalDuration) {
          strokes.push({
            kind: segment.kind,
            char: segment.char,
            glyphIndex: segment.glyphIndex,
            strokeIndex: segment.strokeIndex,
            points: segment.stroke.points.map((p) => ({ ...p })),
            progress: 1,
            complete: true,
          });
        } else {
          const progress = easeStroke(local);
          strokes.push({
            kind: segment.kind,
            char: segment.char,
            glyphIndex: segment.glyphIndex,
            strokeIndex: segment.strokeIndex,
            points: partialStroke(segment.stroke, progress),
            progress,
            complete: false,
          });
          break; // one pen; nothing after the current stroke exists yet
        }
      }
      return {
        time: t,
        progress: totalDuration > 0 ? t / totalDuration : 1,
        done: t >= totalDuration,
        strokes,
      };
    },
  };
}
