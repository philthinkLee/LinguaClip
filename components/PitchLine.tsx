import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ShadowingState } from '../hooks/useShadowing';
import type { Subtitle } from '../types';
import { useLang } from '../utils/i18n';
import { useTimedWords } from '../utils/wordTimes';
import { reliableSpans } from '../utils/alignWords';
import { warpMineFrames } from '../utils/pitchWarp';
import { usePitchCompare } from '../hooks/usePitchCompare';
import { contour, curve, pitchTokens, pitchY, recordedPitch, rhythm, type PitchTrack } from '../utils/pitchTrack';
import { PitchContext } from './PitchControls';

type Props = {
  line: Subtitle | null; media: React.RefObject<HTMLMediaElement | null>; shadow: ShadowingState;
  masked?: boolean; textOnly?: boolean;
  focusIndex?: number; focusPlaying?: boolean;
  onFocusWord?: (i:number)=>void; onStepLine?: (step:-1|1)=>void; onPlayFrom?: ()=>void;
};

export function PitchLine(props: Props) {
  const ctx = useContext(PitchContext);
  const zh = useLang() === 'zh';
  if (!ctx?.show || !ctx.id || !props.line) return null;
  if (!ctx.track) return <button type="button" onClick={() => ctx.open(props.line)}
    className="self-center px-3 py-1.5 rounded-full text-sm bg-black/75 text-white">
    {ctx.loading ? (zh ? '正在生成…' : 'Generating…') : (zh ? '生成音调轨' : 'Generate pitch track')}
  </button>;
  return <Chart {...props} id={ctx.id} track={ctx.track}/>;
}

