# the hand model

How untype represents a hand. Short version: a character is not a shape,
it's a small pile of writings of that character, and a sentence is a plan
for replaying one writing per occurrence.

## glyph space

All stored strokes live in the same coordinate system, in **em units where
1 em is the x-height** (the height of a lowercase `x`):

```
y = -0.38   ascender / capital height   (the top of an "l" or an "A")
y =  0      x-height line               (the top of an "e")
y =  1      baseline                    (where letters sit)
y =  1.38   descender depth             (the tail of a "g" or a "y")
x =  0      left edge of the glyph
```

`y` grows downwards, like every canvas you'll draw this on. A variant's
`width` — how far the pen advances after it — is in the same units, so a
typical lowercase letter is about `0.45` wide and a space advances `0.32`
by default.

Why x-height as the unit and not cap height? Because most of a sentence is
lowercase, and it's the lowercase that has to look even. Capitals and
ascenders just reach up into negative `y`.

Layout is the one place glyph space ends: `layoutSentence` takes a `size`
(one x-height in your output units, 1 by default — plain em, so pass 48
if you want pixels) and hands back strokes already transformed into
output space, ready to draw as polylines. Pen width travels with them:
a placed point's `w` is already scaled into output units, so a renderer
uses it as its line width directly rather than multiplying by `size`
again.

## points, strokes, variants

A **point** (`StrokePoint`) is one pen position:

```ts
{ x: 0.21, y: 0.44, pressure: 0.62, t: 150, w: 0.06 }
```

- `x`, `y` — glyph space, as above.
- `pressure` — `0`–`1`, only if the pen reported it. Kept as captured
  (clamped to range on the way into a hand).
- `t` — milliseconds from the first point of the first stroke of the
  variant, only if captured.
- `w` — pen width in em units, where a capture or renderer has already
  turned pressure into a nib.

All three extras are optional. A mouse has no pressure; a sample with no
timing can still be laid out.

A **stroke** is `{ points: StrokePoint[] }` — one pen-down to pen-up. A
**variant** (`GlyphVariant`) is one writing of one character: strokes **in
the order you drew them**, plus a measured advance width:

```ts
{
  char: 'e',
  width: 0.52,
  strokes: [
    { points: [
      { x: 0.08, y: 0.42, pressure: 0.35, t: 0 },
      { x: 0.30, y: 0.30, pressure: 0.62, t: 70 },
      { x: 0.44, y: 0.44, pressure: 0.71, t: 150 },
    ] },
  ],
}
```

Stroke order is not decoration. Cross the `t` last, dot the `i` when you
dot it — a renderer replaying strokes in array order reproduces that, and
it's strangely recognisable.

A **hand** (`Hand`) is variants keyed by character, with a name:

```ts
{
  name: 'my hand',
  glyphs: {
    a: [ variant, variant, variant /* … */ ],
    e: [ variant, variant /* you will write more e's. everyone does */ ],
  },
}
```

That's the whole model. No outlines, no béziers, no hinting. If that feels
too simple, remember the alternative is a font file, and a font file is
exactly the frozen thing this exists to avoid. (For now — see the roadmap
in the README about font export, and its caveats.)

## the starter hand

`starterHand()` builds a hand with three variants of every letter, digit
and common punctuation mark (`STARTER_CHARS`, in teaching order). Each set
of three is one hand-drawn base letter written three slightly different
ways — a little slant here, a little wobble there, pressure heavier on the
downstrokes — generated deterministically, so everyone starts from the
same hand.

It's a starting point, not a substitute. Teach your own hand with
`createHand` + `addVariant`, character by character; in the demo, your
samples take over from the starters as you train. `coverage(hand)` tells
you how many variants of each character a hand currently has.

## normalisation

Captured strokes become a variant through `normalizeGlyph`, which puts
them into glyph space: left edge at `x = 0`, width measured with a small
right side-bearing. Two modes:

- **Guided** — you pass `{ top, baseline }`, the `y` of the x-height line
  and the baseline in capture coordinates. This is the mode you want: an
  `l` stays taller than an `e`, a `g` keeps its tail, and a letter you
  wrote small mid-sentence stays small. Relative size is handwriting.
