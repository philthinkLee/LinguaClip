import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { ShadowingState } from './useShadowing';
import type { RecordingResult } from '../utils/recorder';
import { alignWords } from '../utils/alignWords';
import { pitchWarp, type PitchWarp } from '../utils/pitchWarp';
import type { rhythm } from '../utils/pitchTrack';

type Words = ReturnType<typeof rhythm>['words'];
type Result = { recording:RecordingResult; words:Words; warp:PitchWarp | null };

// Only the explicitly requested diagnosis can call the user's ASR provider.
// The automatic path uses a blind local recognizer, never the expected sentence.
export function usePitchCompare(words: Words, start: number, end: number, videoPath: string | undefined,
  timed: boolean, rec: RecordingResult | null, shadow: ShadowingState) {
  const [result,setResult] = useState<Result>();
  const [busy,setBusy] = useState(false);
  const diagnosed = shadow.alignment?.heard;
  const audio = useMemo(() => {
    if (!timed || !rec || !videoPath || end-start>45) return null;
    return {videoPath,from:start,to:end};
  }, [timed,rec,videoPath,start,end]);
  useEffect(() => {
    setResult(undefined);
    setBusy(false);
    if (!rec || !timed) return;
    const ac = new AbortController();
    const signal = ac.signal;
    setBusy(true);
    const run = async () => {
      const raw = audio ? invoke<ArrayBuffer>('pitch_pcm', audio).then(data => {
        const samples = new Int16Array(data);
        if (Math.abs(samples.length/16000 - (end-start)) > .04) return undefined;
        return {original: Float32Array.from(samples, n=>n/32768), mine:rec.samples16k};
      }).catch(()=>undefined) : Promise.resolve(undefined);
      let heard = diagnosed;
      if (!heard?.length || !heard.some(w => w.end > w.start)) {
        const spoken = heard?.map(w => w.word).join(' ').trim();
        const lines = spoken ? [{text:spoken,startTime:0,endTime:rec.durationSec}] : [];
        const inferred = await alignWords(lines,rec.wav,signal);
        heard = inferred.map(w => ({word:w.w,start:w.from/1000,end:w.to/1000}));
      }
      const pcm = await raw;
      if (signal.aborted || !heard.length) return null;
      return pitchWarp(words,heard,rec.durationSec,pcm);
    };
    void run().catch(()=>null).then(warp => {
      if (signal.aborted) return;
      setResult({recording:rec,words,warp});
      setBusy(false);
    });
    return () => ac.abort();
  }, [audio,rec,timed,words,start,end,diagnosed]);
  return {busy, warp: result && result.recording === rec && result.words === words ? result.warp : null};
}