const percent = (n: number) => n * 100 + '%';
function Chart({ line, track, media, shadow, masked, textOnly, id, focusIndex = -1, focusPlaying, onFocusWord, onStepLine, onPlayFrom }: Props & {track:PitchTrack; id:string}) {
  const zh = useLang() === 'zh';
  const { startTime:start, endTime:end, text } = line;
  const near = useTimedWords(id, start, end);
  const ctx = useContext(PitchContext)!;
  const { base, timed } = useMemo(() => {
    const tokens = pitchTokens(text);
    const spans = reliableSpans(tokens,near);
    return { base:rhythm(track,start,end,tokens,spans), timed:!!spans && track.source !== 'ai' };
  }, [text, near, track, start, end]);
  const rec = shadow.enabled ? shadow.recording : null;
  const {warp,busy} = usePitchCompare(base.words,start,end,ctx.videoPath,timed,rec,shadow);
  const [real,setReal] = useState(false);
  const aligned = !!warp?.matched && !real;
  const duration = end-start;
  const axis = rec && !aligned ? Math.max(duration,rec.durationSec) : duration;
  const refScale = duration/axis;
  const words = useMemo(() => base.words.map(w => ({ ...w, left:w.left*refScale, right:w.right*refScale })),[base,refScale]);
  const path = useMemo(() => refScale === 1 ? base.path :
    curve(contour(track,start,end).map(f => ({...f,x:f.x*refScale}))),[refScale,base,track,start,end]);
  const mineFrames = useMemo(() => rec ? contour(recordedPitch(rec.samples16k),0,rec.durationSec) : [],[rec]);
  const mine = useMemo(() => !rec ? '' : curve(aligned ? warpMineFrames(warp,mineFrames) :
    mineFrames.map(f => ({...f,x:f.x*rec.durationSec/axis}))), [rec,mineFrames,warp,aligned,axis]);
  const focus = masked ? undefined : words[focusIndex];
  const bubble = useRef<HTMLSpanElement>(null);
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
    // A short article ("a", "the") must not zoom an entire sentence
    // several screens wide. The cursor label still shows the complete word.
    return Math.min(12000, Math.ceil(words.length*66/refScale), Math.ceil(min));
  }, [words, masked, refScale]);
  useEffect(() => { if (scroll.current) scroll.current.scrollLeft = 0; }, [start]);
  useEffect(() => {
    const bar = cursor.current, box = scroll.current, content = rail.current;
    if (!bar || !box || !content) return;
    let frame = 0;
    const place = (pos:number | null, follow:boolean) => {
      const visible = pos !== null && pos>=0 && pos<=1;
      bar.hidden = !visible;
      if (bubble.current) bubble.current.hidden = !visible || !focus || showingMine || preview;
      if (!visible) return;
      bar.style.left = percent(pos);
      const px = pos*content.clientWidth;
      if (follow && content.clientWidth>box.clientWidth) box.scrollLeft = px-box.clientWidth*.42;
      if (bubble.current) {
        const margin = bubble.current.offsetWidth/2;
        bubble.current.style.left = Math.max(margin, Math.min(content.clientWidth-margin, px))+'px';
      }
    };
    const pinned = !showingMine && !preview && focusPlaying === false;
    if (pinned) {
      place(focus?.left ?? null, true);
      const update = () => place(focus?.left ?? null, true);
      window.addEventListener('resize',update);
      return () => window.removeEventListener('resize',update);
    }
    if (textOnly && !showingMine) {
      if (!preview) { place(null,false); return; }
      const begin = performance.now();
      const tick = (now:number) => {
        const pos = Math.max(0,(now-begin)/(duration*1000));
        if (pos>=1) { setPreview(false); return; }
        place(pos*refScale,true);
        frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    const player = showingMine ? shadow.mineAudioRef.current : media.current;
    if (!player) { place(null,false); return; }
    const draw = () => {
      cancelAnimationFrame(frame);
      const pos = showingMine && rec ? (aligned ? warp.mineToOriginal(player.currentTime/rec.durationSec) : player.currentTime/axis)
        : (player.currentTime-start)/axis;
      place(pos,!player.paused);
      if (!player.paused && !player.ended) frame=requestAnimationFrame(draw);
    };
    draw();
    player.addEventListener('play',draw);
    player.addEventListener('seeked',draw);
    return () => {
      cancelAnimationFrame(frame);
      player.removeEventListener('play',draw);
      player.removeEventListener('seeked',draw);
    };
  }, [media,showingMine,shadow.mineAudioRef,rec,start,textOnly,path,preview,focus,focusPlaying,aligned,axis,warp,duration,refScale]);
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
      <button type="button" className="text-white/75 hover:underline" onClick={() => ctx.open(line)}>
        {predicted ? (zh?'预测词位':'Predicted timing') : timed ? (zh?'精准词位':'Word timing') : (zh?'词位估算 · 补齐':'Approx. · Align')}
      </button>
      <span className="ml-auto text-amber-300">● {zh ? '重读' : 'Stress'}</span>
    </div>
    {rec && <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-white/75">
      <button type="button" disabled={!warp?.matched} aria-pressed={aligned} onClick={()=>setReal(false)}
        className={'px-2 py-0.5 rounded-full disabled:opacity-50 ' + (aligned ? 'bg-indigo-600 text-white' : 'bg-white/10')}>{zh?'单词对齐':'Words'}</button>
      <button type="button" aria-pressed={!aligned} onClick={()=>setReal(true)} className={'px-2 py-0.5 rounded-full ' + (!aligned ? 'bg-indigo-600 text-white' : 'bg-white/10')}>{zh?'真实时间':'Real time'}</button>
      <span title={zh ? '按识别文本匹配，未匹配可能来自识别错误，不等同于漏读。' : 'Unmatched words may be recognition errors.'}>{busy ? (zh?'本地对齐中…':'Aligning…') : !timed ? (zh?'需原声精准词位':'Original word times required') :
        warp?.matched ? (zh ? `匹配 ${warp.matched}/${words.length} · 存疑 ${warp.uncertain.length} · 未匹配 ${warp.missing.length} · 额外识别 ${warp.extra.length}` :
          `${warp.matched}/${words.length} matched · ${warp.uncertain.length} uncertain · ${warp.missing.length} missing · ${warp.extra.length} extra`) :
          (zh?'未找到可靠匹配，可尝试词级诊断':'No match. Try diagnosis.')}</span>
      <span className="ml-auto tabular-nums">{duration.toFixed(2)}s / {rec.durationSec.toFixed(2)}s</span>
    </div>}
    <div className="flex items-start pt-1">
      <div className="flex flex-col justify-between h-12 text-[9px] text-white/60 pr-1.5 tabular-nums" style={{marginTop:onStepLine ? 22 : 0}}><span>+9</span><span>0</span><span>−9</span></div>
      <div className="min-w-0 flex-1 overflow-x-auto" ref={scroll}>
        <div ref={rail} style={{minWidth:width}} className="relative">
          {onStepLine && <div className="relative h-[22px]">
            <span ref={bubble} hidden style={{color:"#111725"}} className="absolute top-0 -translate-x-1/2 bg-white rounded px-1.5 font-semibold max-w-full truncate">
              {!preview && !showingMine && focus?.text}
            </span>
          </div>}
          <div className="relative">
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
              {prev && (w.left-prev.right)*axis >= .18 && <span className="absolute top-[39px] text-white/60 text-[9px] -translate-x-1/2"
                style={{left:percent((w.left+prev.right)/2)}} title={(zh ? '停顿 ' : 'Pause ') + Math.round((w.left-prev.right)*axis*1000)+' ms'}>Ⅱ</span>}
              {w.stress && w.peak && <span className="absolute w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 bg-amber-300 rounded-full"
                style={{left:percent(w.peak.x*refScale),top:pitchY(w.peak.p)*1.2}}/>}
              <span className="absolute top-12 rounded-full bg-indigo-200/70" style={{left:percent(w.left),width:percent((w.right-w.left)*.94),height:w.stress?4:2}}/>
              <span title={masked ? undefined : w.text}
                onClick={onFocusWord ? () => onFocusWord(i) : undefined}
                className={(onFocusWord ? 'cursor-pointer ' : '') + (focusIndex === i && !masked ? 'rounded bg-white/20 ' : '') + 'absolute top-[55px] -translate-x-1/2 truncate text-center ' + (w.stress?'text-amber-300 font-semibold':'text-white')}
                style={{left:percent(x),width:percent(space)}}>{!masked && w.text}{w.arrow}</span>
            </React.Fragment>;
          })}
          <div className="h-7" />
          {rec && <div className="relative h-2">
            {warp?.pairs.map(p => {
              const span = aligned ? words[p.ref] : {left:p.left*rec.durationSec/axis,right:p.right*rec.durationSec/axis};
              return <span key={p.ref} className="absolute h-[3px] bg-violet-300 rounded-full"
                title={Math.round((p.right-p.left)*rec.durationSec*1000)+' ms'+(p.dtw?' · DTW':'')}
                style={{left:percent(span.left),width:percent((span.right-span.left)*.94)}}/>;
            })}
          </div>}
          <div ref={cursor} hidden className="absolute top-0 h-[53px] w-px bg-white pointer-events-none"/>
          </div>
        </div>
      </div>
    </div>
    {onStepLine && <div className="flex justify-center gap-5 text-[11px] text-white/80">
      <button type="button" onClick={()=>onStepLine(-1)}>{zh?'↑ 上一句':'↑ Previous'}</button>
      {onPlayFrom && <button type="button" onClick={onPlayFrom}>{zh?'从当前词播放':'Play from word'}</button>}
      <button type="button" onClick={()=>onStepLine(1)}>{zh?'↓ 下一句':'↓ Next'}</button>
    </div>}
  </section>;
}
