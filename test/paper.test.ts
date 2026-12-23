// The notebook page's side of the bargain.
//
// The core layout speaks its own units — size per x-height, pixels
// when the page asks for 48 — and the sheet speaks ems. Every glyph
// has to cross over, including the ones with no strokes: a space, or
// a letter the hand was never taught. One of those left behind in
// pixels is a glyph 48ems wide, and the sheet shrinks the whole
// sentence to fit it. That is not hypothetical: the demo's own
// opening sentence contains an em dash the starter hand can't write.

import { describe, expect, it } from 'vitest';

import { starterHand } from '../src/core/hand.js';
import { layoutSentence } from '../src/core/layout.js';
import { placementsBBox, toEms, type Placement } from '../src/paper/canvas.js';

describe('toEms', () => {
  it('converts a pixel layout back to ems', () => {
    expect(toEms(221.6, 48)).toBeCloseTo(4.62, 2);
    expect(toEms(21.6, 48)).toBeCloseTo(0.45, 5);
    expect(toEms(0, 48)).toBe(0);
  });

  it('leaves em layouts and missing values alone', () => {
    expect(toEms(4.62, 1)).toBe(4.62);
    expect(toEms(4.62, undefined)).toBe(4.62);
    expect(toEms(undefined, 48)).toBeUndefined();
  });
});

describe('the opening sentence on the sheet', () => {
  it('keeps the untaught em dash in ems, so the sentence is not shrunk to fit it', () => {
    // The demo page's first render, near enough: a 568px sheet, the
    // size slider at 52, the layout asked for at 48 units per em.
    const text = 'the quick brown fox jumps over the lazy dog — twice, never the same way.';
    const maxWidthEm = (568 - 52) / 52;
    const layout = layoutSentence(starterHand(), text, {
      seed: 7,
      connections: true,
      lineHeight: 1.55,
      size: 48,
      lineWidth: maxWidthEm * 48,
    });

    // Placement boxes the way the page adapter builds them: x, y and
    // width crossed into ems whether the glyph has strokes or not.
    const placements: Placement[] = layout.glyphs.map((glyph) => ({
      char: glyph.char,
      x: toEms(glyph.x, layout.size)!,
      y: toEms(glyph.y, layout.size)!,
      width: toEms(glyph.width, layout.size)!,
      strokes: [],
    }));

    const dash = placements.find((p) => p.char === '—')!;
    expect(dash.width).toBeCloseTo(0.45, 5); // held open in pencil, in ems
    expect(dash.x).toBeLessThan(maxWidthEm);
    expect(dash.y).toBeLessThan(6);

    // The bounds the sheet fits itself to: one notebook column wide,
    // five lines tall — not hundreds of ems of phantom dash.
    const box = placementsBBox(placements, false);
    expect(box.maxX - box.minX).toBeLessThanOrEqual(maxWidthEm + 0.5);
    expect(box.maxY - box.minY).toBeLessThan(9);
    // And the fit the page computes from those bounds keeps the
    // slider's 52px em instead of collapsing it.
    const scale = Math.min(52, (568 - 48) / (box.maxX - box.minX));
    expect(scale).toBe(52);
  });
});
