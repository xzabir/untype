# training

The mechanics of teaching untype your hand. For the _craft_ of it — how
many samples, in what order, why you should write words and not alphabets
— read [`examples/train-your-hand.md`](../examples/train-your-hand.md).
This page is the plumbing underneath.

## the short way: the demo

Open the [demo](https://xzabir.github.io/untype/), write the prompted
letter on the training pad a few times, move on. Samples are kept in your
browser and nowhere else. As you train a character, your samples take over
from the starter hand's for that character — you don't have to teach the
whole alphabet before anything works. Teach the vowels and `t` first;
they carry a sentence.

When you're happy, download your hand as JSON from the page. You can
re-import it there, or load it in code with `parseHand`.

## the code way

untype isn't on npm yet, so these snippets write the import as it will
read once published. Inside a clone, from a file in `examples/` the
path that resolves today is `from '../src/index.js'` (see
[`examples/basic.ts`](../examples/basic.ts)); `npm run dev` runs the
demo page.

```ts
import { createHand, addVariant, normalizeGlyph, exportHandJSON } from 'untype';

const hand = createHand('my hand');

// One call per writing of a letter. Strokes are in capture coordinates,
// in draw order; top/baseline are the guide lines you wrote between,
// in the same coordinates.
addVariant(
  hand,
  normalizeGlyph(strokesFromYourPad, {
    char: 'e',
    top: 40,
    baseline: 120,
  }),
);
addVariant(hand, normalizeGlyph(anotherE, { char: 'e', top: 40, baseline: 120 }));
// …and so on, letter by letter.

const handAsJson = exportHandJSON(hand); // save this somewhere safe
```

Things to get right at capture time, because they can't be fixed later:

- **Guide lines.** Always pass `{ top, baseline }` if you have them.
  Without them, each sample is scaled to 1 em tall on its own, and your
  `l` ends up the same height as your `e`. See
  [`hand-model.md`](hand-model.md#normalisation).
- **Stroke order.** Record strokes in the order drawn, pen-up to pen-up.
  Don't sort, merge or simplify them into one path.
- **Timing.** Keep a `t` (ms from the variant's first point) on each point
  if your capture gives you one.
- **Pressure.** Keep it if the pen reports it (`0`–`1`). It's stored as
  captured; renderers turn it into pen width.
- **Points** are `{ x, y, pressure?, t?, w? }`; a stroke is
  `{ points: [...] }`.

`addVariant` throws on an empty or non-finite sample rather than storing
it — worth surfacing in a capture UI so a misclick doesn't silently count
as a sample. `coverage(hand)` gives you variant counts per character
whenever you want to see what's still thin.

## how much is enough

Rough counts, from actually doing this:

| characters                       | samples each                                          |
| -------------------------------- | ----------------------------------------------------- |
| `e a t o i n s r`                | 8–12                                                  |
| the rest of the lowercase        | 5–8                                                   |
| capitals you actually use        | 4–6                                                   |
| digits                           | 4–6                                                   |
| `. , ' ! ? -`                    | 3–5                                                   |
| capitals you never use, `q`, `z` | 2, or skip — the starter hand covers them in the demo |

The floor that matters is **two**: with one sample of a letter, doubled
letters (`ee`, `tt`) repeat it exactly, which is the one thing untype
promises not to do. With two, it can alternate. With five or more — and
recency weighting cycling through them — it stops feeling like alternation
and starts feeling like a hand.

## checking your work

Lay out a sentence you didn't train on and look at it cold:

```ts
import { layoutSentence } from 'untype';

const layout = layoutSentence(hand, 'meet me where the road bends', { seed: 3 });
const gaps = layout.glyphs.filter((g) => g.char !== ' ' && g.variantIndex < 0);
// gaps: characters you haven't taught yet. That's the to-do list.
```

Then change the seed and lay it out again. Same sentence, different day of
your hand. If both versions still look like you — doubled letters visibly
different, the same word twice not twins, rhythm not metronomic — you're
done training. Stop there. A hand with nine good `e`s and no `z` at all is
more alive than a complete alphabet written like a form.

## keeping and moving a hand

- `exportHandJSON(hand)` → versioned (`untype/1`) JSON string,
  deterministic byte-for-byte. Back it up like you'd back up photos;
  re-teaching a hand is twenty minutes you don't get back.
- `parseHand(json)` → a hand, ready for `layoutSentence` or more
  `addVariant` calls. It validates as it parses and names the offending
  path on bad input, so a corrupt file fails readably instead of writing
  nothing.
- A hand file is personal data in a real sense — it's a recording of how
  you write, which is close to a signature. The repo's `.gitignore`
  already excludes `*.hand.json` and `hands/` so you don't commit yours by
  accident. Share it the way you'd share a signature: deliberately.
