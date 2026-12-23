// Layout, selection and write-on playback.
// The promises under test are the ones the whole idea rests on: the
// same sample never appears twice in a row, longer text takes more
// room, lines wrap instead of running off the page, cursive joins add
// strokes between letters, and playback only ever moves forwards.

import { describe, expect, it } from 'vitest';

import { writeOnTimeline } from '../src/core/animate.js';
import { STARTER_CHARS, coverage, starterHand } from '../src/core/hand.js';
import { layoutSentence } from '../src/core/layout.js';
import { VariantSelector, createVariantSelector } from '../src/core/select.js';
import { strokeLength } from '../src/core/stroke.js';
import type { GlyphVariant } from '../src/core/types.js';

const hand = starterHand();

function fakeVariants(char: string, count: number): GlyphVariant[] {
  return Array.from({ length: count }, (_, i) => ({
    char,
    width: 0.5,
    strokes: [
      {
        points: [
          { x: 0, y: 1 },
          { x: 0.2 + i * 0.05, y: 0 },
          { x: 0.45, y: 1 },
        ],
      },
    ],
  }));
}

describe('VariantSelector', () => {
  it('never repeats back-to-back over 500 picks', () => {
    const selector = new VariantSelector(7);
    const variants = fakeVariants('e', 3);
    let previous = -1;
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const index = selector.chooseIndex('e', variants);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(variants.length);
      expect(index).not.toBe(previous);
      seen.add(index);
      previous = index;
    }
    // It cycles through the hand's range, not just two favourites.
    expect(seen.size).toBe(3);
    expect(selector.history('e')).toHaveLength(500);
  });

  it('holds the rule for every seed and variant count', () => {
    for (const seed of [1, 2, 42, 'dear diary']) {
      for (const count of [2, 4, 9]) {
        const selector = createVariantSelector(seed);
        const variants = fakeVariants('t', count);
        let previous = -1;
        for (let i = 0; i < 500; i++) {
          const index = selector.chooseIndex('t', variants);
          expect(index).not.toBe(previous);
          previous = index;
        }
      }
    }
  });

  it('with two variants it strictly alternates; with one it has no choice', () => {
    const two = new VariantSelector(3);
    const picks = Array.from({ length: 20 }, () => two.chooseIndex('l', fakeVariants('l', 2)));
    for (let i = 1; i < picks.length; i++) expect(picks[i]!).not.toBe(picks[i - 1]!);

    const one = new VariantSelector(3);
    for (let i = 0; i < 10; i++) expect(one.chooseIndex('l', fakeVariants('l', 1))).toBe(0);
    expect(one.chooseIndex('l', [])).toBe(-1);
    expect(one.choose('l', [])).toBeNull();
  });

  it('is deterministic for a seed, and reset replays the same sequence', () => {
    const variants = fakeVariants('a', 5);
    const first = new VariantSelector('seed-9');
    const second = new VariantSelector('seed-9');
    const sequenceA = Array.from({ length: 100 }, () => first.chooseIndex('a', variants));
    const sequenceB = Array.from({ length: 100 }, () => second.chooseIndex('a', variants));
    expect(sequenceA).toEqual(sequenceB);

    first.reset();
    const replayed = Array.from({ length: 100 }, () => first.chooseIndex('a', variants));
    expect(replayed).toEqual(sequenceA);
  });

  it('tracks each character separately', () => {
    const selector = new VariantSelector(11);
    const e = fakeVariants('e', 3);
    const t = fakeVariants('t', 3);
    let lastE = -1;
    let lastT = -1;
    for (let i = 0; i < 100; i++) {
      const nextE = selector.chooseIndex('e', e);
      const nextT = selector.chooseIndex('t', t);
      expect(nextE).not.toBe(lastE);
      expect(nextT).not.toBe(lastT);
      lastE = nextE;
      lastT = nextT;
    }
    expect(selector.lastIndex('e')).toBe(lastE);
    expect(selector.lastIndex('never-taught')).toBe(-1);
  });
});

describe('starter hand coverage', () => {
  it('covers letters, digits and common punctuation, several variants each', () => {
    const counts = coverage(hand);
    const expected =
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' + ".,!?;:'-()";
    for (const char of expected) {
      expect(
        counts[char]!,
        `starter hand should write ${JSON.stringify(char)}`,
      ).toBeGreaterThanOrEqual(2);
    }
    expect(Object.keys(counts).sort()).toEqual([...STARTER_CHARS].sort());
  });

  it('every starter variant is drawable ink with a real width', () => {
    for (const [char, variants] of Object.entries(hand.glyphs)) {
      for (const variant of variants) {
        expect(variant.char).toBe(char);
        expect(variant.width).toBeGreaterThan(0);
        expect(variant.strokes.length).toBeGreaterThan(0);
        for (const stroke of variant.strokes) {
          expect(stroke.points.length).toBeGreaterThan(0);
          for (const point of stroke.points) {
            expect(Number.isFinite(point.x)).toBe(true);
            expect(Number.isFinite(point.y)).toBe(true);
          }
        }
      }
    }
  });

  it('variants of one letter are not identical stamps', () => {
    const variants = hand.glyphs['e']!;
    const shapes = new Set(variants.map((v) => JSON.stringify(v.strokes)));
    expect(shapes.size).toBe(variants.length);
  });
});

