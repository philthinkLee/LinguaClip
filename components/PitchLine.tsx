import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ShadowingState } from '../hooks/useShadowing';
import type { Subtitle } from '../types';
import { useLang } from '../utils/i18n';
import { useTimedWords, wordSpans } from '../utils/wordTimes';
import { pitchPath, pitchTokens, pitchY, recordedPitch, rhythm, type PitchTrack } from '../utils/pitchTrack';
import { PitchContext } from './PitchControls';

type Props = {
  line: Subtitle | null; media: React.RefObject<HTMLMediaElement | null>; shadow: ShadowingState;
  masked?: boolean; textOnly?: boolean;
};

export function PitchLine(props: Props) {
  const ctx = useContext(PitchContext);
  const zh = useLang() === 'zh';
  if (!ctx?.show || !ctx.id || !props.line) return null;
  if (!ctx.track) return <button type="button" onClick={ctx.open}
    className="self-center px-3 py-1.5 rounded-full text-sm bg-black/75 text-white">
    {ctx.loading ? (zh ? '正在生成…' : 'Generating…') : (zh ? '生成音调轨' : 'Generate pitch track')}
  </button>;
  return <Chart {...props} id={ctx.id} track={ctx.track}/>;
}

const percent = (n: number) => n * 100 + '%';
function Chart({ line, track, media, shadow, masked, textOnly, id }: Props & {track:PitchTrack; id:string}) {
  const zh = useLang() === 'zh';
  const { startTime:start, endTime:end, text } = line;
  const near = useTimedWords(id, start, end);
  const { words, path, approximate } = useMemo(() => {
    const tokens = pitchTokens(text);
    return rhythm(track, start, end, tokens, wordSpans(tokens, near));
  }, [text, near, track, start, end]);
  const rec = shadow.enabled ? shadow.recording : null;
  const mine = useMemo(() => rec ? pitchPath(recordedPitch(rec.samples16k), 0, rec.durationSec) : '', [rec]);
  const rail = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState(false);
  useEffect(() => { setPreview(false); }, [start, rec, textOnly]);
  const showingMine = shadow.enabled && shadow.playingMine;
  // Stretch the time axis uniformly only as much as needed to fit labels.
  // Never put the source text in the DOM when the learner is working blind.
  const width = useMemo(() => {
    if (masked) return 0;
    let min = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i], prev = words[i-1];
      const delta = prev ? (w.left+w.right-prev.left-prev.right)/2 : (w.left+w.right);
      if (delta > 0) min = Math.max(min, (16 + 4 * (Math.min(14,w.text.length)+Math.min(14,prev?.text.length ?? w.text.length))) / delta);
    }
    return Math.min(12000, Math.ceil(min));
  }, [words, masked]);
  useEffect(() => {
    if (textOnly && !showingMine && cursor.current) {
      const bar = cursor.current, box = scroll.current, content = rail.current;
      bar.hidden = !preview;
      if (!preview) return;
      // Text has no media clock. Preview the predicted rhythm at the SRT duration.
      const begin = performance.now();
      let frame = 0;
      const tick = (now: number) => {
        const pos = Math.max(0,(now-begin)/((end-start)*1000));
        if (pos >= 1) { setPreview(false); return; }
        bar.style.left = percent(pos);
        if (box && content) box.scrollLeft = pos*content.clientWidth - box.clientWidth*.42;
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    const player = showingMine ? shadow.mineAudioRef.current : media.current;
    if (!cursor.current || !rail.current || !scroll.current || !player) return;
    let frame = 0;
    const box = scroll.current, bar = cursor.current, content = rail.current;
    const draw = () => {
      cancelAnimationFrame(frame);
      const pos = showingMine ? player.currentTime / rec.durationSec : (player.currentTime-start)/(end-start);
      bar.hidden = !(pos >= 0 && pos <= 1);
      if (!bar.hidden) {
        bar.style.left = percent(pos);
        if (content.clientWidth > box.clientWidth && !player.paused)
          box.scrollLeft = pos*content.clientWidth - box.clientWidth*.42;
      }
      if (!player.paused && !player.ended) frame = requestAnimationFrame(draw);
    };
    draw();
    player.addEventListener('play',draw);
    player.addEventListener('seeked',draw);
    return () => {
      cancelAnimationFrame(frame);
      player.removeEventListener('play',draw);
      player.removeEventListener('seeked',draw);
    };
  }, [media, showingMine, shadow.mineAudioRef, rec, start, end, textOnly, path, preview]);
  useEffect(() => { if (scroll.current) scroll.current.scrollLeft = 0; }, [start]);
  const predicted = track.source === 'ai';
  if (!(end > start)) return null;
  return <section aria-label={zh ? '音调轨' : 'Pitch track'}
    className="w-full max-w-2xl mx-auto shrink-0 rounded-xl bg-[#111725]/95 px-3 py-2 text-white font-sans text-xs leading-normal select-none">
    <div className="flex flex-wrap items-center gap-x-3 px-1 text-[11px]">
      <span className="font-medium text-white/80">{shadow.enabled ? 'Shadowing Mode' : 'Learning Mode'}</span>
      <span className="text-[#72efde]">{predicted ? (zh ? 'AI 预测' : 'AI prediction') : (zh ? '原声' : 'Original')}</span>
      {shadow.enabled && <span className="text-[#c4b5fd]">{mine ? (zh ? '┄ 我的跟读' : '┄ My voice') : (zh ? '录音后对比' : 'Record to compare')}</span>}
      {textOnly && !showingMine && <button type="button" className="text-white underline underline-offset-2"
        onClick={() => setPreview(!preview)}>{preview ? (zh ? '停止' : 'Stop') : (zh ? '预览节奏' : 'Preview rhythm')}</button>}
      {approximate && <span className="text-white/60">{zh ? '词位估算' : 'Approx. timing'}</span>}
      <span className="ml-auto text-amber-300">● {zh ? '重读' : 'Stress'}</span>
    </div>
    <div className="flex items-start pt-1">
      <div className="flex flex-col justify-between h-12 text-[9px] text-white/60 pr-1.5 tabular-nums"><span>+9</span><span>0</span><span>−9</span></div>
      <div className="min-w-0 flex-1 overflow-x-auto" ref={scroll}>
        <div ref={rail} style={{minWidth:width}} className="relative">
          <svg viewBox="0 0 1000 40" preserveAspectRatio="none" className="w-full h-12">
            {[4,20,36].map(y => <path key={y} d={'M0 '+y+'H1000'} stroke="white" strokeOpacity=".22" strokeDasharray="3 4" vectorEffect="non-scaling-stroke"/>)}
            <path d={path} fill="none" stroke="#72efde" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {mine && <path d={mine} fill="none" stroke="#c4b5fd" strokeWidth="2" strokeDasharray="4 3" vectorEffect="non-scaling-stroke"/>}
          </svg>
          {words.map((w,i) => {
            const x = (w.left+w.right)/2;
            const prev = words[i-1], next = words[i+1];
            const space = Math.max(0, Math.min(x-(prev ? (prev.left+prev.right)/2 : -x),
              (next ? (next.left+next.right)/2 : 2-x)-x));
            return <React.Fragment key={i}>
              {prev && (w.left-prev.right)*(end-start) >= .18 && <span className="absolute top-[39px] text-white/60 text-[9px] -translate-x-1/2"
                style={{left:percent((w.left+prev.right)/2)}} title={(zh ? '停顿 ' : 'Pause ') + Math.round((w.left-prev.right)*(end-start)*1000)+' ms'}>Ⅱ</span>}
              {w.stress && w.peak && <span className="absolute w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 bg-amber-300 rounded-full"
                style={{left:percent(w.peak.x),top:pitchY(w.peak.p)*1.2}}/>}
              <span className="absolute top-12 rounded-full bg-indigo-200/70" style={{left:percent(w.left),width:percent((w.right-w.left)*.94),height:w.stress?4:2}}/>
              <span className={'absolute top-[55px] -translate-x-1/2 truncate text-center ' + (w.stress?'text-amber-300 font-semibold':'text-white')}
                style={{left:percent(x),width:percent(space)}}>{!masked && w.text}{w.arrow}</span>
            </React.Fragment>;
          })}
          <div className="h-7" />
          <div ref={cursor} hidden className="absolute top-0 h-[53px] w-px bg-white pointer-events-none"/>
        </div>
      </div>
    </div>
  </section>;
}
