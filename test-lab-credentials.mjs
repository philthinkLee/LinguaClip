// No real keychain or API calls. Check the exact preview entry points with a fake IPC.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const out = await build({
  entryPoints: ['utils/labCredentials.ts'], format: 'esm', bundle: true, write: false,
  define: { __LC_PREVIEW__: 'true' },
});
const disk = new Map();
globalThis.localStorage = { getItem: k => disk.get(k) ?? null, setItem: (k,v) => disk.set(k,v) };
let stored = '';
globalThis.mock = (cmd, args) => {
  if (cmd === 'lab_read_keys') return stored;
  assert.equal(cmd, 'lab_write_keys');
  stored = args.json;
};
const load = n => import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64')+'#'+n);
const one = await load(1);
await one.loadLabCredentials(globalThis.mock);
const ai = JSON.stringify({ baseUrl:'https://example.org', apiKey:'test-secret', profiles:{openai:{baseUrl:'https://api.openai.com/v1',apiKey:'test-secret2'}} });
const asr = JSON.stringify({ customUrl:'https://example.org', customKey:'test-secret3', groqKey:'test-secret4', bailianKey:'test-secret5' });
one.writeSettings('ai',ai);
one.writeSettings('asr',asr);
await new Promise(resolve=>setImmediate(resolve));
assert.ok(![...disk.values()].join('').includes('test-secret'));
const next = await load(2);
await next.loadLabCredentials(globalThis.mock);
assert.equal(next.readSettings('ai'), ai);
assert.equal(next.readSettings('asr'), asr);
disk.set('ai',disk.get('ai').replace('example.org','other.example.org'));
assert.equal(JSON.parse(next.readSettings('ai')).apiKey,'');
next.writeSettings('ai', JSON.stringify({apiKey:''}));
await new Promise(resolve=>setImmediate(resolve));
assert.ok(!stored.includes('test-secret2'));
console.log('Lab credential roundtrip, isolation and removal passed');
