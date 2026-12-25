import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Loader2, X } from 'lucide-react';
import type { Subtitle } from '../types';
import { readCacheText, writeCacheText } from '../utils/desktop';
import { useLang } from '../utils/i18n';
import { keyLabel, matches, useShortcuts } from '../utils/shortcuts';
import { parseTrack, pitchRevision, setPitch, usePitchSetting, type PitchTrack } from '../utils/pitchTrack';
import { loadWords } from '../utils/wordTimes';

type Controls = {
  id: string; track: PitchTrack | null; show: boolean; loading: boolean;
  videoPath?: string; open: (line?: Subtitle) => void; toggle: () => void;
};
export const PitchContext = createContext<Controls | null>(null);
export function PitchButton() {
  const ctx = useContext(PitchContext);
  const zh = useLang() === 'zh';
  useShortcuts();
  if (!ctx?.id) return null;
  const title = (zh ? '显示或隐藏音调轨' : 'Toggle pitch') + ' · ' + keyLabel('dict.pitchToggle');
  const more = zh ? '生成音调轨' : 'Generate pitch track';
  return <div className="inline-flex items-center shrink-0 rounded-full border border-line bg-page text-ink">
    <button type="button" title={title} aria-label={title} aria-pressed={ctx.show}
      className={'p-1.5 rounded-full ' + (ctx.show ? 'bg-ink text-page' : 'hover:bg-black/5')}
      onClick={e => { e.currentTarget.blur(); ctx.toggle(); }}>
      {ctx.loading ? <Loader2 size={17} className="animate-spin" /> : <AudioLines size={17} />}
    </button>
    <button type="button" title={more} aria-label={more} className="py-2 pr-1.5 pl-0.5" onClick={() => ctx.open()}><ChevronDown size={13}/></button>
  </div>;
}

