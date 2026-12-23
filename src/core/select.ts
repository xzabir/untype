// Variant selection: which sample of a letter gets written this time.
//
// Two rules do all the work. Never the same sample twice in a row for
// a character — `tt` set from one mould is where fake handwriting
// gives itself away. And beyond that hard rule, recently used samples
// are weighted down, so the hand cycles through its range instead of
// leaning on a favourite. Everything is seeded: the same seed and the
// same sequence of characters pick the same variants on every run.

import type { GlyphVariant } from './types.js';

export interface SelectorOptions {
  /**
   * How strongly recency suppresses a variant, 0..1. A variant used
   * k picks ago (for that character) is weighted 1 - decay^k, so the
   * default 0.55 gives roughly 0.70 two picks ago, 0.83 three ago,
   * and ~1 once it has rested. 0 means uniform (bar the no-repeat
   * rule); close to 1 means strict rotation.
   */
  recencyDecay?: number;
}

/** FNV-1a over the seed's string form; numbers and words both work. */
export function hashSeed(seed: number | string): number {
  const s = String(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32) returning floats in [0, 1). */
export function rngFromSeed(seed: number | string): () => number {
  let a = hashSeed(seed) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CharHistory {
  /** Variant indices in the order they were chosen. */
  picks: number[];
  /** Pick number (1-based) at which each index was last chosen. */
  lastUsedAt: Map<number, number>;
}

export class VariantSelector {
  private seed: number | string;
  private readonly decay: number;
  private rand: () => number;
  private historyByChar = new Map<string, CharHistory>();

  constructor(seed: number | string = 1, options: SelectorOptions = {}) {
    this.seed = seed;
    const decay = options.recencyDecay ?? 0.55;
    this.decay = Math.min(0.99, Math.max(0, decay));
    this.rand = rngFromSeed(seed);
  }

  /** Forget every pick and restart the random stream. */
  reset(seed: number | string = this.seed): void {
    this.seed = seed;
    this.rand = rngFromSeed(seed);
    this.historyByChar.clear();
  }

  /** Index chosen last time for `char`, or -1 if never chosen. */
  lastIndex(char: string): number {
    const picks = this.historyByChar.get(char)?.picks;
    return picks && picks.length > 0 ? (picks[picks.length - 1] as number) : -1;
  }

  /** Every index chosen so far for `char`, in order. */
  history(char: string): readonly number[] {
    return this.historyByChar.get(char)?.picks ?? [];
  }

  /**
   * Choose an index into `variants` for `char` and record the pick.
   * Returns -1 when there is nothing to choose. With more than one
   * variant the previous index for this character is excluded
   * outright; the rest are drawn with recency weights.
   */
  chooseIndex(char: string, variants: readonly GlyphVariant[]): number {
    const n = variants.length;
    if (n === 0) return -1;

    let hist = this.historyByChar.get(char);
    if (!hist) {
      hist = { picks: [], lastUsedAt: new Map() };
      this.historyByChar.set(char, hist);
    }

    let index = 0;
    if (n > 1) {
      const previous = hist.picks.length > 0 ? hist.picks[hist.picks.length - 1] : -1;
      const pickNumber = hist.picks.length + 1;

      let total = 0;
      const weights = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        if (i === previous) {
          weights[i] = 0; // the hard rule
          continue;
        }
        const lastUsed = hist.lastUsedAt.get(i);
        // Never used: full weight. Used k picks ago: 1 - decay^k.
        weights[i] = lastUsed == null ? 1 : 1 - Math.pow(this.decay, pickNumber - lastUsed);
        total += weights[i] as number;
      }

      // Weighted draw. total > 0 always: at most one index is
      // excluded and every other weight is positive.
      let roll = this.rand() * total;
      index = n - 1;
      for (let i = 0; i < n; i++) {
        roll -= weights[i] as number;
        if (roll < 0) {
          index = i;
          break;
        }
      }
      if (index === previous) {
        // Only reachable through floating-point dust at the tail.
        index = (previous + 1) % n;
      }
    }

    hist.picks.push(index);
    hist.lastUsedAt.set(index, hist.picks.length);
    return index;
  }

  /** Choose a variant for `char`, or null when the hand has none. */
  choose(char: string, variants: readonly GlyphVariant[]): GlyphVariant | null {
    const index = this.chooseIndex(char, variants);
    return index < 0 ? null : (variants[index] ?? null);
  }
}

export function createVariantSelector(
  seed: number | string = 1,
  options: SelectorOptions = {},
): VariantSelector {
  return new VariantSelector(seed, options);
}