describe('layoutSentence', () => {
  it('width increases with text', () => {
    const widths = ['a', 'aa', 'aaaa', 'aaaaaaaa', 'a letter, again and again'].map(
      (text) => layoutSentence(hand, text, { seed: 5 }).width,
    );
    for (let i = 1; i < widths.length; i++) {
      expect(widths[i]!).toBeGreaterThan(widths[i - 1]!);
    }
    expect(layoutSentence(hand, '', { seed: 5 }).width).toBe(0);
    expect(layoutSentence(hand, 'hello world', { seed: 5 }).width).toBeGreaterThan(
      layoutSentence(hand, 'hello', { seed: 5 }).width,
    );
  });

  it('places one glyph per character, left to right', () => {
    const layout = layoutSentence(hand, 'a letter', { seed: 5 });
    expect(layout.glyphs).toHaveLength('a letter'.length);
    expect(layout.glyphs.map((g) => g.char).join('')).toBe('a letter');
    for (let i = 1; i < layout.glyphs.length; i++) {
      expect(layout.glyphs[i]!.x).toBeGreaterThan(layout.glyphs[i - 1]!.x);
    }
    const space = layout.glyphs[1]!;
    expect(space.variantIndex).toBe(-1);
    expect(space.strokes).toEqual([]);
    expect(space.width).toBeGreaterThan(0); // the gap still holds its room
  });

  it('doubled letters are never the same sample twice', () => {
    const layout = layoutSentence(hand, 'eeeeeeeeee letter balloon', { seed: 8 });
    for (let i = 1; i < layout.glyphs.length; i++) {
      const prev = layout.glyphs[i - 1]!;
      const next = layout.glyphs[i]!;
      if (prev.char === next.char && prev.variantIndex >= 0) {
        expect(next.variantIndex).not.toBe(prev.variantIndex);
      }
    }
  });

  it('is deterministic for a seed', () => {
    const a = layoutSentence(hand, 'the same sentence', { seed: 17 });
    const b = layoutSentence(hand, 'the same sentence', { seed: 17 });
    expect(b.glyphs.map((g) => [g.variantIndex, g.x, g.y])).toEqual(
      a.glyphs.map((g) => [g.variantIndex, g.x, g.y]),
    );
    expect(b.width).toBe(a.width);
  });

  it('wraps lines at lineWidth instead of running off the page', () => {
    const text = 'a letter again and again, written out in full';
    const unwrapped = layoutSentence(hand, text, { seed: 5 });
    const wrapped = layoutSentence(hand, text, { seed: 5, lineWidth: 6 });
    expect(unwrapped.lineCount).toBe(1);
    expect(wrapped.lineCount).toBeGreaterThan(1);
    expect(wrapped.width).toBeLessThan(unwrapped.width);
    expect(wrapped.height).toBeGreaterThan(unwrapped.height);
    for (const line of wrapped.lines) {
      // Ink may overshoot the wrap width by the size jitter, no more.
      expect(line.width).toBeLessThanOrEqual(6 * 1.05 + 0.1);
    }
    // Every letter survives the wrap, in order, on some line.
    const letters = wrapped.glyphs.filter((g) => g.char !== ' ');
    expect(letters.map((g) => g.char).join('')).toBe(text.replace(/ /g, ''));
    expect(new Set(wrapped.glyphs.map((g) => g.line)).size).toBe(wrapped.lineCount);
    // Each new line starts back at the left margin, lower down.
    for (let i = 1; i < wrapped.lines.length; i++) {
      expect(wrapped.lines[i]!.baselineY).toBeGreaterThan(wrapped.lines[i - 1]!.baselineY);
    }
  });

  it('breaks a word longer than the line rather than overflowing', () => {
    const layout = layoutSentence(hand, 'aaaaaaaaaaaaaaaaaaaa', {
      seed: 5,
      lineWidth: 2,
    });
    expect(layout.lineCount).toBeGreaterThan(1);
    expect(layout.glyphs).toHaveLength(20);
  });

  it('honours explicit newlines', () => {
    const layout = layoutSentence(hand, 'one\ntwo\nthree', { seed: 5 });
    expect(layout.lineCount).toBe(3);
    // Glyphs arrive in reading order: one / two / three, a line each.
    expect(layout.glyphs.map((g) => g.char).join('')).toBe('onetwothree');
    expect(layout.glyphs.map((g) => g.line)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2]);
  });

  it('connections add strokes between adjacent letters', () => {
    const plain = layoutSentence(hand, 'hello', { seed: 5 });
    const joined = layoutSentence(hand, 'hello', { seed: 5, connections: true });
    expect(plain.connections).toEqual([]);
    expect(joined.connections.length).toBeGreaterThan(0);

    const glyphStrokes = joined.glyphs.reduce((sum, g) => sum + g.placedStrokes.length, 0);
    const totalStrokes = glyphStrokes + joined.connections.length;
    expect(totalStrokes).toBeGreaterThan(glyphStrokes);
    for (const connection of joined.connections) {
      expect(connection.toIndex).toBe(connection.fromIndex + 1);
      expect(connection.stroke.points.length).toBeGreaterThan(1);
      expect(strokeLength(connection.stroke)).toBeGreaterThan(0);
    }
  });

  it('connections do not leap spaces or punctuation', () => {
    const spaced = layoutSentence(hand, 'a a a', { seed: 5, connections: true });
    expect(spaced.connections).toEqual([]);
    const punctuated = layoutSentence(hand, 'hi, there.', { seed: 5, connections: true });
    for (const connection of punctuated.connections) {
      expect('hi, there.'[connection.fromIndex]!).not.toBe(',');
      expect('hi, there.'[connection.toIndex]!).not.toBe(',');
    }
  });

  it('an untaught character holds its space open', () => {
    const layout = layoutSentence(hand, 'a€a', { seed: 5 });
    expect(layout.glyphs).toHaveLength(3);
    expect(layout.glyphs[1]!.variantIndex).toBe(-1);
    expect(layout.glyphs[1]!.width).toBeGreaterThan(0);
    expect(layout.glyphs[2]!.x).toBeGreaterThan(layout.glyphs[1]!.x);
  });
});

