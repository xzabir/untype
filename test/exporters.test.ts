// Exporters: a hand as a file you can keep, a sentence as an SVG.
// The round-trip is the point — what you taught it is what you get
// back, stroke for stroke — and an SVG of writing must actually
// contain the writing, one path per stroke at least.

import { describe, expect, it } from 'vitest';

import { addVariant, coverage, createHand, starterHand } from '../src/core/hand.js';
import { layoutSentence } from '../src/core/layout.js';
import type { Hand, Stroke, StrokePoint } from '../src/core/types.js';
import { HAND_FORMAT, exportHandJSON, parseHand } from '../src/exporters/json.js';
import { exportGlyphSVG, exportSVG } from '../src/exporters/svg.js';

/** Points of a stroke, whichever wrapper a parsed file hands back. */
function pointsOf(stroke: Stroke | StrokePoint[]): StrokePoint[] {
  return Array.isArray(stroke) ? stroke : stroke.points;
}

function countPaths(svg: string): number {
  return (svg.match(/<path[\s>]/g) ?? []).length;
}

function countCircles(svg: string): number {
  return (svg.match(/<circle[\s>]/g) ?? []).length;
}

function totalVariants(hand: Hand): number {
  return Object.values(hand.glyphs).reduce((sum, variants) => sum + variants.length, 0);
}

describe('hand JSON', () => {
  it('round-trips the starter hand', () => {
    const hand = starterHand();
    const json = exportHandJSON(hand);
    const back = parseHand(json);

    expect(coverage(back)).toEqual(coverage(hand));
    expect(totalVariants(back)).toBe(totalVariants(hand));

    // Stroke for stroke, point for point (export rounds to 1e-6).
    for (const char of ['a', 'e', 't', 'Q', '7', '.']) {
      const before = hand.glyphs[char]!;
      const after = back.glyphs[char]!;
      expect(after).toHaveLength(before.length);
      before.forEach((variant, v) => {
        expect(after[v]!.width).toBeCloseTo(variant.width, 6);
        expect(after[v]!.strokes).toHaveLength(variant.strokes.length);
        variant.strokes.forEach((stroke, s) => {
          const beforePoints = pointsOf(stroke);
          const afterPoints = pointsOf(after[v]!.strokes[s]!);
          expect(afterPoints).toHaveLength(beforePoints.length);
          beforePoints.forEach((point, p) => {
            expect(afterPoints[p]!.x).toBeCloseTo(point.x, 6);
            expect(afterPoints[p]!.y).toBeCloseTo(point.y, 6);
          });
        });
      });
    }
  });

  it('round-trips a taught hand, pressure and timing included', () => {
    const hand = createHand('my hand');
    addVariant(hand, {
      char: 'a',
      width: 0.52,
      strokes: [
        {
          points: [
            { x: 0.44, y: 0.16, t: 0, pressure: 0.4 },
            { x: 0.13, y: 0.07, t: 90, pressure: 0.7 },
            { x: 0.17, y: 0.94, t: 210, pressure: 0.5 },
          ],
        },
        {
          points: [
            { x: 0.45, y: 0.06, t: 320, pressure: 0.6 },
            { x: 0.45, y: 0.94, t: 430, pressure: 0.3 },
          ],
        },
      ],
    });
    addVariant(hand, {
      char: 'a',
      width: 0.5,
      strokes: [
        {
          points: [
            { x: 0.4, y: 0.2 },
            { x: 0.1, y: 0.9 },
            { x: 0.44, y: 0.9 },
          ],
        },
      ],
    });

    const back = parseHand(exportHandJSON(hand));
    expect(coverage(back)).toEqual({ a: 2 });
    const first = back.glyphs['a']![0]!;
    expect(first.width).toBeCloseTo(0.52, 6);
    const points = pointsOf(first.strokes[0]!);
    expect(points.map((p) => p.t)).toEqual([0, 90, 210]);
    expect(points.map((p) => p.pressure)).toEqual([0.4, 0.7, 0.5]);
    expect(pointsOf(first.strokes[1]!).map((p) => p.t)).toEqual([320, 430]);
  });

  it('writes the versioned format, deterministically', () => {
    const hand = starterHand();
    const json = exportHandJSON(hand);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    expect(parsed.format).toBe(HAND_FORMAT);
    expect(parsed.version).toBe(1);
    // Same hand, same file, byte for byte — and re-exporting the
    // parsed hand changes nothing. That is what round-trip means.
    expect(exportHandJSON(hand)).toBe(json);
    expect(exportHandJSON(parseHand(json))).toBe(json);
  });

  it('rejects files that are not hands', () => {
    expect(() => parseHand('not json at all')).toThrow();
    expect(() => parseHand('{"format":"someone-else/9","glyphs":{}}')).toThrow();
    expect(() => parseHand('{"glyphs":{"a":[{"strokes":[[{"x":"left","y":0}]]}]}}')).toThrow();
  });
});

