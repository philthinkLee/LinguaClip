import { build } from 'esbuild';
import assert from 'node:assert/strict';

const result = await build({
  entryPoints: ['utils/pitchWarp.ts'],
  platform: 'node',
  format: 'esm',
  bundle: true,
  write: false,
});
const { pitchWarp, warpMineFrames } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
);
const reference = (...words) =>
  words.map((text, i) => ({ text, left: i / words.length, right: (i + 1) / words.length }));
const heard = (...words) => words.map((word, i) => ({ word, start: i, end: i + 1 }));
const near = (x, y) => assert.ok(x !== null && Math.abs(x - y) < 1e-7, `${x} != ${y}`);

const different = pitchWarp(
  reference('I', 'really', 'like'),
  [
    { word: 'I', start: 0, end: 0.1 },
    { word: 'really', start: 0.2, end: 1.5 },
    { word: 'like.', start: 1.6, end: 2 },
  ],
  2,
);
assert.equal(different.matched, 3);
near(different.originalToMine(0.5), 0.425);
near(different.mineToOriginal(0.425), 0.5);
near(different.originalToMine(1), 1);
assert.equal(different.mineToOriginal(0.075), null);
assert.equal(different.mineToOriginal(NaN), null);
assert.equal(different.originalToMine(-1), null);
assert.equal(different.originalToMine(1.01), null);

const gap = pitchWarp(reference('I', 'really', 'like', 'this'), heard('I', 'like', 'that', 'this'), 4);
assert.deepEqual(gap.missing, [1]);
assert.deepEqual(gap.extra, [2]);
assert.equal(gap.matched, 3);
assert.equal(gap.originalToMine(0.4), null);
assert.equal(gap.mineToOriginal(0.6), null);
const frames = warpMineFrames(gap, [
  { x: 0.2, p: 1 },
  { x: 0.4, p: 0 },
  { x: 0.6, p: 2 },
  { x: 0.8, p: 3 },
]);
assert.deepEqual(
  frames.map((f) => f.p),
  [1, null, 0, null, 3],
);
near(frames[2].x, 0.65);
assert.deepEqual(
  gap.pairs.map((p) => p.mine),
  [0, 1, 3],
);

const duplicate = pitchWarp(reference('go', 'go', 'home'), heard('go', 'home'), 2);
assert.deepEqual(duplicate.uncertain, [0, 1]);
assert.equal(duplicate.matched, 1);
assert.equal(duplicate.mineToOriginal(0.3), null);
assert.equal(pitchWarp(reference('go', 'home'), heard('go', 'go', 'home'), 3).matched, 1);
assert.equal(pitchWarp(reference('I', 'can', 'I'), heard('I', 'can', 'I'), 3).matched, 3);
assert.equal(pitchWarp(reference('don’t', 'go'), heard('don', "'t", 'go'), 3).matched, 2);
assert.equal(pitchWarp(reference('Go!'), heard('going'), 1).matched, 0);
assert.equal(pitchWarp(reference('go'), [{ word: 'go' }], 1).matched, 0);
assert.equal(pitchWarp(reference('go'), heard('go'), 0).matched, 0);
assert.equal(pitchWarp(reference('go'), [], 1).matched, 0);
assert.equal(pitchWarp(reference('cannot'), heard('can not'), 1).matched, 0);
for (const [start, end] of [
  [0, 0],
  [0.5, 0.1],
  [NaN, 1],
  [0.5, Infinity],
  [0, 1.4],
  [-0.1, 0.2],
]) {
  assert.equal(pitchWarp(reference('go'), [{ word: 'go', start, end }], 1).matched, 0);
}
assert.equal(
  pitchWarp(
    reference('go', 'home'),
    [
      { word: 'go', start: 0, end: 0.9 },
      { word: 'home', start: 0.7, end: 1 },
    ],
    1,
  ).matched,
  0,
);
assert.equal(pitchWarp([{ text: 'go', left: 0, right: 0 }], heard('go'), 1).matched, 0);

// Broadband test fixture with a single change in spectral envelope. The
// change occurs later in the second array. No external audio or ASR required.
function fixture(switchAt) {
  let state = switchAt + 8,
    previous = 0;
  return Float32Array.from({ length: 16000 }, (_, i) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const sample = state / 4294967296 - 0.5;
    const value = sample + (i < switchAt ? previous : -previous);
    previous = sample;
    return value;
  });
}
const acoustic = pitchWarp(reference('go'), heard('go'), 1, { original: fixture(6400), mine: fixture(8320) });
assert.equal(acoustic.pairs[0].dtw, true);
assert.ok(acoustic.originalToMine(0.4) > 0.46);
near(acoustic.originalToMine(0), 0);
near(acoustic.originalToMine(1), 1);
let prev = 0;
for (let i = 1; i <= 100; i++) {
  const x = i / 100,
    y = acoustic.originalToMine(x);
  near(acoustic.mineToOriginal(y), x);
  assert.ok(y - prev >= 0.00499 && y - prev <= 0.02001 && Math.abs(y - x) <= 0.2);
  prev = y;
}
const silence = new Float32Array(16000);
const fallback = pitchWarp(reference('go'), heard('go'), 1, { original: silence, mine: silence });
assert.equal(fallback.pairs[0].dtw, false);
near(fallback.mineToOriginal(0.4), 0.4);
console.log('pitch-warp: passed');
