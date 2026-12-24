// Desktop file transcription routing. No requests or real credentials.
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const storage = new Map();
globalThis.localStorage = {
  getItem: k => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: k => storage.delete(k),
};
const out = await build({
  entryPoints: ['utils/transcribeConfig.ts'], write: false, bundle: true, format: 'esm', platform: 'node',
});
const m = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].contents).toString('base64'));
const cfg = m.getTranscribeConfig();
assert.equal(m.engineArgs(cfg).engine, 'local');
assert.equal(m.engineArgs({ ...cfg, mode: 'cloud', groqKey: 'groq' }).engine, 'groq');
assert.equal(m.engineArgs({ ...cfg, mode: 'bailian', bailianKey: 'cn' }).engine, 'bailian');
for (const base of ['http://localhost.example/v1', 'https://user:pass@example.org', 'https://a.test?key=test','file:///tmp']) {
  assert.equal(m.validAsrUrl(base), false);
}
assert(m.validAsrUrl('http://127.0.0.1:9000/v1'));
const linked = { ...cfg, mode:'custom', aiProfile:'openai', customKey:'old', customUrl:'https://api.openai.com/v1' };
const setAi = a => localStorage.setItem('linguaclip_ai_config', JSON.stringify(a));
m.saveTranscribeConfig(linked);
assert.equal(m.getTranscribeConfig().customKey, '');
assert.equal(m.cloudKeyMissing(linked), true);
const profile = { baseUrl:linked.customUrl, apiKey:'linked-key' };
setAi({ provider:'openai', ...profile });
assert.equal(m.engineArgs(linked).apiKey, profile.apiKey);
assert.equal(m.engineArgs(linked).asrModel, 'whisper-1');
assert.equal(m.engineArgs({ ...linked, customUrl:'https://other.test/v1' }).apiKey, null);
setAi({ provider:'custom', baseUrl:'https://other.test/v1', apiKey:'other', profiles: { openai: profile } });
assert.equal(m.engineArgs(linked).apiKey, profile.apiKey);
setAi({ provider:'openai', baseUrl:profile.baseUrl, apiKey:'', profiles: { openai: profile } });
assert.equal(m.engineArgs(linked).apiKey, null);
for (const id of ['gpt-transcribe', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe', 'gpt-4o-mini-transcribe-2025-12-15', 'openai/gpt-transcribe']) {
  assert.equal(m.textOnlyAsr(id), true);
  assert.equal(m.engineArgs({...linked, customModel:id}).asrModel, id);
}
for (const id of ['gpt-4o-transcribe-diarize','whisper-1','custom']) assert.equal(m.textOnlyAsr(id), false);
console.log('Desktop ASR routing and credentials passed');
