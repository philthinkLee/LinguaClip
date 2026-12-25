import assert from 'node:assert/strict';
import { build } from 'esbuild';
import Module from 'node:module';
(async()=>{
const bundle=await build({
 entryPoints:['utils/pitchGenerate.ts'],platform:'node',bundle:true,format:'cjs',write:false,
 plugins:[{name:'mocks',setup(b){
  b.onResolve({filter:/^(\.\/desktop|\.\/aiClient|\.\/i18n|@tauri-apps\/api\/core)$/},args=>({path:args.path,namespace:'mocks'}))
  b.onLoad({filter:/.*/,namespace:'mocks'},()=>({contents:'export const getLang=()=>"en"; export const invoke=(...args)=>globalThis.invoke(...args); export const chat=(...args)=>globalThis.chat(...args); export const readCacheText=()=>null;'}))
 }}],
});
const mod=new Module('');
mod._compile(bundle.outputFiles[0].text,'smoke.cjs');
const {generateAiPitch:ai,generateLocalPitch:local}=mod.exports;
const line={text:'Café don’t go!',startTime:0,endTime:3};
let calls=0,progress=[];
const signal=new AbortController().signal;
const mock=async opts=>{
 calls++;
 assert.equal(opts.feature,'speak');
 const rows=JSON.parse(opts.messages[1].content).rows;
 return {content:JSON.stringify({lines:rows.map(r=>r.tokens.map((t,i)=>[-3,2,6,i?1:0,1,1]))})}
};
global.chat=mock;
const track=await ai([line],signal,(...args)=>progress.push(args));
assert.deepEqual(track.words.map(w=>w.text),['Café','don’t','go']);
assert.deepEqual(track.words.map(w=>w.stress),[0,1,1]);
assert.equal(track.hz.length,60);
assert.equal(track.hz[10],0);
assert.ok(track.hz[0]<180);
assert.ok(track.hz[9]>180);
assert.equal(track.words[2].start,2);
assert.deepEqual(progress,[[0,3],[3,3]]);
const exact=await ai([line],signal,undefined,[{w:'café',from:0,to:700},{w:"don't",from:800,to:1000},{w:'go',from:2000,to:2990}]);
assert.equal(exact.words[0].end,.7);
assert.equal(exact.words[1].start,.8);
const many=await ai([{...line,text:'hey '.repeat(151),endTime:50}],signal);
assert.equal(calls,5);
assert.equal(many.words.length,151);
await assert.rejects(ai([{...line,endTime:1e10}],signal));
await assert.rejects(ai([],signal));
global.chat=async()=>({content:'{"lines":[[[0,1,2,1,1,0]]]}'});
await assert.rejects(ai([line],signal),/match/);
const ctrl=new AbortController();
global.chat=async opts=>{ctrl.abort();return mock(opts)};
await assert.rejects(ai([line],ctrl.signal),{name:'AbortError'});
global.invoke=async (name)=>{assert.equal(name,'generate_pitch'); return '{"stepMs":50,"hz":[110,115,120]}';};
assert.equal((await local('/video.mp4',signal)).source,'local');
const ctrl2=new AbortController(),jobs=[];
global.invoke=async (name,args)=>{jobs.push([name,args.job]); if(name==='generate_pitch')ctrl2.abort(); return '{}';};
await assert.rejects(local('/video.mp4',ctrl2.signal),{name:'AbortError'});
assert.equal(jobs[0][1],jobs[1][1]);
assert.equal(jobs[1][0],'cancel_pitch');
console.log('PASS offline pitch AI + local');
})().catch(err=>{console.error(err);process.exit(1)});
