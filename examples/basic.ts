// basic.ts — untype in one small file.
//
// untype isn't on npm yet, so here the import points at the source —
// that's the path that resolves from a fresh clone. (Once it's
// published, the same names will come `from 'untype'`.)
//
//   npm install
//   npx tsx examples/basic.ts        (tsx isn't a dependency; npx
//                                     fetches it, or use any
//                                     TS-aware runner you have)
//
// It lays out one sentence in the starter hand, teaches a hand one
// letter, and prints what came out. Rendering is left to you — the
// strokes are already placed, drawing them is a polyline per stroke.

import {
  starterHand,
  createHand,
  addVariant,
  normalizeGlyph,
  layoutSentence,
  writeOnTimeline,
  exportHandJSON,
  exportSVG,
  coverage,
} from '../src/index.js';

// --- a hand that can already write ----------------------------------------

// Three variants of every letter, digit and common punctuation mark.
// Deterministic: the same starter hand every run.
const hand = starterHand();

// --- lay out a sentence ----------------------------------------------------

const layout = layoutSentence(hand, 'a letter, again', {
  seed: 7, // same seed, same sentence, same hand. Change it, new day.
  size: 48, // one x-height in output units — think pixels
  connections: true, // join adjacent letters, cursive-style
  // lineWidth: 480,   // wrap at this width; wrapping never changes
  //                   // which variant a letter got
});

for (const glyph of layout.glyphs) {
  if (glyph.variantIndex < 0) {
    console.log(`${JSON.stringify(glyph.char)}  (gap — space, or never taught)`);
    continue;
  }
  // glyph.strokes are in output space and in writing order: stroke by
  // stroke, points as { x, y, pressure?, t?, w? }. On a canvas, one
  // polyline per stroke, line width from point.w as it stands — the
  // layout already scaled w into output units, so don't multiply by
  // size again.
  console.log(
    `${glyph.char}  sample #${glyph.variantIndex}  ` +
      `x=${glyph.x.toFixed(1)}  baseline=${glyph.y.toFixed(1)}  ` +
      `${glyph.strokes.length} stroke(s)`,
  );
}
console.log(
  `layout: ${layout.width.toFixed(0)} x ${layout.height.toFixed(0)} units, ` +
    `${layout.glyphs.length} glyphs`,
);

// --- replay it as writing --------------------------------------------------

// at(t) answers: what is on the page at this moment? Completed strokes
// whole, the current stroke cut where the pen is, the rest not yet there.
const timeline = writeOnTimeline(layout, { speed: 1 });
const halfway = timeline.at(timeline.totalDuration / 2);
console.log(
  `writing takes ${(timeline.totalDuration / 1000).toFixed(1)}s; ` +
    `halfway through, ${halfway.strokes.length} strokes are on the page`,
);

// --- teach your own hand ---------------------------------------------------

const myHand = createHand('my hand');

// Strokes as a capture pad would record them, in draw order. top and
// baseline are the guide lines written between, in capture units —
// passing them keeps ascenders taller than x-height letters.
addVariant(
  myHand,
  normalizeGlyph(
    [
      {
        points: [
          { x: 12, y: 30, pressure: 0.4, t: 0 },
          { x: 20, y: 14, pressure: 0.7, t: 90 },
          { x: 31, y: 30, pressure: 0.5, t: 210 },
        ],
      },
      {
        points: [
          { x: 31, y: 14, pressure: 0.6, t: 320 },
          { x: 31, y: 32, pressure: 0.3, t: 430 },
        ],
      },
    ],
    { char: 'a', top: 12, baseline: 32 },
  ),
);
// ...several more 'a's, then the rest of the alphabet.
// How many of each, and why: train-your-hand.md, next to this file.
console.log('my hand so far:', coverage(myHand));

// --- keep it, share it -----------------------------------------------------

// A whole hand as plain, versioned JSON. Save it, back it up, load it
// elsewhere with parseHand. It should outlive this repo.
const handAsJson = exportHandJSON(hand);
console.log(`hand file: ${handAsJson.length} bytes of JSON`);

// And one sentence as a standalone SVG, pen width and all.
const svg = exportSVG(layout, { stroke: '#1d3a8f' });
console.log(`sentence as SVG: ${svg.length} bytes`);
