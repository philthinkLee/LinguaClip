// Reader selection uses character offsets for repeated words, absolute seconds for playback.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const output = await build({
  entryPoints:['pro/readerFocus.ts'], platform:'node', format:'esm', write:false, bundle:true,
  define:{ 'process.env.NODE_ENV':'"production"' },
  plugins:[{ name:'no-desktop', setup(b){
    b.onResolve({filter:/\/desktop$/},()=>({path:'desktop',namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const readCacheText = async () => null;'}));
  }}],
});
const {readerFrom, readerTimeline, readerWordAtTime} = await import(
  'data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].contents).toString('base64')
);
const line = { id:4, startTime:10, endTime:12, text:'We, we don’t!' };
const words = readerTimeline(line.text,[
  {w:'we',from:0,to:.2}, {w:'we',from:.3,to:.55}, {w:"don't",from:.55,to:.94},
]);
assert.deepEqual(words.map(w=>w.at),[0,4,7]);
assert.equal(readerFrom(line,words,0),9.8);
assert.equal(readerFrom(line,words,1),10.52);
assert.equal(readerFrom(line,words,2),11.1);
assert.equal(readerFrom({...line,startTime:0},words,0),0);
assert.equal(readerWordAtTime(line,words,10.5),-1);
assert.equal(readerWordAtTime(line,words,10.85),1);
assert.equal(readerWordAtTime(line,words,11.45),2);
assert.equal(readerWordAtTime(line,words,12),-1);
assert.deepEqual(readerTimeline('— … !'),[]);
assert.equal(readerTimeline('foo foo')[1].left,.5);
assert.equal(readerTimeline('🦋 well-being').at(0).at,3);
// A malformed overlap must fall back to the same estimate the chart uses.
assert.equal(readerTimeline('go, go!', [
  {w:'go',from:0,to:.65}, {w:'go',from:.3,to:.95}
])[1].left,.5);
console.log('reader-focus ok');
