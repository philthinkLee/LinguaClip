import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Subtitle } from '../types';
import { useLang } from '../utils/i18n';
import { keyLabel, matches } from '../utils/shortcuts';
import { sentenceParts } from '../utils/textTokenizer';
import { loadWords, useWordsVersion } from '../utils/wordTimes';
import type { Word } from '../utils/resegment';
import { lineFrom } from '../utils/lineLead';
import { adjustStart, playbackAnchor } from '../utils/playbackAnchor';

type Choice = { line: Subtitle; word: string; at: number };
export type PrecisionPlay = (line: Subtitle, start: number, end?: number, repeat?: boolean) => void;

export function usePrecision(id: string, enabled: boolean, visible: boolean, active: () => Subtitle | null,
  lookup: (word: string, line: Subtitle, at?: number) => void, play: PrecisionPlay, stop: () => void) {
  const zh = useLang() === 'zh';
  const [choice, setChoice] = useState<Choice | null>(null);
  const wordVersion = useWordsVersion(id);
  const [timings, setTimings] = useState<{id: string; words: Word[] | null}>();
  const [manual, setManual] = useState<number | null>(null);
  const [mode, setMode] = useState<'from' | 'range' | 'loop' | null>(null);
  const choose = useCallback((word: string, line: Subtitle, at?: number) => {
    setChoice(at === undefined ? null : { line, word, at });
    setManual(null);
    setMode(null);
  }, []);
  useEffect(() => {
    if (!enabled || !choice) return;
    let valid = true;
    loadWords(id).then(words => { if (valid) setTimings({ id, words }); });
    return () => { valid = false; };
  }, [enabled, id, choice, wordVersion]);
  const spot = useMemo(() => enabled && choice && timings?.id === id
    ? playbackAnchor(choice.line, choice.word, choice.at, timings.words) : null, [enabled, choice, timings, id]);
  useEffect(() => {
    if (!visible && !mode) setChoice(null);
  }, [visible, mode]);
  const selected = choice && spot && (visible || mode);
  const point = manual ?? (mode === 'range' || mode === 'loop' ? spot?.clip : spot?.start) ?? 0;
  const cancel = () => { if (mode) stop(); setMode(null); setChoice(null); };
  const start = (what: 'from' | 'range' | 'loop', pos = manual) => {
    if (!spot || !choice) return;
    setMode(what);
    const range = what !== 'from';
    play(choice.line, pos ?? (range ? spot.clip : spot.start), range ? spot.end : undefined, what === 'loop');
  };
  const shift = (amount: number) => {
    if (!spot) return;
    const next = adjustStart(point, amount, spot.end);
    setManual(next);
    if (mode) start(mode, next);
  };
  const step = (dir: number) => {
    const line = selected ? choice!.line : active();
    if (!line) return;
    let offset = 0;
    const items = sentenceParts(line.text).map(g => {
      const at = offset;
      offset += g.pieces.reduce((sum, p) => sum + p.s.length, 0);
      return { at, word: g.word };
    }).filter(g => g.word);
    if (dir < 0) items.reverse();
    const item = items.find(g => !selected || (g.at - choice!.at) * dir > 0);
    if (item?.word) lookup(item.word, line, item.at);
  };
  const key = (e: KeyboardEvent) => {
    if (!enabled || e.defaultPrevented || (e.target as HTMLElement)?.isContentEditable) return false;
    if (e.target instanceof HTMLButtonElement && e.code === 'Enter') return false;
    let action: (() => void) | undefined;
    if (matches(e, 'anchor.prevWord')) action = () => step(-1);
    else if (matches(e, 'anchor.nextWord')) action = () => step(1);
    else if (selected) {
      if (matches(e, 'anchor.playFrom')) action = () => start('from');
      else if (matches(e, 'anchor.playLine')) action = playLine;
      else if (matches(e, 'anchor.loopRange')) action = mode === 'loop' ? cancel : () => start('loop');
      else if (matches(e, 'anchor.playRange')) action = () => start('range');
      else if (matches(e, 'anchor.earlier')) action = () => shift(-0.1);
      else if (matches(e, 'anchor.later')) action = () => shift(0.1);
      else if (matches(e, 'anchor.earlierLarge')) action = () => shift(-0.5);
      else if (matches(e, 'anchor.laterLarge')) action = () => shift(0.5);
      else if (!visible && e.key === 'Escape') action = cancel;
    }
    if (!action) return false;
    e.preventDefault();
    if (!e.repeat) action();
    return true;
  };
  const playLine = () => { if (choice) { setMode(null); play(choice.line, lineFrom(choice.line.startTime)); } };
  const button = 'px-2 py-1 rounded-md bg-paper border border-line hover:text-accent-ink hover:bg-accent-soft';
  const controls = selected && <div className="flex flex-wrap items-center justify-center gap-2 py-1.5 text-xs bg-shade text-ink">
    <span className="truncate max-w-32">{choice!.word}</span>
    <label>{manual !== null ? (zh ? '手动' : 'Manual') : spot!.exact ? (zh ? '词轴' : 'Timed') : (zh ? '估算' : 'Estimated')} <input type="number" className="w-24 bg-paper rounded border border-line tabular-nums" min="0" step="0.001" max={spot!.end - .02} key={point} defaultValue={point.toFixed(3)}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
      onBlur={e => { const value = e.currentTarget.valueAsNumber; if (Number.isFinite(value) && value !== +point.toFixed(3)) shift(value - point); }} /> s</label>
    <button type="button" className={button} title={keyLabel('anchor.earlier')} onClick={() => shift(-.1)}>−0.1s</button>
    <button type="button" className={button} title={keyLabel('anchor.later')} onClick={() => shift(.1)}>+0.1s</button>
    <button type="button" className="rounded-md px-2 py-1 bg-accent-soft text-accent-ink" onClick={() => start('from')}>▶ {zh ? '从这里听' : 'Play from here'} {keyLabel('anchor.playFrom')}</button>
    <button type="button" className={button} title={keyLabel('anchor.playLine')} onClick={playLine}>{zh ? '从句首听' : 'From line'}</button>
    <button type="button" className={button} title={keyLabel('anchor.playRange')} onClick={() => start('range')}>{zh ? '只听选段' : 'Selection'}</button>
    <button type="button" className={button} title={keyLabel('anchor.loopRange')} onClick={mode === 'loop' ? cancel : () => start('loop')}>{mode === 'loop' ? (zh ? '停止循环' : 'Stop loop') : (zh ? '循环' : 'Loop')}</button>
    {mode && <button type="button" className={button} onClick={cancel}>{zh ? '关闭' : 'Close'}</button>}
  </div>;
  return { choose, key, at: choice?.at, controls, bar: !visible && mode ? controls : null };
}
