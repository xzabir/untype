# training your hand

How to give untype samples worth keeping. Twenty unhurried minutes
beats an afternoon of careful alphabets.

## before you start

- Use the pen you actually write with, or the closest stylus to it.
  A hand captured with an unfamiliar tool is a costume, not a hand.
- Sit the way you sit when you write a note to someone. Posture is in
  the strokes whether you invite it or not.
- Don't warm up by writing neatly. Warm up by writing _anything_ —
  a shopping list, yesterday's date, your name a few times — and
  throw that page away. The first minute of writing is always a
  performance.

## how many of each

Rough counts that have worked for me:

| characters                | samples each |
| ------------------------- | ------------ |
| `e a t o i n s r`         | 8–12         |
| the rest of the lowercase | 5–8          |
| capitals you actually use | 4–6          |
| capitals you never use    | 2, or skip   |
| digits                    | 4–6          |
| `. , ' ! ? -`             | 3–5          |

Vowels and `t` carry a sentence; spend your samples there. Nobody
has ever noticed that the `q` repeats. Everybody notices the `e`.

## write words, not alphabets

This is the part people skip and then wonder why the result feels
like a ransom note.

A letter written alone, slowly, for inspection, is not the letter
you write mid-word. So capture in words, then cut the letters out —
or, if your capture tool only takes single characters, at least
write each sample at sentence speed, as if the rest of the word were
coming right behind it.

Good practice sentences, in increasing order of usefulness:

1. `the quick brown fox jumps over the lazy dog` — every letter,
   none of your habits.
2. Your name, your street, the date. The things you write most are
   the things a reader will judge hardest.
3. A paragraph you would actually send someone. Copy an old message
   of yours by hand. This is where your real spacing, your real
   crossings-out energy, your real `g` lives.

Write each sentence two or three times. The variation _between_
passes is the whole point — if all your samples of `a` are identical,
you were performing, and untype will faithfully reproduce the
performance.

## things to capture on purpose

- **Stroke order.** Don't tidy it. If you dot the `i` after finishing
  the word, capture it that way; playback will remember, and it is
  strangely recognisable.
- **Pressure.** If your pen reports it, keep it. Press where you
  press. The downstrokes being heavier than the upstrokes is most of
  what makes handwriting read as handwriting.
- **The ugly ones.** Every few samples you'll write a letter you'd
  normally cross out. Keep one in five of those. A hand with no bad
  letters is a font wearing a wig.
- **Speed changes.** Write one pass fast, one pass slow. Timing is
  stored per point, so a hurried `and` and a careful `and` can both
  exist in the store.

## spacing is handwriting too

untype advances by each sample's width plus `letterSpacing`. If your
letters naturally crowd or sprawl, don't fight it in capture — write
at your natural width and tune `letterSpacing` when you plan a
sentence. Same for word gaps: `spaceWidth` is a setting, not a law.
Measure your own: write a line, count the gaps. Mine are wider than
I thought. Yours probably are too.

## checking your work

Plan a sentence you didn't train on and look at it cold:

```js
const layout = layoutSentence(hand, 'meet me where the road bends', { seed: 3 });
```

Things to look for:

- **Doubled letters** (`ee`, `tt`, `ll`) — are the two samples
  visibly different? If not, that letter needs more samples, not
  more code.
- **The same word twice** — `the … the` should not be twins.
- **Rhythm** — play the timing back. If it feels like a metronome,
  your samples were captured too carefully. Go back and write the
  paragraph again, faster, thinking about the words instead of the
  letters.
- **Missing characters** come back with `variantIndex: -1` and their
  space held open. That gap is your to-do list.

Then change the seed. Same sentence, different day of your hand.
If both versions still look like you, you're done training.

## a last note

You are not building a font, so stop when it feels like you rather
than when it is complete. A hand with nine good `e`s and no `z` at
all is more alive than a complete alphabet written like a form.

---

_The mechanics underneath this — capture options, guide lines, keeping
your hand in a file — are in [docs/training.md](../docs/training.md), and
the data model itself in [docs/hand-model.md](../docs/hand-model.md)._
