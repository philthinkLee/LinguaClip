import { build } from 'esbuild';
import assert from 'node:assert/strict';

const output = await build({ entryPoints:['utils/lookupLearning.ts'], bundle:true, format:'esm', write:false });
const { useOriginal, defaults, promptFor, parseRelated, cacheId } = await import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
assert.deepEqual([0,1,2,3,4].map(n => useOriginal(n, defaults, false)), [true,true,true,false,false]);
assert.equal(useOriginal(5, { ...defaults, repeats:0 }, true), true);
assert.equal(useOriginal(0, { ...defaults, repeats:0 }, false), false);
const prompt = sentence => promptFor('term', sentence, 3, true);
assert.notEqual(await cacheId(prompt('a technical term'),'a','b'), await cacheId(prompt('a school term'),'a','b'));
const word = w => ({word:w, meaning:'义'});
const data = parseRelated(JSON.stringify({ spelling:[word('term'),word('team'),word('TEAM'),word('123'),word('teem')],sound:[null],synonyms:[word('semester')] }), 'term', 1);
assert.deepEqual(data.spelling.map(w => w.word), ['team']);
assert.deepEqual(data.sound, []);
assert.equal(data.synonyms[0].word,'semester');
assert.throws(() => parseRelated('{}','term',3));
console.log('lookup learning ok');
