import { invoke } from '@tauri-apps/api/core';
import type { Subtitle } from '../types';
import type { Word } from './resegment';
import { pitchTokens } from './pitchTrack';
import { invalidateWordsCache, loadWords, readPatches, wordsInLine, reliableSpans, type AlignmentPatch } from './wordTimes';
import { readCacheText, writeCacheText } from './desktop';

type Aligned = Word & {lineIndex:number};
type Line = Pick<Subtitle, 'text' | 'startTime' | 'endTime'>;
export async function alignWords(lines: Line[], source: string | Uint8Array, signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const job = crypto.randomUUID();
  const stop = () => { void invoke('cancel_pitch', {job}).catch(() => {}); };
  signal.addEventListener('abort', stop, {once:true});
  try {
    const output = await invoke<Aligned[]>('align_words', {
      job, videoPath: typeof source === 'string' ? source : null,
      wav: typeof source === 'string' ? null : Array.from(source),
      lines: lines.map(({text,startTime,endTime}) => ({text,startTime,endTime})),
    });
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return output;
  } finally { signal.removeEventListener('abort',stop); }
}

export { reliableSpans } from './wordTimes';

// Each accepted sentence is an independent patch; partial or out-of-order
// recognition never replaces the original word cache.
export function collectPatches(lines: Line[], output: Aligned[]) {
  const grouped = new Map<number,Word[]>();
  for (const {lineIndex,w,from,to} of output) {
    const group = grouped.get(lineIndex) ?? [];
    group.push({w,from,to});
    grouped.set(lineIndex,group);
  }
  const patches: AlignmentPatch[] = [];
  lines.forEach(({startTime,endTime,text},i) => {
    const words = grouped.get(i);
    if (!words?.length || !reliableSpans(pitchTokens(text), wordsInLine(words,startTime,endTime))) return;
    patches.push({start: Math.round(startTime*1000), end: Math.round(endTime*1000), words});
  });
  return readPatches(JSON.stringify(patches));
}

export async function fillAlignment(id: string, videoPath: string, lines: Subtitle[], signal: AbortSignal, force = false) {
  const [all, raw] = await Promise.all([loadWords(id), readCacheText(id,'align')]);
  let first = 0;
  const needed = lines.filter(line => {
    if (force || !all) return true;
    const {startTime:a,endTime:b,text} = line;
    while (first < all.length && all[first].to < a*1000-800) first++;
    let j = first;
    while (j < all.length && all[j].from < b*1000+800) j++;
    return !reliableSpans(pitchTokens(text), wordsInLine(all.slice(first,j),a,b));
  });
  if (!needed.length) return {updated:0, skipped:0};
  const generated = collectPatches(needed, await alignWords(needed,videoPath,signal));
  if (generated.length) {
    const old = readPatches(raw).filter(p => !generated.some(g => g.start < p.end && g.end > p.start));
    const sorted = old.concat(generated).sort((a,b) => a.start-b.start);
    const merged: AlignmentPatch[] = [];
    for (const patch of sorted) if (!merged.length || merged.at(-1)!.end <= patch.start) merged.push(patch);
    if (signal.aborted || raw !== await readCacheText(id,'align') || signal.aborted) throw new Error('alignment changed');
    await writeCacheText(id,'align',JSON.stringify(merged));
    invalidateWordsCache(id);
    const updated = generated.filter(g => merged.includes(g)).length;
    return {updated, skipped:needed.length-updated};
  }
  return {updated:0, skipped:needed.length};
}
