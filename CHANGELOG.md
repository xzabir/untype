# changelog

Notable changes, newest first. Versions are small and honest; this is a
notebook that happens to have releases.

## 0.2.0 — 2026-12-23

First version worth showing anyone.

- A hand is several stroke samples ("variants") per character, keeping
  stroke order, pressure and timing as captured. Plain data, JSON all
  the way down.
- `starterHand()`: three procedurally varied variants of every letter,
  digit and common punctuation mark, so it writes before you've taught
  it anything. Deterministic — the same starter hand every time.
- `layoutSentence()`: variant choice, placement, kerning-ish tightening,
  baseline wander, per-glyph lean and size jitter, optional cursive
  connections, and line wrapping that never changes which sample a
  letter got. Consecutive occurrences of a letter never reuse a variant
  when there's a choice, and recently used samples are weighted down —
  doubled letters are where fake handwriting gives itself away.
- `writeOnTimeline()`: replay a layout as writing, stroke by stroke,
  `at(timeMs)` for whatever's on the page at that moment.
- `normalizeGlyph()`: captured strokes into glyph space (1 em =
  x-height), guided by capture guide lines so ascenders and descenders
  survive. Plus `smoothStroke` / `resampleStroke` for capture jitter.
- Case fallback (`A` uses your `a` if that's all you taught) and honest
  gaps: untaught characters hold their width open with
  `variantIndex: -1`.
- `exportHandJSON()` / `parseHand()`: a whole hand as versioned,
  deterministic JSON, validated on the way back in.
- `exportSVG()` / `exportGlyphSVG()`: sentences and single samples as
  standalone SVG, pen width preserved.
- Training demo: teach it letters on a pad, type a sentence, watch it
  write itself, download your hand. Samples stay in your browser.
- TypeScript throughout, no runtime dependencies. Vite for the demo and
  the library bundle, Vitest for tests.

Known limits, stated plainly: it is not a font file (no `.ttf`/OpenType
export), connections are drawn rather than taught, and there are no true
ligatures yet. Those are on the roadmap in the README.
