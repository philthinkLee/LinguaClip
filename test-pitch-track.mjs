import { build } from 'esbuild';
import assert from 'node:assert/strict';

const result = await build({
  entryPoints: ['utils/pitchTrack.ts'], platform: 'node', format: 'esm',
  bundle: true, write: false, define: { 'process.env.NODE_ENV': '"production"' },
});
const { semitones, rhythm, recordedPitch, pitchRevision, parseTrack, pitchPath, pitchEnabled, setPitch } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
);
const prefs = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: key => prefs.get(key), setItem: (key, value) => prefs.set(key, value),
}});
assert.equal(pitchEnabled('generate'), false);
assert.equal(pitchEnabled('show'), false);
setPitch('generate', true);
assert.equal(pitchEnabled('show'), false);
setPitch('show', true);
setPitch('generate', false);
assert.equal(pitchEnabled('show'), true);
assert.equal(pitchEnabled('generate'), false);
for (const bad of [null, '{', '{}', '{"stepMs":50,"hz":[-1]}']) assert.equal(parseTrack(bad), null);

const track = parseTrack('{"stepMs":50,"hz":[0,0,120,150,0,180]}');
assert.equal(pitchPath(track, 0, 0.1), '');
assert.equal(pitchPath(track, 0.1, 0.1), '');
assert.equal(pitchPath(track, 1, 2), '');
const path = pitchPath(track, 0.1, 0.3);
assert.equal(path.match(/M/g).length, 2);
assert.equal(path.match(/L/g).length, 1);
assert.ok(path.startsWith('M125.0 '));
assert.ok(path.includes('M875.0 '));
assert.ok(!path.includes('NaN'));

assert.equal(semitones(220,110),12);
assert.equal(semitones(110,220),-12);
assert.deepEqual(recordedPitch(new Float32Array(1600)).hz,[0,0]);
assert.notEqual(pitchRevision([{text:'a',startTime:0,endTime:1}]), pitchRevision([{text:'b',startTime:0,endTime:1}]));
const contour = rhythm(track,0,.3,['first','last'],[[0,.67],[.83,1]]);
assert.equal(contour.approximate,false);
assert.equal(contour.words[0].arrow,'↗');
assert.equal(contour.words[1].left,.83);
assert.equal(rhythm(track,0,.3,['first','last'],null).approximate,true);
