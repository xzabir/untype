// The shapes everything else in untype is built from.
//
// Glyph space
// -----------
// All stored strokes live in "em" units relative to the x-height:
//   y = 0     top of a lowercase letter (the x-height line)
//   y = 1     baseline
//   y = -0.38 ascender / capital height
//   y = 1.38  descender depth
//   x = 0     left edge of the glyph
// `y` grows downwards, like every canvas you will draw this on, and a
// variant's `width` is how far the pen advances after it, in the same
// units. Normalise captured strokes into this space before storing them;
// after that, position and scale are the layout's business and the wobble
// is left alone.

/**
 * One sampled point of a pen stroke, in glyph space.
 *
 * `t` is milliseconds from the first point of the first stroke of the
 * variant — it is what makes playback feel like the writer's hesitations
 * rather than a metronome. `pressure` is 0-1 if the pen reported it, and
 * `w` is the pen width in em units where a capture or renderer has
 * already turned pressure into a nib. All three are optional: a mouse
 * has no pressure, and a sample with no timing can still be laid out,
 * it just cannot be replayed at its own speed.
 */
export interface StrokePoint {
  x: number;
  y: number;
  t?: number;
  pressure?: number;
  w?: number;
}

/** Short name for a stroke point, for geometry code that says it a lot. */
export type Point = StrokePoint;

/**
 * One continuous pen-down movement. Strokes are kept in the order they
 * were written — a letter is a small performance, not just a shape.
 * Cross the `t` last, dot the `i` when you dot it.
 */
export interface Stroke {
  points: StrokePoint[];
}

/**
 * One writing of one character. A hand keeps several variants per
 * character and picks a different one each time the character occurs, so
 * a sentence never repeats itself exactly. `width` is the advance width
 * in em units.
 */
export interface GlyphVariant {
  char: string;
  strokes: Stroke[];
  width: number;
  /** Stable name for this sample (e.g. "e#4"), when it has one. */
  id?: string;
}

/**
 * A whole hand: every variant of every character, keyed by character.
 * Plain data on purpose — a hand should survive as a JSON file long
 * after this repo is gone.
 */
export interface Hand {
  name: string;
  glyphs: Record<string, GlyphVariant[]>;
}

/**
 * One glyph placed in a laid-out sentence. `x`/`y` are where the glyph's
 * origin (its left edge, on the baseline) sits in layout space; `scale`
 * and `rotation` (radians) are the small per-occurrence differences a
 * living hand makes — no two letters sit quite the same. `strokes` are
 * already transformed into layout space, ready to draw as they are;
 * `x`, `y`, `scale`, and `rotation` record how they got there.
 * `variantIndex` is which variant of the character was chosen, or
 * -1 when the hand has no variant for it (a space, or a letter it was
 * never taught) — those still hold their width open, so the gap shows
 * where a letter should be.
 */
export interface LayoutGlyph {
  char: string;
  variantIndex: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  strokes: Stroke[];
}

/** A sentence laid out in em units, ready for a renderer. */
export interface SentenceLayout {
  glyphs: LayoutGlyph[];
  width: number;
  height: number;
}
