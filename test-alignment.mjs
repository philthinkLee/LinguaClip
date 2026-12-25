import { build } from 'esbuild';
import assert from 'node:assert/strict';
import Module from 'node:module';

const result = await build({
  stdin:{contents:"export * from './utils/alignWords';export * from './utils/wordTimes'",resolveDir:process.cwd()},
  bundle:true,platform:'node',format:'cjs',write:false,
  plugins:[{name:'cache',setup(b) {
    b.onResolve({filter:/^(\.\/desktop|@tauri-apps\/api\/core)$/},a=>({path:a.path,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const invoke=(...args)=>globalThis.call(...args);
      export const readCacheText=async(id,k)=>globalThis.cache.get(k)??null;
      export const writeCacheText=async(id,k,s)=>globalThis.cache.set(k,s);
    `}));
  }}],
});
const mod = new Module('test');
mod._compile(result.outputFiles[0].text,'align.cjs');
const {fillAlignment,loadWords,alignWords,readPatches}=mod.exports;
const base = [{w:'Hi',from:0,to:600},{w:'earth',from:2300,to:3000}];
globalThis.cache = new Map([['words',JSON.stringify(base)]]);
const lines = ['Hi','Try now','earth','No match'].map((text,i)=>({text,startTime:i,endTime:i+1}));
const signal = new AbortController().signal;
globalThis.call = async (name,{lines,videoPath}) => {
  assert.equal(name,'align_words');
  assert.equal(videoPath,'test.mp4');
  assert.deepEqual(lines.map(l=>l.text),['Try now','No match']);
  return [{lineIndex:0,w:'try',from:1100,to:1390},{lineIndex:0,w:'now',from:1400,to:1800},
    {lineIndex:1,w:'no',from:3010,to:3250}];
};
assert.deepEqual(await fillAlignment('abc','test.mp4',lines,signal),{updated:1,skipped:1});
assert.equal(cache.get('words'),JSON.stringify(base));
assert.deepEqual((await loadWords('abc')).map(w=>w.w),['Hi','try','now','earth']);
const previous = cache.get('align');
globalThis.call=async()=>[{lineIndex:0,w:'try',from:1000,to:1500},{lineIndex:0,w:'now',from:1300,to:1750}];
assert.deepEqual(await fillAlignment('abc','test.mp4',[lines[1]],signal,true),{updated:0,skipped:1});
assert.equal(previous,cache.get('align'));
assert.deepEqual(readPatches('not JSON'),[]);
const ac = new AbortController();
const calls = [];
globalThis.call=async(name,{job})=>{calls.push([name,job]);if(name==='align_words')ac.abort();return [];};
await assert.rejects(alignWords(lines,'test.mp4',ac.signal),{name:'AbortError'});
assert.equal(calls[1][0],'cancel_pitch');
assert.equal(calls[0][1],calls[1][1]);
console.log('Alignment integration passed');