export function PitchProvider({ id, lines, videoPath, blocked, children }: {
  id: string; lines: Subtitle[]; videoPath?: string; blocked?: boolean; children: React.ReactNode;
}) {
  const zh = useLang() === 'zh';
  const show = usePitchSetting('show');
  const [cache, setCache] = useState<{id:string; track:PitchTrack | null} | null>(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const task = useRef<AbortController | null>(null);
  const requested = useRef(false);
  const revision = useMemo(() => pitchRevision(lines), [lines]);
  const track = cache?.id === id && (cache.track?.source !== 'ai' || cache.track.revision === revision) ? cache.track : null;
  const [selected, selectLine] = useState<Subtitle>();
  const [notice, setNotice] = useState('');
  const open = (line?: Subtitle) => { selectLine(line); setNotice(''); setError(''); dialog.current?.showModal(); };
  const toggle = () => {
    requested.current = !show;
    setPitch('show', !show);
  };
  useEffect(() => {
    let live = true;
    setCache(null);
    setProgress('');
    setError('');
    dialog.current?.close();
    if (id) void readCacheText(id, 'pitch').then(raw => {
      if (live) setCache({ id, track: parseTrack(raw) });
    });
    return () => { live = false; task.current?.abort(); task.current = null; };
  }, [id, revision]);
  useEffect(() => {
    if (!requested.current || cache?.id !== id) return;
    requested.current = false;
    if (!track && show) open();
  }, [show, cache, track, id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!id || blocked || e.defaultPrevented || e.repeat || e.isComposing || dialog.current?.open || document.querySelector('[aria-modal=true],dialog[open]') ||
          (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true],[role=dialog]')) ||
          !matches(e, 'dict.pitchToggle')) return;
      e.preventDefault();
      e.stopPropagation();
      toggle();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  const align = async (line?: Subtitle) => {
    if (!videoPath || task.current) return;
    const job = new AbortController();
    task.current = job;
    setError(''); setNotice('');
    setProgress(zh ? '正在本地对齐英文词位…' : 'Aligning English locally…');
    try {
      const { fillAlignment } = await import('../utils/alignWords');
      const {updated, skipped} = await fillAlignment(id,videoPath,line ? [line] : lines,job.signal,!!line);
      if (job.signal.aborted) return;
      setNotice(updated || skipped
        ? (zh ? `已对齐 ${updated} 句，${skipped} 句无法确认，保留原词位或估算。` : `Aligned ${updated} lines. Unchanged: ${skipped}.`)
        : (zh ? '已有可用词位，无需补齐。' : 'All lines already have timings.'));
    } catch {
      if (!job.signal.aborted) setError(zh ? '对齐失败，请检查本地媒体、英文模型和解码工具。' : 'Check the local media, English model and decoder.');
    } finally {
      if (task.current === job) { task.current = null; setProgress(''); }
    }
  };
  const generate = async (ai: boolean) => {
    if (task.current) return;
    const job = new AbortController();
    task.current = job;
    const { signal } = job;
    setError('');
    setProgress(zh ? '分析中…' : 'Analyzing…');
    try {
      const { generateAiPitch, generateLocalPitch } = await import('../utils/pitchGenerate');
      if (signal.aborted) return;
      const next = ai ? await generateAiPitch(lines, signal, (n, total) => {
        if (!signal.aborted) setProgress(n + ' / ' + total);
      }, await loadWords(id)) : await generateLocalPitch(videoPath!, signal);
      if (signal.aborted) return;
      if (!next.hz.some(f => f > 0)) throw new Error('silent');
      const updated = { ...next, revision };
      await writeCacheText(id, 'pitch', JSON.stringify(updated));
      if (signal.aborted) return;
      setCache({ id, track: updated });
      setPitch('show', true);
      dialog.current?.close();
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error && e.message === 'silent'
        ? (zh ? '未找到可靠音高，请检查源音频。' : 'No reliable pitch detected.')
        : ai ? (zh ? '预测失败，请检查口语 AI 模型配置、网络和返回格式。' : 'Check the speaking AI profile, connection and output format.')
        : (zh ? '分析失败，请检查原文件和音频解码工具。' : 'Check the media file and audio decoder.'));
    } finally {
      if (task.current === job) { task.current = null; setProgress(''); }
    }
  };
  const close = () => {
    task.current?.abort();
    if (!track && !notice) setPitch('show', false);
    dialog.current?.close();
  };
  return <PitchContext.Provider value={{ id, videoPath, track, show, loading: !!progress, toggle, open }}>
    {children}
    <dialog aria-label={zh ? '生成音调轨' : 'Generate pitch track'} ref={dialog} onCancel={close} onKeyDown={e => e.stopPropagation()}
      className="m-auto p-5 w-[min(400px,90vw)] rounded-2xl bg-page text-ink shadow-xl backdrop:bg-black/50 text-left max-h-[88vh] overflow-y-auto">
      <div className="flex items-center justify-between font-semibold mb-3">
        {zh ? '生成音调轨' : 'Generate pitch track'}
        <button onClick={close} aria-label={zh ? '关闭' : 'Close'}><X size={18}/></button>
      </div>
      <div className="text-sm text-mute leading-relaxed">
        {zh ? '青色曲线显示相对音高，黄色标出估计重读，横条表示词长，间隙表示停顿。跟读后可对比紫色曲线。' : 'Cyan shows pitch, gold marks likely stress, bars show word duration and gaps show pauses. Record to compare in purple.'}
        {track && (zh ? ' 重新生成成功后会替换当前音调轨。' : ' A new track will replace the current one on success.')}
      </div>
      <button disabled={!videoPath || !!progress || !cache} onClick={() => void generate(false)}
        className="mt-4 w-full text-left p-3 rounded-xl border border-line hover:border-accent disabled:opacity-40">
        {zh ? '本地分析原声' : 'Analyze audio locally'}
        <span className="block text-xs mt-1 text-mute">{zh ? '需要本地音频或视频，无需重新转录。' : 'Requires local media. No retranscription.'}</span>
      </button>
      <button disabled={!lines.length || !!progress || !cache} onClick={() => void generate(true)}
        className="mt-2 w-full text-left p-3 rounded-xl border border-line hover:border-accent disabled:opacity-40">
        {zh ? '用 AI 预测文字语调' : 'Predict intonation from text'}
        <span className="block text-xs mt-1 text-mute">{zh ? '将全文发送给配置的口语 AI，可能产生费用。结果是示范语调，不代表实测原声。' : 'Sends all text to your speaking AI. Charges may apply. This is a prediction.'}</span>
      </button>
      {videoPath && <div className="mt-2 rounded-xl border border-line p-3">
        <div className="text-xs text-mute">{zh ? '英文词位 · 本地对齐，无需重新转录。无法确认的句子会跳过。' : 'Local English alignment. Uncertain sentences are skipped.'}</div>
        <div className="flex gap-4 mt-2 text-sm text-accent">
          <button disabled={!!progress || !lines.length} onClick={() => void align()}>{zh ? '补齐全篇精准词位' : 'Fill missing timings'}</button>
          {selected && <button disabled={!!progress} onClick={() => void align(selected)}>{zh ? '重新对齐当前句' : 'Realign this line'}</button>}
        </div>
        {notice && <p role="status" className="text-xs mt-2">{notice}</p>}
      </div>}
      {progress && <div className="flex justify-between mt-3 text-sm"><span>{progress}</span><button onClick={close}>{zh ? '取消' : 'Cancel'}</button></div>}
      {error && <p role="alert" className="mt-3 text-sm text-accent">{error}</p>}
      {show && <button className="mt-4 text-sm text-mute" onClick={() => { setPitch('show', false); close(); }}>{zh ? '隐藏音调轨' : 'Hide pitch track'}</button>}
    </dialog>
  </PitchContext.Provider>;
}
