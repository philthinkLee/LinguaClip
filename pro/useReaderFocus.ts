import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { Subtitle } from '../types';
import { useTimedWords } from '../utils/wordTimes';
import { matches } from '../utils/shortcuts';
import { getWatchPrefs, saveWatchPrefs } from '../utils/storage';
import { usePitchSetting } from '../utils/pitchTrack';
import { readerFrom, readerTimeline, readerWordAtTime } from './readerFocus';
import type { ReaderClip } from './useReaderClip';

type Params = {
  id: string; lines: Subtitle[]; indexOf: Map<number, number>; line: Subtitle | null;
  blocked: boolean; locked: boolean; recorded: boolean; hasMedia: boolean; hasClip: boolean; looping: boolean; paused: boolean; now: number;
  run: (c: ReaderClip) => void; stop: () => void; pick: (id: number) => void; show: (line: Subtitle) => void;
};

export function useReaderFocus(p: Params) {
  const { line, hasMedia, hasClip, blocked, locked, paused } = p;
  const showPitch = usePitchSetting('show');
  const [auto, setAuto] = useState(() => getWatchPrefs().readerStepPlay);
  const autoStep = hasMedia ? { on: auto, set: (on: boolean) => { setAuto(on); saveWatchPrefs({ readerStepPlay: on }); } } : null;
  const [selected, setSelected] = useState<{ id: number; at: number } | null>(null);
  const timed = useTimedWords(hasMedia ? p.id : null, line?.startTime ?? 0, line?.endTime ?? 0);
  const words = useMemo(() => readerTimeline(line?.text ?? '', timed), [line, timed]);
  const anchor = selected && selected.id === line?.id ? Math.min(words.length - 1, selected.at) : 0;
  const focusPlaying = hasClip && hasMedia;
  const focusIndex = focusPlaying && line ? readerWordAtTime(line, words, p.now) : words.length ? anchor : -1;

  // Cancel queued hover on keyboard takeover, playback and recording. A scroll
  // under a stationary pointer must not undo an explicit keyboard selection.
  const hover = useRef<{ timer: number; id: number; offset: number } | null>(null);
  const pointer = useRef('');
  function cancelHover() {
    if (hover.current) window.clearTimeout(hover.current.timer);
    hover.current = null;
  }
  useEffect(() => cancelHover, [blocked, locked, hasClip, paused, line?.id, p.lines, showPitch, p.recorded]);
  const canMove = !blocked && !locked && !(hasClip && !paused);
  const select = (target: Subtitle, at: number, scroll = false) => {
    cancelHover();
    if (hasClip) p.stop();
    p.pick(target.id);
    setSelected({ id: target.id, at });
    if (scroll) p.show(target);
  };
  const onMouseMove = (e: MouseEvent) => {
    const pos = e.clientX + ',' + e.clientY;
    if (pointer.current === pos) return;
    pointer.current = pos;
    if (!showPitch || !canMove || e.buttons) { cancelHover(); return; }
    const el = (e.target as Element).closest<HTMLElement>('[data-reader-word-at]');
    const id = Number(el?.closest<HTMLElement>('[data-line]')?.dataset.line);
    const offset = Number(el?.dataset.readerWordAt);
    const i = p.indexOf.get(id);
    // Merely sweeping across another sentence must not discard a take or
    // interrupt an article read-aloud. Explicit selection is still available.
    if ((p.recorded && id !== line?.id) || (!hasMedia && window.speechSynthesis?.speaking)) { cancelHover(); return; }
    if (i == null || !Number.isFinite(offset)) { cancelHover(); return; }
    if (hover.current?.id === id && hover.current.offset === offset) return;
    cancelHover();
    const target = p.lines[i];
    const at = (line === target ? words : readerTimeline(target.text)).findIndex(w => w.end > offset);
    if (at < 0 || (line === target && anchor === at && !hasClip)) return;
    hover.current = { id, offset, timer: window.setTimeout(() => select(target, at), 80) };
  };
  const onClickCapture = (e: MouseEvent) => {
    cancelHover();
    if (locked) return;
    const el = e.target as Element;
    const id = Number(el.closest<HTMLElement>('[data-line]')?.dataset.line);
    const i = p.indexOf.get(id);
    if (i == null) return;
    const offset = Number(el.closest<HTMLElement>('[data-reader-word-at]')?.dataset.readerWordAt);
    const at = readerTimeline(p.lines[i].text).findIndex(w => w.end > offset);
    setSelected({ id, at: Math.max(0, at) });
    p.pick(id);
  };
  const play = (target: Subtitle, from: number, repeat = false) => {
    if (!hasMedia || blocked || locked || !(target.endTime > from)) return;
    cancelHover();
    p.run({ kind:'line', view: true, line: target, from, to: target.endTime, repeat });
  };
  const step = (direction: -1 | 1) => {
    if (!line || blocked || locked) return;
    const target = p.lines[(p.indexOf.get(line.id) ?? -1) + direction];
    if (!target) return;
    select(target, 0, true);
    if (auto) play(target, readerFrom(target, [], 0));
  };
  const focusWord = (i: number) => {
    if (line && !blocked && !locked && words[i]) select(line, i);
  };
  const playFrom = () => { if (line) play(line, readerFrom(line, words, anchor)); };
  const key = (e: KeyboardEvent) => {
    if (!line || blocked || locked || e.defaultPrevented || e.keyCode === 229 || e.isComposing ||
        (e.target instanceof Element && e.target.closest('input,select,textarea,[contenteditable=true],[role=dialog]')) ||
        document.querySelector('[aria-modal=true],dialog[open]')) return false;
    let action: (() => void) | undefined;
    if (matches(e, 'reader.prevLine')) action = () => step(-1);
    else if (matches(e, 'reader.nextLine')) action = () => step(1);
    else if (matches(e, 'reader.prevWord')) action = () => focusWord((focusIndex < 0 ? anchor : focusIndex) - 1);
    else if (matches(e, 'reader.nextWord')) action = () => focusWord((focusIndex < 0 ? anchor : focusIndex) + 1);
    else if (hasMedia && matches(e, 'reader.playFrom')) action = playFrom;
    else if (hasMedia && matches(e, 'reader.replayLine')) action = () => play(line, readerFrom(line, words, 0));
    else if (hasMedia && matches(e, 'reader.loop')) action = () => p.looping ? p.stop() : play(line, readerFrom(line, words, anchor), true);
    if (!action) return false;
    cancelHover();
    e.preventDefault();
    if (!e.repeat) action();
    return true;
  };
  return {
    key, autoStep, onMouseMove, onClickCapture, cancelHover,
    jump: (target?: Subtitle) => { if (target && !locked) select(target, 0); },
    highlight: (showPitch || hasClip || selected?.id === line?.id) ? words[focusIndex] : undefined,
    pitch: {
      focusIndex, focusPlaying, onStepLine: step, onFocusWord: canMove ? focusWord : undefined,
      onPlayFrom: hasMedia && !blocked && !locked ? playFrom : undefined,
    },
  };
}
