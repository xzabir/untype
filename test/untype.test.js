import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createGlyphStore,
  addSample,
  pickVariant,
  planSentence,
  normaliseStrokes,
} from '../src/untype.js';

// A wobbly little two-stroke letter. `lean` and `span` make each
// sample measurably different, the way real samples of a letter are.
function letter({ lean = 0, span = 300, size = 40 } = {}) {
  return [
    [
      { x: 10 + lean, y: 10 + size, pressure: 0.4, t: 0 },
      { x: 10 + size / 2 + lean, y: 10, pressure: 0.7, t: span / 2 },
      { x: 10 + size + lean, y: 10 + size, pressure: 0.5, t: span },
    ],
    [
      { x: 12 + lean, y: 10 + size * 0.6, pressure: 0.6, t: span + 80 },
      { x: 8 + size + lean, y: 10 + size * 0.6, pressure: 0.3, t: span + 160 },
    ],
  ];
}

function storeWith(char, count) {
  const store = createGlyphStore();
  for (let i = 0; i < count; i += 1) {
    addSample(store, char, letter({ lean: i * 3, span: 240 + i * 40 }));
  }
  return store;
}

function bounds(strokes) {
  const points = strokes.flat();
  return {
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  };
}

const near = (actual, expected, epsilon = 1e-6) =>
  Math.abs(actual - expected) <= epsilon;

// --- normaliseStrokes -------------------------------------------------

test('normaliseStrokes moves a sample to the origin at unit height', () => {
  const normalised = normaliseStrokes(letter({ size: 40 }));
  const box = bounds(normalised);

  assert.ok(near(box.minX, 0), `minX should be 0, got ${box.minX}`);
  assert.ok(near(box.minY, 0), `minY should be 0, got ${box.minY}`);
  assert.ok(near(box.maxY - box.minY, 1), 'height should normalise to 1');
});

test('normaliseStrokes keeps aspect ratio, stroke order, pressure and timing', () => {
  const strokes = [
    [
      { x: 100, y: 200, pressure: 0.25, t: 0 },
      { x: 140, y: 200, pressure: 0.9, t: 120 },
    ],
    [{ x: 120, y: 280, pressure: 0.5, t: 300 }],
  ];

  const normalised = normaliseStrokes(strokes);

  assert.equal(normalised.length, 2);
  assert.equal(normalised[0].length, 2);
  assert.equal(normalised[1].length, 1);
  // 40 wide, 80 tall in, so 0.5 wide, 1 tall out.
  const box = bounds(normalised);
  assert.ok(near(box.maxX - box.minX, 0.5));
  assert.deepEqual(
    normalised.flat().map((p) => p.pressure),
    [0.25, 0.9, 0.5],
  );
  assert.deepEqual(
    normalised.flat().map((p) => p.t),
    [0, 120, 300],
  );
});

test('normaliseStrokes does not mutate its input', () => {
  const strokes = letter();
  const before = JSON.stringify(strokes);
  normaliseStrokes(strokes);
  assert.equal(JSON.stringify(strokes), before);
});

test('normaliseStrokes survives empty and single-point input', () => {
  assert.deepEqual(normaliseStrokes([]), []);

  const dot = normaliseStrokes([[{ x: 55, y: 77, pressure: 1, t: 0 }]]);
  assert.equal(dot.length, 1);
  assert.equal(dot[0].length, 1);
  assert.ok(Number.isFinite(dot[0][0].x));
  assert.ok(Number.isFinite(dot[0][0].y));
  assert.ok(near(dot[0][0].x, 0));
  assert.ok(near(dot[0][0].y, 0));
});

// --- glyph store and variant picking ----------------------------------

test('pickVariant returns a stored sample for the character', () => {
  const store = storeWith('a', 4);
  const variant = pickVariant(store, 'a', { seed: 7 });

  assert.ok(variant);
  assert.equal(variant.char, 'a');
  assert.equal(typeof variant.id, 'string');
  assert.ok(Array.isArray(variant.strokes));
  assert.ok(variant.strokes.length > 0);
});

test('samples are stored normalised, whatever size they were captured at', () => {
  const store = createGlyphStore();
  addSample(store, 'e', letter({ size: 400 }));

  const variant = pickVariant(store, 'e', { seed: 1 });
  const box = bounds(variant.strokes);
  assert.ok(near(box.minX, 0));
  assert.ok(near(box.maxY - box.minY, 1));
});

test('every sample gets its own id', () => {
  const store = storeWith('e', 6);
  const ids = new Set();
  for (let seed = 0; seed < 40; seed += 1) {
    ids.add(pickVariant(store, 'e', { seed: seed * 7919 + 13 }).id);
  }
  assert.ok(ids.size > 1, 'different seeds should reach different samples');
});

test('pickVariant is deterministic for a given seed', () => {
  const store = storeWith('t', 5);
  const first = pickVariant(store, 't', { seed: 42 });
  const second = pickVariant(store, 't', { seed: 42 });
  assert.equal(first.id, second.id);
});

test('pickVariant never repeats the previous sample when it has a choice', () => {
  const store = storeWith('l', 3);
  const previous = pickVariant(store, 'l', { seed: 2 });

  for (let seed = 0; seed < 30; seed += 1) {
    const next = pickVariant(store, 'l', { seed, previousId: previous.id });
    assert.notEqual(next.id, previous.id);
  }
});

test('pickVariant returns null for a character it was never taught', () => {
  const store = storeWith('a', 2);
  assert.equal(pickVariant(store, 'z', { seed: 1 }), null);
  assert.equal(pickVariant(createGlyphStore(), 'a', { seed: 1 }), null);
});

