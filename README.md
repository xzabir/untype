# untype

*notes towards a typeface that won't sit still*

A font is a lie we agreed to. Every `e` identical, every `a` stamped
from the same mould, forever. Nobody writes like that. My `e` at the
start of a word leans forward; at the end of a line it collapses a
little, tired. The second `t` in a sentence is never the first `t`
again.

untype is my attempt to keep that. You write each letter several
times — on a tablet, with a mouse, however you can get strokes into
JSON — and it learns the *range* of your hand: the pressure, the
spacing you naturally leave, the order you draw strokes in, how
letters lean into each other, and the imperfections you'd normally
edit out. Then, when it sets a sentence, every occurrence of a letter
is a different sample of yours. And it can play the sentence back the
way it was written, stroke by stroke, in your order, at your speed.

Not a handwriting font. A hand, kept.

## where it is right now

v0.1, honestly. The core is small and I want it to stay that way:

- a glyph store you feed samples into
- variant picking that won't repeat the same sample twice in a row
  (that repetition is exactly what gives fake handwriting away)
- sentence planning: laying samples out left to right, with timing,
  so a renderer can animate the writing
- stroke normalisation, so samples captured at any size sit on the
  same baseline

There is a capture pad and a sentence renderer in `index.html` — train
a few letters, type, watch it write itself. No font export yet. If you want
to draw the strokes, that's your canvas and about forty lines. What
untype gives you is the part that's tedious to get right: *which*
version of each letter, *where*, and *when*.

## the idea in one page

```
write "a" five times ──┐
write "b" five times ──┤
write "e" nine times ──┼──►  glyph store  ──►  "a letter, again"
   (you will write     │                            │  │  │
    the vowels more)   ┘                     a₁  ␣  l₂ e₃ t₁ t₄…
                                             every one different,
                                             none repeated back-to-back,
                                             timed like writing
```

Three rules I keep coming back to:

1. **Never the same sample twice in a row.** Two identical letters
   side by side (`tt`, `ee`, `ll`) is where the illusion dies first.
2. **Keep the stroke order.** A letter isn't a shape, it's a small
   performance. Cross the `t` last, dot the `i` when you dot it.
   Playback should remember.
3. **Don't clean it up.** The wobble is the handwriting. Normalise
   position and scale if you must; leave the rest alone.

## using it

```js
import {
  createGlyphStore,
  addSample,
  pickVariant,
  planSentence,
  normaliseStrokes,
} from './src/untype.js';

const store = createGlyphStore();

// strokes: an array of strokes, each an array of points.
// pressure and t (milliseconds) are optional but worth keeping.
addSample(store, 'a', [
  [
    { x: 12, y: 30, pressure: 0.4, t: 0 },
    { x: 20, y: 14, pressure: 0.7, t: 90 },
    { x: 31, y: 30, pressure: 0.5, t: 210 },
  ],
  [
    { x: 31, y: 14, pressure: 0.6, t: 320 },
    { x: 31, y: 32, pressure: 0.3, t: 430 },
  ],
]);

// ...add several more 'a's, then the rest of your alphabet.

const one = pickVariant(store, 'a', { seed: 7 });

// Lay out a whole sentence. Each item says which sample to draw,
// where it goes, and when its writing starts.
const plan = planSentence(store, 'a letter, again', { seed: 7 });

for (const item of plan) {
  if (!item.variant) continue; // a letter you never taught it
  draw(item.variant.strokes, item.x, item.y, {
    startAt: item.startAt,   // ms from the start of the sentence
    duration: item.duration, // ms this letter takes to write
  });
}
```

`planSentence` returns one entry per character, spaces included:

```js
{
  char: 't',
  variant: { id: 't#3', char: 't', strokes: [ /* … */ ] },
  x: 142.5,        // left edge, in normalised units (cap height ≈ 1)
  y: 0,            // baseline
  width: 0.42,     // how far the pen advances after this letter
  startAt: 1180,   // ms
  duration: 260,   // ms
}
```

A character with no samples gets `variant: null` and still takes up
its space — I'd rather see the gap where a letter should be than have
the sentence silently close over it. Same seed, same sentence: the
plan is deterministic, so a page doesn't reshuffle its handwriting on
every reload unless you want it to.