describe('SVG export', () => {
  const hand = starterHand();

  it('draws a laid-out sentence: at least one path per glyph stroke', () => {
    const layout = layoutSentence(hand, 'hello', { seed: 4 });
    const svg = exportSVG(layout);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('viewBox=');
    expect(svg).toContain('<title>hello</title>');

    const glyphStrokes = layout.glyphs.reduce((sum, g) => sum + g.strokes.length, 0);
    expect(glyphStrokes).toBeGreaterThan(0);
    // Variable pen width may split a stroke into several paths, and a
    // dot may render as a circle, but no stroke may vanish.
    expect(countPaths(svg) + countCircles(svg)).toBeGreaterThanOrEqual(glyphStrokes);
    expect(countPaths(svg)).toBeGreaterThan(0);
  });

  it('path count grows with the text', () => {
    const short = countPaths(exportSVG(layoutSentence(hand, 'hi', { seed: 4 })));
    const long = countPaths(
      exportSVG(layoutSentence(hand, 'hello there, written out', { seed: 4 })),
    );
    expect(short).toBeGreaterThan(0);
    expect(long).toBeGreaterThan(short);
  });

  it('a single glyph exports exactly its strokes as paths', () => {
    // Uniform pressure means one pen width, so no stroke is split:
    // three strokes in, three paths out. The dot is a circle.
    const variant = {
      char: 'i',
      width: 0.3,
      strokes: [
        {
          points: [
            { x: 0.15, y: 0.05, pressure: 0.5 },
            { x: 0.13, y: 0.58, pressure: 0.5 },
            { x: 0.15, y: 1, pressure: 0.5 },
          ],
        },
        { points: [{ x: 0.16, y: -0.27, pressure: 0.5 }] },
        {
          points: [
            { x: 0.02, y: 1, pressure: 0.5 },
            { x: 0.28, y: 1, pressure: 0.5 },
          ],
        },
      ],
    };
    const svg = exportGlyphSVG(variant as unknown as Parameters<typeof exportGlyphSVG>[0]);
    expect(countPaths(svg)).toBe(2);
    expect(countCircles(svg)).toBe(1);
    expect(countPaths(svg) + countCircles(svg)).toBe(variant.strokes.length);
  });

  it('exports a starter glyph with a path for every stroke', () => {
    const variant = hand.glyphs['t']![0]!; // stem and crossbar
    const svg = exportGlyphSVG(variant as unknown as Parameters<typeof exportGlyphSVG>[0]);
    expect(countPaths(svg) + countCircles(svg)).toBeGreaterThanOrEqual(variant.strokes.length);
  });

  it('escapes the title and honours ink and background', () => {
    const layout = layoutSentence(hand, 'hi', { seed: 4 });
    const svg = exportSVG(layout, {
      title: 'a & <b>',
      stroke: '#26324d',
      background: '#fdfaf2',
    });
    expect(svg).toContain('a &amp; &lt;b&gt;');
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('#26324d');
    expect(svg).toContain('<rect');
    expect(svg).toContain('#fdfaf2');
  });

  it('spaces and untaught characters draw nothing but hold their width', () => {
    const withGap = exportSVG(layoutSentence(hand, 'a € a', { seed: 4 }));
    const withoutGap = exportSVG(layoutSentence(hand, 'aa', { seed: 4 }));
    const widthOf = (svg: string) => Number(/<svg[^>]* width="([\d.]+)"/.exec(svg)?.[1]);
    expect(widthOf(withGap)).toBeGreaterThan(widthOf(withoutGap));
  });
});
