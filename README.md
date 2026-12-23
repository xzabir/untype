# untype

[![ci](https://github.com/xzabir/untype/actions/workflows/ci.yml/badge.svg)](https://github.com/xzabir/untype/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

_notes towards a typeface that won't sit still_

**[Try the demo →](https://xzabir.github.io/untype/)** — write each letter a
few times on the training pad, type a sentence, watch it written back in
your hand, stroke by stroke. Your samples stay in your browser; nothing is
uploaded anywhere.

A font is a lie we agreed to. Every `e` identical, every `a` stamped from
the same mould, forever. Nobody writes like that. My `e` at the start of a
word leans forward; at the end of a line it collapses a little, tired. The
second `t` in a sentence is never the first `t` again.

untype is my attempt to keep that. You write each letter several times — on
a tablet, with a mouse, however you can get strokes captured — and it keeps
the _range_ of your hand: the pressure, the spacing you naturally leave,
the order you draw strokes in, and the imperfections you'd normally edit
out. Then, when it sets a sentence, every occurrence of a letter is a
different sample of yours, and it can play the sentence back the way it was
written: stroke by stroke, in your order.

Not a handwriting font. A hand, kept.

## quickstart

untype isn't on npm yet — there's no `npm install untype` to run. For
now: clone this repo, `npm install`, and `npm run dev` for the demo
page (the full local loop is at the bottom). The snippets below write
the import the way it will read once it's published, `from 'untype'`;
inside a clone that specifier doesn't resolve yet, so from a file in
`examples/` the working path is `from '../src/index.js'` — that's what
[`examples/basic.ts`](examples/basic.ts) does.

```ts
import { starterHand, layoutSentence, writeOnTimeline } from 'untype';

// A hand that can already write: three variants of every letter, digit
// and common punctuation mark, so there's something on the page before
// you've taught it anything.
const hand = starterHand();

// Which variant of each letter, where it sits, how it leans.
// Same seed, same sentence, same hand — change the seed, new day.
const layout = layoutSentence(hand, 'a letter, again', {
  seed: 7,
  size: 48, // one x-height, in your output units (think px)
  connections: true, // join adjacent letters, cursive-style
});

for (const glyph of layout.glyphs) {
  if (glyph.variantIndex < 0) continue; // a space, or a letter never taught
  // glyph.strokes are already placed in output space, in writing order.
  // Draw each stroke's points as a polyline and you're done.
  draw(glyph.strokes);
}

// Or replay it as writing: at(t) says what's on the page at time t.
const timeline = writeOnTimeline(layout, { speed: 1 });
const frame = timeline.at(1200); // ms in: completed strokes + the pen's
// current stroke, cut where the pen is
```

Teaching it your own hand is two more functions:

```ts
import { createHand, addVariant, normalizeGlyph } from 'untype';

const myHand = createHand('my hand');

// capturedStrokes: strokes as your pad recorded them, in draw order,
// points carrying pressure/t if the pen reported them. top/baseline are
// the guide lines you wrote between — passing them keeps an "l" taller
// than an "e" and a "g" keeping its tail.
const variant = normalizeGlyph(capturedStrokes, {
  char: 'a',
  top: 40,
  baseline: 120,
});
addVariant(myHand, variant);

// ...several more 'a's, then the rest of your alphabet.
// How many of each, and why: examples/train-your-hand.md
```

A fuller, runnable version is in [`examples/basic.ts`](examples/basic.ts).

## three rules I keep coming back to

1. **Never the same sample twice in a row.** Two identical letters side by
   side (`tt`, `ee`, `ll`) is where the illusion dies first. Selection
   guarantees it whenever you have more than one variant, and weights
   recently used samples down so the hand cycles through its range instead
   of leaning on a favourite.
2. **Keep the stroke order.** A letter isn't a shape, it's a small
   performance. Cross the `t` last, dot the `i` when you dot it. Playback
   remembers.
3. **Don't clean it up.** The wobble is the handwriting. Normalise position
   and scale if you must; leave the rest alone. (There is a
   `smoothStroke` for capture jitter — use it like salt, not like soap.)

## api

Everything public is exported from the package entry point. The core is
pure data in, data out — no DOM, no canvas, no storage. Rendering is
yours; untype decides _which_ version of each letter, _where_, and _when_.

**Hands**

| function                    | what it does                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `starterHand()`             | A hand with 3 procedurally varied variants of every letter, digit and common punctuation mark. Deterministic, same every time.                                                             |
| `createHand(name?)`         | An empty hand, yours to teach.                                                                                                                                                             |
| `addVariant(hand, variant)` | Teach one more writing of a character. Copies on the way in, measures width if you didn't supply a sane one, throws on empty strokes or non-finite points. Returns the hand, for chaining. |
| `coverage(hand)`            | Variant count per character — your training to-do list.                                                                                                                                    |
| `STARTER_CHARS`             | Characters the starter hand can write, in teaching order.                                                                                                                                  |

**Layout and playback**

| function                                                    | what it does                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layoutSentence(hand, text, options?)`                      | Lays out a sentence: variant choice, placement, kerning-ish tightening, baseline wander, optional connections and line wrapping. Options: `size`, `seed`, `lineWidth`, `connections`, `lineHeight`, `letterSpacing`, `spaceWidth`, `wobble`, `rotationJitter`, `scaleJitter`. |
| `writeOnTimeline(layout, speedOrOptions?)`                  | Write-on playback. `totalDuration`, `segments`, and `at(timeMs)` → the strokes on the page at that moment, current stroke cut at the pen.                                                                                                                                     |
| `VariantSelector` / `createVariantSelector(seed, options?)` | The picking rule on its own, if you're laying out by hand. `recencyDecay` tunes how strongly recent samples are suppressed.                                                                                                                                                   |

**Strokes**

| function                                                | what it does                                                                                                                   |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `normalizeGlyph(strokes, options?)`                     | Captured strokes → a variant in glyph space. Guided with `{ top, baseline, char }`, or unguided (bounding box scaled to 1 em). |
| `smoothStroke`, `resampleStroke`                        | Tame capture jitter; even out point spacing.                                                                                   |
| `strokeLength`, `boundsOfStrokes`, `velocityProfile`, … | Geometry helpers the layout and timeline are built from.                                                                       |

**Files**

| function                                           | what it does                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exportHandJSON(hand)`                             | Your whole hand as versioned JSON (`untype/1`), deterministic byte-for-byte.                                                                                                                                                                                                                                                                               |
| `parseHand(json)`                                  | The reverse, validating as it goes. Also accepts older/bare hand files. Throws with the offending path named.                                                                                                                                                                                                                                              |
| `exportSVG(layout, options?)`                      | A laid-out sentence as a standalone SVG string, pen width and all.                                                                                                                                                                                                                                                                                         |
| `exportGlyphSVG(variant, options?)`                | One sample on its own — specimen sheets, debugging.                                                                                                                                                                                                                                                                                                        |
| `downloadText(filename, text, mimeTypeOrOptions?)` | Save a string as a file from the browser — `downloadText('my-hand.json', exportHandJSON(hand))`. MIME type guessed from the extension. Browser-only; throws where there's no document.                                                                                                                                                                     |
| `downloadBlob(filename, blob)`                     | The same for a `Blob` you already have.                                                                                                                                                                                                                                                                                                                    |
| `exporters`                                        | All of the above as one namespace — `exporters.exportHandJSON`, `exporters.parseHand`, `exporters.exportSVG`, `exporters.exportGlyphSVG`, `exporters.downloadText`, `exporters.downloadBlob`, plus `HAND_FORMAT` (`'untype/1'`) and the XML escapers — for code that would rather carry one name than nine. The individual exports are the same functions. |

A laid-out glyph:

```ts
{
  char: 't',
  glyph: 't',          // which character's variants were used (case fallback)
  variantIndex: 2,     // which sample; -1 for spaces / untaught characters
  x: 118.4, y: 71.9,   // pen position and baseline, output units
  width: 19.7,         // advance of this glyph; `advance` includes spacing
  line: 0,
  rotation: 0.008,     // the lean this occurrence happened to get
  scale: 1.01,
  strokes: [ { points: [ { x, y, pressure, t, w }, /* … */ ] } ],
}
```

Details worth knowing:

- **Deterministic.** Same seed, same sentence, same hand, every machine.
  Handwriting that reshuffles on reload reads as a bug, not as life.
- **Untaught characters** hold their width open with `variantIndex: -1`
  and no strokes. I'd rather see the gap where a letter should be than
  have the sentence silently close over it.
- **Case falls back.** Ask for `A` having only taught `a` and you get your
  `a` (the placement's `glyph` field says so). It never borrows a
  different letter's shape.
- **Wrapping never changes the writing.** Variants are chosen in reading
  order first, then lines are broken, so a narrower column doesn't give
  you a different hand.

The data model — glyph space, variants, what a point carries — is in
[`docs/hand-model.md`](docs/hand-model.md). Capture mechanics are in
[`docs/training.md`](docs/training.md), with the longer, more opinionated
version in [`examples/train-your-hand.md`](examples/train-your-hand.md).

## honest limits

Early days, honestly. What it does not do:

- **It is not a font file.** No `.ttf`, no OpenType, nothing you can
  install and type with in another app. The output is stroke data, a
  layout, and SVG/JSON export; something has to draw it. A font file
  fundamentally wants one glyph per character — contextual alternates get
  part of the way — so export needs thought, not just code. It's on the
  roadmap, caveat attached.
- **Connections are drawn, not taught.** With `connections: true` the
  layout bridges adjacent letters with a plausible join stroke. It isn't
  _your_ join — you never wrote one — and true ligatures (`th`, `ing`)
  don't exist yet.
- **Playback timing is paced, not literal.** Your samples' `t` values are
  kept, but the timeline writes at a steady pen speed with pauses, because
  samples captured at different sizes and paces replayed literally sound
  like several hands, not one.
- **Pressure becomes width, not a nib.** It's stored per point and turned
  into pen width `w`; angle, ink pooling where you pause — not yet.
- **It never reads handwriting.** No recognition. It only replays samples
  you gave it. Feed it someone else's and it will write in their hand,
  which is either a feature or a forgery tool depending on your afternoon.
- **The starter hand is not your hand.** Three nudged copies of one drawn
  alphabet. It exists so the demo writes on first load.

## roadmap

Roughly in the order I care about them:

- [ ] entry/exit points per sample, so connections are yours, not guessed
- [ ] common ligatures (`th`, `ing`, `ee`, your own initials) as
      first-class samples
- [ ] pressure-aware rendering with a nib model, so `pressure` stops
      being mostly metadata
- [x] a training page: teach it letters, download your hand as JSON
- [x] SVG export of a laid-out sentence
- [ ] font export via contextual alternates, honestly labelled as a frozen
      subset of what the stroke model can do
- [ ] word-level samples, for the words you write a thousand times
      (your name, most likely)

## running it locally

```sh
git clone https://github.com/xzabir/untype.git
cd untype
npm install
npm run dev        # the demo page, via Vite
npm test           # vitest
npm run build      # library bundle + type declarations into dist/
```

No runtime dependencies — Vite, TypeScript and Vitest are dev-only, and
the library itself is plain data and arithmetic.

## licence

MIT. Write in your own hand; if untype helped, I'd love to see the sentence.
