// Layout throughput on a page-sized chunk of text: 500 characters,
// the sort of sentence-and-a-bit a note or a caption actually is.
// Run with `npx vitest bench`.

import { bench, describe } from 'vitest';

import { writeOnTimeline } from '../src/core/animate.js';
import { starterHand } from '../src/core/hand.js';
import { layoutSentence } from '../src/core/layout.js';

const hand = starterHand();

const SENTENCE =
  'a letter, again: every e a little different, every t crossed ' +
  'when it wants to be, the baseline wandering like it does. ';

// Exactly 500 characters, spaces and punctuation included.
const TEXT_500 = SENTENCE.repeat(Math.ceil(500 / SENTENCE.length)).slice(0, 500);

describe('layoutSentence, 500 chars', () => {
  bench('plain, one line', () => {
    layoutSentence(hand, TEXT_500, { seed: 7 });
  });

  bench('with cursive connections', () => {
    layoutSentence(hand, TEXT_500, { seed: 7, connections: true });
  });

  bench('wrapped at 32em', () => {
    layoutSentence(hand, TEXT_500, { seed: 7, lineWidth: 32 });
  });

  bench('wrapped with connections', () => {
    layoutSentence(hand, TEXT_500, { seed: 7, lineWidth: 32, connections: true });
  });

  bench('layout + write-on timeline', () => {
    const layout = layoutSentence(hand, TEXT_500, { seed: 7, connections: true });
    writeOnTimeline(layout);
  });
});
