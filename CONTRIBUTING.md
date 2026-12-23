# contributing

Thanks for stopping by. untype is small on purpose, and I'd like to keep
it that way — a dependency-free core, a demo page, and docs. That shapes
what contributions fit.

## before you write code

- **Open an issue first for anything bigger than a bug fix.** Especially
  new features. The roadmap in the README is roughly the order I care
  about things; if your idea isn't on it, an issue is where we find out
  whether it belongs.
- **Bug reports** are gold with a reproduction: the sentence, the seed,
  and ideally a hand file (a trimmed one is fine — and please don't
  attach your real handwriting unless you mean to share it; a few
  synthetic strokes usually reproduce layout bugs).
- Ideas about ligatures, connections and font export are very welcome as
  issues. Those are the hard, interesting problems here, and thinking
  out loud in public beats a surprise pull request.

## the shape of the code

- `src/core/` is the library: hands, variant selection, layout, playback
  timeline, stroke geometry. Pure data in, data out — no DOM, no canvas,
  no storage, no runtime dependencies. Rendering belongs to whoever uses
  it; the demo under `src/paper/` is one renderer, not part of the core.
- `src/exporters/` serialises: hand JSON, SVG. `src/index.ts` is the
  whole public surface; if it isn't exported there, it isn't API.
- TypeScript, strict. Comments explain _why_, in plain language. If a
  line needs a comment to say what it does, consider renaming something
  instead.
- The three rules in the README are load-bearing: never the same sample
  twice in a row, keep stroke order, don't clean up the wobble. Changes
  that trade those away for neatness won't merge, however tidy.

## making a change

```sh
git clone https://github.com/xzabir/untype.git
cd untype
npm install
npm run dev         # the demo page
npm test            # vitest
npm run typecheck
npm run build       # library bundle + declarations into dist/
```

- Add or update tests for behaviour you change. Layout, selection and
  normalisation bugs are exactly the kind tests catch well — and because
  everything is seeded, they're deterministic to assert on.
- Keep pull requests to one idea. Small and specific beats sweeping.
- If you touch the demo, check it by hand: teach a letter, type a
  sentence with doubled letters (`letter`, `meet`), play it back,
  export and re-import your hand.
- Update the docs you invalidated — README for API surface,
  `docs/hand-model.md` for the data model, `CHANGELOG.md` under an
  "unreleased" heading if the change is user-visible.

## what I'd especially love help with

- Entry/exit points per sample, so connections are the writer's own
  rather than drawn bridges.
- Ligature samples (`th`, `ing`, `ee`) as first-class citizens.
- A pressure-aware renderer with a nib model — angle, ink pooling where
  the pen pauses.
- Font export via contextual alternates — with the honest caveat, in the
  docs and the UI, that a font file is a frozen subset of this.
- Hands in other scripts. The model is just strokes and characters, so
  nothing about it is Latin-specific in principle; I'd love to know where
  it breaks in practice.

## licence

MIT, same as the project. By contributing you agree your work ships under
it.
