import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlink } from 'node:fs/promises';

const out = join(tmpdir(), 'lc-precision-' + process.pid + '.mjs');
await build({
  entryPoints: ['utils/playbackAnchor.ts'], bundle: true, format: 'esm', platform: 'node', outfile: out,
  plugins: [{name: 'desktop', setup(b) {
    b.onResolve({filter: /\/desktop$/}, a => ({path: a.path, namespace: 'stub'}));
    b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({contents: `
      export const readCacheText = async () => null;
      export const readBinaryFile = async () => new Uint8Array();
      export const jaDictStatus = async () => ({ installed: false });
      export const installJaDict = async () => {};
      export const removeJaDict = async () => {};
      export const onJaDictProgress = async () => () => {};
    `}));
  }}],
});
const { playbackAnchor, adjustStart } = await import(out);
await unlink(out);
const line = { text: 'that that works', startTime: 10, endTime: 12 };
const words = [
  {w: 'that', from: 10000, to: 10450},
  {w: 'that', from: 10500, to: 10900},
  {w: 'works', from: 11400, to: 12000},
];
const first = playbackAnchor(line, 'that', 0, words);
const second = playbackAnchor(line, 'that', 5, words);
assert.equal(first.start, 9.8);
assert.equal(second.start, 10.45);
assert.equal(second.clip, 10.42);
assert.equal(second.exact, true);
assert.equal(playbackAnchor(line, 'works', 10, words).start, 11.05);
assert.equal(playbackAnchor(line, 'that works', 5, words).end, 12);
assert.equal(playbackAnchor(line, 'works', 10, null).exact, false);
assert.equal(playbackAnchor({...line, startTime: 0}, 'that', 0, null).start, 0);
assert.equal(adjustStart(.1, -.5, 1), 0);
assert.equal(adjustStart(1, .5, 1.2), 1.18);
console.log('Playback anchors, clipping, word offsets and lead-in passed');