- **Unguided** — the sample's bounding box is scaled to exactly 1 em tall.
  Fine for a quick experiment; quietly wrong for ascenders and
  descenders, which get squashed to x-height.

`{ normalized: true }` says the strokes are already in glyph space and
only the x-origin needs fixing. Input is never mutated; pressure and
timing pass through.

What normalisation deliberately does **not** do: smooth the wobble, fix
the slant, or tidy the stroke order. The wobble is the handwriting.
(`smoothStroke` exists for capture jitter — Chaikin corner-cutting or a
one-euro filter — but it's opt-in, and it should stay that way.)

`addVariant` is the gatekeeper on the way into a hand: it copies the
variant, clamps pressure, measures width if yours is missing or
non-positive, and throws on a variant with no character, no strokes, or a
non-finite point. A hand full of NaNs writes nothing and says nothing,
which is worse than failing loudly at teaching time.

## picking variants

Selection is seeded and stateful over a sentence, with two rules:

1. **Never the same sample twice in a row** for a character, when there's
   a choice. `tt`, `ee`, `ll` — doubled letters are where fake handwriting
   gives itself away first, so that's where the model spends its one hard
   guarantee. (One sample of `t` taught means that `t` twice. Teach more
   `t`s.)
2. **Recently used samples are weighted down** (`recencyDecay`, default
   0.55), so the hand cycles through its range instead of leaning on a
   favourite.

Same seed and same sequence of characters, same picks, every machine —
handwriting that reshuffles on every page reload reads as a bug, not as
life. A new seed is a new day of the same hand. `VariantSelector` exposes
the rule on its own if you're doing your own layout.

Case falls back: `A` with only `a` taught uses your `a`, and the placed
glyph's `glyph` field says which character's variants were used. Anything
else untaught gets `variantIndex: -1`, no strokes, and its width held
open — a visible gap, not a silent collapse.

## layout

`layoutSentence(hand, text, options)` chooses variants in reading order
first — so wrapping decisions never change which sample a letter got —
then places them: advance widths plus `letterSpacing`, kerning-ish
tightening from a pair table and from actual ink slack, a baseline that
wanders a little (`wobble`), per-glyph lean and size jitter, optional
cursive `connections` between adjacent letters, and word wrapping at
`lineWidth` (a word longer than the line breaks mid-word rather than
overflowing). Set the jitters and wobble to 0 if you want ruled-paper
behaviour; a real hand won't, but tests might.

The result carries `glyphs` (placed, strokes in output space), `lines`,
`connections`, and the overall `width`/`height`.

## playback

`writeOnTimeline(layout, options)` turns a layout into writing: glyph
strokes in captured order, connection strokes in the gaps they bridge,
each stroke's duration from its arc length at a pen speed, small pauses
where the pen lifts, crosses a space, or drops to a new line.
`timeline.at(timeMs)` answers the only question a renderer asks — what's
on the page at this moment: completed strokes whole, the current stroke
cut at the pen, the rest not yet there.

Recorded point timing is deliberately not replayed literally. Samples
were captured at whatever size and pace; arc length at a steady pen speed
reads as one hand writing the whole sentence. Your `t` values are still
kept in the data, for the day playback gets smarter.

## keeping a hand in a file

`exportHandJSON(hand)` serialises to the versioned `untype/1` format:

```json
{
  "format": "untype/1",
  "version": 1,
  "app": "untype",
  "name": "my hand",
  "nextId": 1,
  "glyphs": {
    "a": [
      {
        "id": "a#0",
        "char": "a",
        "strokes": [{ "points": [{ "x": 0.1, "y": 0.4, "w": 0.055 }] }],
        "width": 0.52
      }
    ]
  }
}
```

Deterministic — sorted keys, rounded numbers — so the same hand always
exports byte-for-byte the same, which makes hand files diffable.
`parseHand` reads it back, validating as it goes and naming the offending
path when something doesn't hold up; it also accepts older unversioned
wrappers and bare character→samples maps, because those files are already
out there.

Plain JSON on purpose. Your handwriting should outlive this repo, and a
format you can read in a text editor is the easiest kind to keep.
`exportSVG` does the same favour for a single sentence: a standalone SVG
with the pen width preserved segment by segment.