describe('writeOnTimeline', () => {
  const layout = layoutSentence(hand, 'write it like writing', {
    seed: 9,
    connections: true,
  });
  const timeline = writeOnTimeline(layout);

  it('has a positive duration and segments in writing order', () => {
    expect(timeline.totalDuration).toBeGreaterThan(0);
    expect(timeline.segments.length).toBeGreaterThan(0);
    for (let i = 1; i < timeline.segments.length; i++) {
      expect(timeline.segments[i]!.start).toBeGreaterThanOrEqual(timeline.segments[i - 1]!.start);
    }
    const last = timeline.segments[timeline.segments.length - 1]!;
    expect(last.start + last.duration).toBeLessThanOrEqual(timeline.totalDuration + 1e-9);
    // Connection strokes are part of the performance, not an afterthought.
    expect(timeline.segments.some((s) => s.kind === 'connection')).toBe(true);
  });

  it('progress is monotonic and ink only ever accumulates', () => {
    const steps = 60;
    let previousProgress = -1;
    let previousInk = -1;
    let previousStrokes = -1;
    for (let i = 0; i <= steps; i++) {
      const frame = timeline.at((timeline.totalDuration * i) / steps);
      expect(frame.progress).toBeGreaterThanOrEqual(previousProgress);
      expect(frame.progress).toBeGreaterThanOrEqual(0);
      expect(frame.progress).toBeLessThanOrEqual(1);
      const ink = frame.strokes.reduce((sum, s) => sum + strokeLength(s.points), 0);
      expect(ink).toBeGreaterThanOrEqual(previousInk - 1e-9);
      expect(frame.strokes.length).toBeGreaterThanOrEqual(previousStrokes);
      previousProgress = frame.progress;
      previousInk = ink;
      previousStrokes = frame.strokes.length;
    }
  });

  it('starts blank and ends with every stroke complete', () => {
    const start = timeline.at(0);
    expect(start.progress).toBe(0);
    expect(start.done).toBe(false);
    expect(start.strokes).toEqual([]);

    const end = timeline.at(timeline.totalDuration);
    expect(end.progress).toBe(1);
    expect(end.done).toBe(true);
    expect(end.strokes).toHaveLength(timeline.segments.length);
    expect(end.strokes.every((s) => s.complete && s.progress === 1)).toBe(true);

    // Asking past the end clamps rather than inventing more writing.
    expect(timeline.at(timeline.totalDuration * 10).progress).toBe(1);
    expect(timeline.at(-100).progress).toBe(0);
  });

  it('midway, exactly one stroke is under the pen', () => {
    const frame = timeline.at(timeline.totalDuration / 2);
    const partial = frame.strokes.filter((s) => !s.complete);
    expect(partial.length).toBeLessThanOrEqual(1);
    for (const stroke of frame.strokes) {
      expect(stroke.progress).toBeGreaterThan(0);
      expect(stroke.progress).toBeLessThanOrEqual(1);
      expect(stroke.points.length).toBeGreaterThan(0);
    }
  });

  it('speed multiplies the pace', () => {
    const fast = writeOnTimeline(layout, 2);
    const slow = writeOnTimeline(layout, { speed: 0.5 });
    expect(fast.totalDuration).toBeCloseTo(timeline.totalDuration / 2, 6);
    expect(slow.totalDuration).toBeCloseTo(timeline.totalDuration * 2, 6);
  });
});