Options worth knowing: `seed`, `letterSpacing`, `spaceWidth`, and
`speed` (a multiplier on the writing timing) on `planSentence`;
`seed` and `previousId` on `pickVariant`, if you're picking letters
yourself and want the no-repeat rule.

## the glyph format

Everything is plain JSON. A sample is one writing of one character:

```json
{
  "id": "e#4",
  "char": "e",
  "strokes": [
    [
      { "x": 0.08, "y": 0.42, "pressure": 0.35, "t": 0 },
      { "x": 0.30, "y": 0.30, "pressure": 0.62, "t": 70 },
      { "x": 0.44, "y": 0.44, "pressure": 0.71, "t": 150 },
      { "x": 0.18, "y": 0.58, "pressure": 0.48, "t": 260 },
      { "x": 0.40, "y": 0.66, "pressure": 0.28, "t": 390 }
    ]
  ],
  "width": 0.52
}
```

Coordinates are normalised by `normaliseStrokes` before storage:
the sample is moved so its leftmost point sits at `x = 0` and scaled
so its height is `1`, aspect ratio untouched. `y` grows downwards,
like every canvas you'll draw this on. `pressure` is `0–1` if your
pen reports it; leave it out if it doesn't. `t` is milliseconds from
the first point of the first stroke — it's what makes playback feel
like *your* hesitations rather than a metronome.

You can keep a whole hand in one file, keyed by character:

```json
{
  "a": [ { "strokes": [ "…" ] }, { "strokes": [ "…" ] } ],
  "b": [ { "strokes": [ "…" ] } ],
  "e": [ { "strokes": [ "…" ] }, { "strokes": [ "…" ] }, { "strokes": [ "…" ] } ]
}
```

…and load it by walking the keys and calling `addSample`. No binary
format, no lock-in. Your handwriting should outlive this repo.

## teaching it your hand

Short version: write naturally, write more of the letters you use
most, and don't perform neatness. The longer version — how many
samples, in what order, what to do about capitals and punctuation,
why you should write words and not just alphabets — is in
[examples/train-your-hand.md](examples/train-your-hand.md).

The one tip I'd tattoo on the capture screen: **write each sample as
if it were mid-sentence.** Letters written in isolation, slowly, for
inspection, are not the letters you actually write. untype can only
keep the hand you show it.

## what it doesn't do (yet)

- **Connections.** Real handwriting joins up. Right now letters sit
  next to each other like polite strangers. Ligatures and entry/exit
  strokes are the big one — see the roadmap.
- **Real pressure rendering.** Pressure is stored and preserved, but
  turning it into a nib — width, angle, ink pooling where you pause —
  is renderer work that hasn't happened.
- **Font export.** No `.ttf`, no OpenType. A font file fundamentally
  wants one glyph per character (contextual alternates get you part
  of the way), so this needs thought, not just code.
- **Recognition.** untype never reads handwriting. It only replays
  yours. If you feed it someone else's samples, it will happily write
  in their hand, which is either a feature or a forgery tool
  depending on your afternoon.

## roadmap

Roughly in the order I care about them:

- [ ] entry/exit points per sample, so connections can be drawn
      between letters instead of guessed
- [ ] common ligatures (`th`, `ing`, `ee`, your own initials) as
      first-class samples
- [ ] pressure-aware stroke rendering: a small reference renderer
      with a nib model, so `pressure` stops being metadata
- [ ] baseline drift and slant as sentence-level settings — hands
      wander over a page, and the plan should let them
- [x] a capture page: write the pangram, download your hand as JSON
- [ ] font export via contextual alternates, with the honest caveat
      that a font is a frozen subset of this
- [ ] word-level samples, for the words you write a thousand times
      (your name, most likely)

## running the tests

```sh
node --test
```

No dependencies. Node's built-in test runner, plain ES modules. I'd
like to keep it that way — a thing this small shouldn't need a build
step to remember how you write an `e`.

## licence

MIT. Write in your own hand; if untype helped, I'd love to see the
sentence.
