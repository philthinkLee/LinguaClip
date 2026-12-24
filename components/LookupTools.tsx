import React, { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import type { useClip } from '../hooks/useClip';
import type { SayLine } from './DefinitionPanel';
import type { Source } from '../utils/clips';
import type { WordSpot } from '../utils/wordAudio';
import { aiRouter } from '../utils/aiConfig';
import { chat } from '../utils/aiClient';
import { useLang } from '../utils/i18n';
import { keyLabel, matches } from '../utils/shortcuts';
import { wordVoiceUrl } from '../utils/wordVoice';
import { cached, cacheId, groups, parseRelated, preferences, promptFor, useOriginal, type Result } from '../utils/lookupLearning';

type Props = {
  children: React.ReactNode;
  clip: ReturnType<typeof useClip>; word: string; context: string; lang: string | null;
  say?: SayLine | null; busy: boolean; tts: boolean;
  spot: { src: Source | null; at: WordSpot | null } | null;
};

export function LookupTools({ children, clip, word, context, lang, say, spot, busy, tts }: Props) {
  const zh = useLang() === 'zh';
  const [p] = useState(preferences);
  const english = lang === 'en' && /^[a-z][a-z'-]{0,39}$/i.test(word);
  const [open, setOpen] = useState(p.auto);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(-1);
  const row = useRef<HTMLButtonElement>(null);
  const items = result ? groups.flatMap(g => result[g]) : [];
  useEffect(() => { row.current?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  useEffect(() => {
    if (!english || !open || result) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const run = async () => {
      const route = aiRouter('lookup');
      if (!route) {
        setError(zh ? '请先在 AI 设置中配置查词模型。' : 'Configure a lookup model in AI settings first.');
        return;
      }
      const prompt = promptFor(word, context, p.count, zh);
      const id = await cacheId(prompt, route.model, route.baseUrl).catch(() => '');
      const hit = id && !refresh && await cached(id).catch(() => undefined);
      if (signal.aborted) return;
      if (hit) { setResult(hit); return; }
      const { content } = await chat({ feature: 'lookup', signal, timeoutMs: 45000,
        messages: [{ role: 'user', content: prompt }], temperature: 0.3 });
      if (signal.aborted) return;
      const value = parseRelated(content, word, p.count);
      setResult(value);
      if (id) void cached(id, value).catch(() => {});
    };
    const timer = window.setTimeout(() => {
      setError('');
      void run().catch(err => {
        if (signal.aborted) return;
        const status = err?.status;
        setError(status === 401 || status === 403 ? (zh ? '请检查密钥和模型权限。' : 'Check credentials and model access.')
          : status === 429 ? (zh ? '已达到调用限制，请稍后重试。' : 'Rate limit reached. Try later.')
          : status ? (zh ? '模型请求失败' : 'Model request failed') + ' (HTTP ' + status + ')'
          : err?.code === 'timeout' ? (zh ? '联想超时，请重试。' : 'Request timed out.')
          : (zh ? '未获得可用的联想结果，请重试。' : 'No usable suggestions. Please retry.'));
      });
    }, refresh ? 0 : 400);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, refresh, english, result, word, context, p, zh]);

  const [played, setPlayed] = useState(0);
  const [running, setRunning] = useState(false);
  const gap = useRef(0);
  useEffect(() => clip.owner.onStart(who => {
    if (who === 'say') return;
    window.clearTimeout(gap.current);
    setRunning(false);
  }), [clip.owner]);
  const requested = useRef(false);
  const original = !!spot?.src && !!spot.at;
  const first = original && useOriginal(played, p, !tts);
  const cancel = () => { window.clearTimeout(gap.current); clip.stop(); setRunning(false); };
  const standard = (text = word) => {
    if (busy) return;
    cancel();
    if (say) void clip.playVoice(wordVoiceUrl(text, say.videoId), () => clip.speakText(text, lang));
    else clip.speakText(text, lang);
  };
  const play = (times: number) => {
    if (busy) return;
    cancel();
    if (!spot?.src || !spot.at) return standard();
    const { src, at } = spot;
    setRunning(true);
    const next = (left: number) => {
      clip.play(src, at.from, at.to, ok => {
        if (!ok) return standard();
        setPlayed(n => n + 1);
        if (left === 1) { setRunning(false); return; }
        const generation = clip.generation();
        gap.current = window.setTimeout(() => {
          if (generation === clip.generation()) next(left - 1);
          else setRunning(false);
        }, p.gap);
      }, p.rate);
    };
    next(times);
  };
  useEffect(() => {
    if (busy) cancel();
    else if (original && p.autoplay && !requested.current) {
      requested.current = true;
      play(p.repeats || 3);
    }
    return () => { window.clearTimeout(gap.current); clip.stop(); };
  }, [busy, original]);
  const suggestions = useRef<HTMLDivElement>(null);
  const reveal = () => requestAnimationFrame(() => suggestions.current?.scrollIntoView({ block: 'nearest' }));
  const toggle = () => { if (!open) reveal(); setOpen(!open); setSelected(-1); };
  const reload = () => { reveal(); setSelected(-1); setResult(null); setError(''); setOpen(true); setRefresh(n => n + 1); };
  const speak = () => {
    if (say && !spot) return;
    if (selected >= 0 && items[selected]) return standard(items[selected].word);
    if (first) play(1); else standard();
  };
  const repeat = () => running ? cancel() : play(p.repeats || 3);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
          (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,textarea,select')))) return;
      let action: (() => void) | undefined;
      if (matches(e, 'lookup.say')) action = speak;
      else if (matches(e, 'lookup.standard')) action = () => standard();
      else if (matches(e, 'lookup.repeat')) action = () => { if (original) repeat(); };
      else if (english && matches(e, 'lookup.associate')) action = toggle;
      else if (english && matches(e, 'lookup.refresh')) action = reload;
      else if (open && items.length && matches(e, 'lookup.next')) action = () => setSelected(selected + 1 >= items.length ? -1 : selected + 1);
      else if (open && items.length && matches(e, 'lookup.prev')) action = () => setSelected(selected < 0 ? items.length - 1 : selected - 1);
      if (!action) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) action();
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  const button = 'inline-flex items-center gap-1 rounded-md px-2 py-1.5 bg-accent-soft text-accent disabled:opacity-50';
  const titles = zh ? ['形近词','音近词','常用同义词'] : ['Similar spelling','Similar sounds','Common synonyms'];
  if (!word) return <>{children}</>;
  return <>
    <div className="flex flex-wrap gap-1.5 mb-3 text-xs">
      <button type="button" disabled={busy || (!!say && !spot)} className={button} onClick={() => { setSelected(-1); first ? play(1) : standard(); }}>
        <Volume2 size={14} />{first ? (zh ? '原声' : 'Clip') : (zh ? '发音' : 'Speak')}
        {first && !spot?.at?.exact && (zh ? ' · 估算' : ' · approx')}
        {first && p.repeats > 0 && ' ' + played + '/' + p.repeats} {keyLabel('lookup.say')}
      </button>
      {original && <button type="button" className={button} disabled={busy} onClick={repeat}>
        {running ? (zh ? '停止' : 'Stop') : (zh ? '原声' : 'Clip') + ' ×' + (p.repeats || 3)} {keyLabel('lookup.repeat')}
      </button>}
      <button type="button" className={button} disabled={busy} onClick={() => standard()}>{zh ? '标准音' : 'Standard'} {keyLabel('lookup.standard')}</button>
    </div>
    {english && <div className="flex justify-between items-center mb-2 text-xs">
      <button type="button" className={button} aria-expanded={open} onClick={toggle}>{open ? '−' : '+'} {zh ? 'AI 联想' : 'Related'} {keyLabel('lookup.associate')}</button>
      {open && <button type="button" className="text-accent shrink-0" onClick={reload}>{zh ? '刷新' : 'Retry'} {keyLabel('lookup.refresh')}</button>}
    </div>}
    {english && open && <div ref={suggestions} className="rounded-lg border border-line p-2 mb-3 text-xs max-h-48 overflow-y-auto">
      <div className="flex items-center justify-between gap-1">
        <span className="text-mute">{error || (result ? (zh ? '选词后按键发音' : 'Select and play') + ' ' + keyLabel('lookup.say') : (zh ? '正在联想…' : 'Finding related words…'))}</span>
      </div>
      {result && groups.map((group, i) => result[group].length > 0 && <div key={group}>
        <h5 className="font-semibold mt-2 mb-1">{titles[i]}</h5>
        {result[group].map(item => {
          const index = items.indexOf(item);
          return <button key={item.word} type="button" ref={index === selected ? row : undefined} disabled={busy}
            className={'block w-full text-left rounded p-1 hover:bg-accent-soft ' + (selected === index ? 'bg-accent-soft' : '')}
            onClick={() => { setSelected(index); standard(item.word); }}>
            <b className="text-sm">{item.word}</b> {item.ipa} · {item.meaning} <Volume2 className="inline" size={12} />
            {item.note && <span className="block text-mute">{item.note}</span>}
          </button>;
        })}
      </div>)}
    </div>}
    {children}
  </>;
}