test('characters keep their samples to themselves', () => {
  const store = createGlyphStore();
  addSample(store, 'a', letter({ lean: 0 }));
  addSample(store, 'b', letter({ lean: 9 }));

  assert.equal(pickVariant(store, 'a', { seed: 0 }).char, 'a');
  assert.equal(pickVariant(store, 'b', { seed: 0 }).char, 'b');
});

// --- planSentence ------------------------------------------------------

test('planSentence returns one entry per character, spaces included', () => {
  const store = storeWith('a', 3);
  const plan = planSentence(store, 'a a', { seed: 5 });

  assert.equal(plan.length, 3);
  assert.deepEqual(
    plan.map((item) => item.char),
    ['a', ' ', 'a'],
  );
  assert.ok(plan[0].variant);
  assert.equal(plan[1].variant, null);
  assert.ok(plan[2].variant);
});

test('planSentence lays letters out left to right on a baseline', () => {
  const store = storeWith('e', 4);
  const plan = planSentence(store, 'eee', { seed: 3 });

  assert.ok(near(plan[0].x, 0));
  for (const item of plan) {
    assert.ok(near(item.y, 0));
    assert.ok(item.width > 0);
  }
  assert.ok(plan[1].x > plan[0].x);
  assert.ok(plan[2].x > plan[1].x);
});

test('doubled letters are never the same sample twice', () => {
  const store = createGlyphStore();
  for (const char of 'letr') {
    for (let i = 0; i < 4; i += 1) {
      addSample(store, char, letter({ lean: i * 2 }));
    }
  }

  for (let seed = 0; seed < 25; seed += 1) {
    const plan = planSentence(store, 'letter', { seed });
    const doubled = plan.filter((item) => item.char === 't');
    assert.equal(doubled.length, 2);
    assert.notEqual(
      doubled[0].variant.id,
      doubled[1].variant.id,
      `seed ${seed} repeated a t`,
    );
  }
});

test('a long run of one letter keeps changing its sample', () => {
  const store = storeWith('e', 3);
  const plan = planSentence(store, 'eeeeeeee', { seed: 11 });

  for (let i = 1; i < plan.length; i += 1) {
    assert.notEqual(plan[i].variant.id, plan[i - 1].variant.id);
  }
});

test('the same seed plans the same sentence; a new seed may differ', () => {
  const store = storeWith('a', 6);
  const ids = (seed) =>
    planSentence(store, 'aaaaaa', { seed }).map((item) => item.variant.id);

  assert.deepEqual(ids(9), ids(9));

  const plans = new Set();
  for (let seed = 0; seed < 20; seed += 1) plans.add(ids(seed).join(','));
  assert.ok(plans.size > 1, 'seeds should reshuffle the hand');
});

test('an untaught character holds its space open instead of vanishing', () => {
  const store = storeWith('a', 2);
  const plan = planSentence(store, 'aza', { seed: 4 });

  assert.equal(plan.length, 3);
  assert.equal(plan[1].char, 'z');
  assert.equal(plan[1].variant, null);
  assert.ok(plan[1].width > 0);
  assert.ok(plan[2].x > plan[1].x);
});

test('planSentence times the writing like writing', () => {
  const store = storeWith('a', 3);
  const plan = planSentence(store, 'aaa', { seed: 6 });

  assert.ok(near(plan[0].startAt, 0));
  for (const item of plan) assert.ok(item.duration > 0);
  // Each letter starts no earlier than the previous one finishing.
  assert.ok(plan[1].startAt >= plan[0].duration - 1e-6);
  assert.ok(plan[2].startAt >= plan[1].startAt + plan[1].duration - 1e-6);
});

test('a sample written slowly takes longer to play back', () => {
  const quick = createGlyphStore();
  addSample(quick, 'a', letter({ span: 100 }));
  const slow = createGlyphStore();
  addSample(slow, 'a', letter({ span: 900 }));

  const quickPlan = planSentence(quick, 'a', { seed: 1 });
  const slowPlan = planSentence(slow, 'a', { seed: 1 });
  assert.ok(slowPlan[0].duration > quickPlan[0].duration * 2);
});

test('speed multiplies the writing pace', () => {
  const store = storeWith('a', 2);
  const normal = planSentence(store, 'aa', { seed: 8 });
  const brisk = planSentence(store, 'aa', { seed: 8, speed: 2 });

  assert.ok(brisk[0].duration < normal[0].duration);
  assert.ok(brisk[1].startAt < normal[1].startAt);
});

test('letterSpacing and spaceWidth widen the layout', () => {
  const store = storeWith('a', 2);

  const tight = planSentence(store, 'aa', { seed: 8, letterSpacing: 0 });
  const loose = planSentence(store, 'aa', { seed: 8, letterSpacing: 0.5 });
  assert.ok(near(loose[1].x - tight[1].x, 0.5, 1e-6));

  const narrow = planSentence(store, 'a a', { seed: 8, spaceWidth: 0.2 });
  const wide = planSentence(store, 'a a', { seed: 8, spaceWidth: 0.9 });
  assert.ok(wide[2].x > narrow[2].x);
});

test('planSentence of an empty sentence is an empty plan', () => {
  assert.deepEqual(planSentence(storeWith('a', 1), '', { seed: 1 }), []);
});

test('planning a sentence does not disturb the store', () => {
  const store = storeWith('a', 3);
  const before = pickVariant(store, 'a', { seed: 13 }).id;
  planSentence(store, 'aaaaaaaa', { seed: 99 });
  assert.equal(pickVariant(store, 'a', { seed: 13 }).id, before);
});
